// Keeping data in WebAssembly memory between calls. `Sprout.load` copies arrays in and out of every
// call; here a list or struct a function returns stays where it is, and JavaScript holds a small
// object that stands for it: a kept value. Passing it to another function costs nothing, whatever its
// size, and `view()` reads its numbers in place (to upload to a GPU, say).
//
//   const p = await Sprout.open(src)            // or: sprout build file.sp --web, then import it
//   const world = p.fns.make(1000)              // a kept struct
//   p.fns.step(world, 0.016)                    // changed in place
//   world.positions.view()                      // Float64Array over WebAssembly memory (ints: BigInt64Array)
//
// Only functions that compile to WebAssembly can be called this way, and the file's top level doesn't run.
(function (V) {
  // What JavaScript has to know about each type: how many 8-byte slots it takes and what is in them.
  // { k: 'int' | 'float' | 'bool' } | { k: 'arr', of } | { k: 'struct' | 'enum', name, n, ... } | { k: 'js' }
  function describe(prog) {
    const T = prog.wasm.types, list = [], ids = new Map();
    const id = (t) => {
      const key = !t || t.k === 'void' ? 'void' : V.showType(t);
      if (ids.has(key)) return ids.get(key);
      const i = list.length; ids.set(key, i); list.push(null);
      const fields = (fs, at) => fs.map((f) => { const n = T.flat(f.type).length, r = [f.name, id(f.type), at]; at += n; return r; });
      let d;
      if (key === 'void') d = { k: 'void', n: 0 };
      else if (t.k === 'int' || t.k === 'float' || t.k === 'bool') d = { k: t.k, n: 1 };
      else if (t.k === 'arr') d = { k: 'arr', n: 1, of: id(t.of) };
      else if (t.k === 'struct') d = { k: 'struct', name: t.name, n: T.leaves(t.name).length, fields: fields(T.decls.get(t.name).fields, 0) };
      else if (t.k === 'enum') d = { k: 'enum', name: t.name, n: T.leaves(t.name).length, cases: T.edecls.get(t.name).variants.map((v, vi) => [v.name, fields(v.fields, T.caseRange(t.name, vi).start)]) };
      else d = { k: 'js', n: 1, map: t.k === 'map' };   // a string or a map: a JavaScript value already
      d.show = key; list[i] = d;
      return i;
    };
    const skipped = new Map((prog.wasm.skipped || []).map((s) => [s.name + ':' + (s.fnLine || ''), s]));
    const fns = [], out = [];
    for (const f of prog.body) {
      if (f.kind !== 'Fn') continue;
      if (prog.wasm.bytes && f.wasmName) fns.push({ name: f.name, w: f.wasmName, ps: f.params.map((p) => [p.name, id(p.type), p.inout ? 1 : 0]), ret: id(f.sig.ret), fails: f.sig.effects.includes('fails') ? 1 : 0 });
      else { const s = [...skipped.values()].find((s) => s.name === f.name); out.push([f.name, s ? s.reason : 'it isn\'t typed']); }
    }
    return { types: list, fns, skipped: out };
  }

  const RUNTIME = `
const $live = (D, x) => {
  const T = D.types, G = $wa;
  T.forEach((t) => { if (t.of !== undefined) t.of = T[t.of]; if (t.fields) t.fields.forEach((f) => { f[1] = T[f[1]]; }); if (t.cases) t.cases.forEach((c) => c[1].forEach((f) => { f[1] = T[f[1]]; })); });
  const size = (t) => t.k === 'bool' ? 1 : t.n * 8;      // bytes an element of a list takes
  // Where the lists are among a type's slots (for an enum, in every case: an unused slot holds 0).
  const refs = (t) => t.refs || (t.refs = t.k === 'arr' ? [[0, t]] : (t.fields || (t.cases || []).flatMap((c) => c[1])).flatMap(([, f, at]) => refs(f).map(([o, a]) => [at + o, a])));
  // Which of a type's slots are ints: those are stored as such, every other slot as a float.
  const ints = (t) => t.ints || (t.ints = t.k === 'int' ? [0] : t.k === 'enum' ? [0, ...t.cases.flatMap((c) => c[1]).flatMap(([, f, at]) => ints(f).map((o) => at + o))] : (t.fields || []).flatMap(([, f, at]) => ints(f).map((o) => at + o)));
  // The slots of the element of type t at slot o in memory, as JavaScript numbers.
  const slots = (t, o) => { const s = Array.from(G.F.subarray(o, o + t.n)); for (const i of ints(t)) s[i] = $geti(G.I, o + i); return s; };
  const bad = (t, v, what) => { throw new TypeError(\`\${what} takes \${t.show}, not \${v === null ? 'null' : v instanceof Kept ? v.$t.show : Array.isArray(v) ? 'this list' : typeof v === 'object' ? 'this object' : typeof v === 'number' ? v : typeof v}\`); };

  // Kept values. $v holds the slots: for a list, its address. Weakly held here, so one JavaScript no
  // longer uses stops keeping its memory.
  let kept = [], limit = 0;
  class Kept {
    constructor(t, v) { Object.defineProperties(this, { $t: { value: t }, $v: { value: v } }); if (refs(t).length) { kept.push(new WeakRef(this)); if (kept.length > 4096 && kept.length > kept.live * 2) sweep(); } }
    read() { G.view(); return out(this.$t, this.$v, 0, new Map()); }     // a plain JavaScript copy
  }
  kept.live = 0;
  const sweep = () => { const on = kept.filter((w) => w.deref() !== undefined); on.live = on.length; kept = on; };
  class List extends Kept {
    get length() { return G.view(), G.I[this.$v[0] / 4]; }
    get stride() { return this.$t.of.n; }                                // numbers per element in view()
    // The numbers themselves, not a copy: valid until the next call, so ask again each frame.
    view() {
      G.view(); const p = this.$v[0] / 4, n = G.I[p], at = G.I[p + 2], e = this.$t.of;
      if (e.k !== 'int' && ints(e).length) throw new TypeError(\`view() needs a list of numbers, or of structs of floats: \${e.show} has ints in it. Use at(i) or read()\`);
      return e.k === 'bool' ? new Uint8Array(G.buf, at, n) : e.k === 'int' ? new BigInt64Array(G.buf, at, n) : new Float64Array(G.buf, at, n * e.n);
    }
    at(i) {
      const n = this.length; if (!Number.isInteger(i) || i < 0 || i >= n) return undefined;
      const e = this.$t.of, d = G.I[this.$v[0] / 4 + 2];
      return wrap(e, e.k === 'bool' ? [G.U[d + i]] : slots(e, d / 8 + i * e.n), 0);
    }
  }
  const classOf = (t) => {
    if (t.cls) return t.cls;
    if (t.k !== 'struct') return t.cls = t.k === 'arr' ? List : Kept;
    const C = t.cls = class extends Kept {};
    for (const [name, f, at] of t.fields) Object.defineProperty(C.prototype, name === 'read' ? '$read' : name, {
      get() { return wrap(f, this.$v, at); }, set(v) { const s = []; into(f, v, s, new Map(), \`\${t.name}.\${name}\`); for (let i = 0; i < s.length; i++) this.$v[at + i] = s[i]; }, enumerable: true });
    return C;
  };
  const wrap = (t, S, at) => t.k === 'void' ? undefined : t.k === 'bool' ? S[at] !== 0 : t.k === 'int' || t.k === 'float' || t.k === 'js' ? S[at] : new (classOf(t))(t, Array.from(S.slice(at, at + t.n)));

  // Copying out: the same list twice stays one list.
  const out = (t, S, at, seen) => {
    if (t.k === 'bool') return S[at] !== 0;
    if (t.k === 'int' || t.k === 'float' || t.k === 'js') return S[at];
    if (t.k === 'struct') { const o = { $s: $nm(t.name) }; for (const [name, f, a] of t.fields) o[name] = out(f, S, at + a, seen); return o; }
    if (t.k === 'enum') { const [name, fs] = t.cases[S[at]], o = { $s: $nm(t.name), $v: name }; for (const [n, f, a] of fs) o[n] = out(f, S, at + a, seen); return o; }
    const p = S[at]; let a = seen.get(p); if (a) return a;
    const n = G.I[p / 4], d = G.I[p / 4 + 2], e = t.of; a = new Array(n); seen.set(p, a);
    if (e.k === 'bool') for (let i = 0; i < n; i++) a[i] = G.U[d + i] !== 0;
    else if (e.k === 'int') for (let i = 0; i < n; i++) a[i] = $geti(G.I, d / 8 + i);
    else if (ints(e).length) for (let i = 0; i < n; i++) a[i] = out(e, slots(e, d / 8 + i * e.n), 0, seen);
    else for (let i = 0; i < n; i++) a[i] = out(e, G.F, d / 8 + i * e.n, seen);
    return a;
  };
  // Copying in: pushes a value's slots onto s. Kept values are passed as they are.
  const into = (t, v, s, seen, what) => {
    if (v instanceof Kept) { if (v.$t !== t) bad(t, v, what); for (const x of v.$v) s.push(x); return; }
    if (t.k === 'float') { if (typeof v !== 'number') bad(t, v, what); s.push(v); return; }
    if (t.k === 'int') { if (!Number.isSafeInteger(v)) bad(t, v, what); s.push(v); return; }
    if (t.k === 'bool') { if (typeof v !== 'boolean') bad(t, v, what); s.push(v ? 1 : 0); return; }
    if (t.k === 'js') { if (t.map ? !(v instanceof Map) : typeof v !== 'string') bad(t, v, what); s.push(v); return; }
    if (v === null || typeof v !== 'object') bad(t, v, what);
    if (t.k === 'struct') { if (Array.isArray(v) || (v.$s !== undefined && v.$s !== t.name && v.$s !== $nm(t.name))) bad(t, v, what); for (const [name, f] of t.fields) into(f, v[name], s, seen, \`\${what}, field '\${name}',\`); return; }
    if (t.k === 'enum') {
      const c = t.cases.findIndex((c) => c[0] === v.$v), o = s.length; if (c < 0) bad(t, v, what);
      const sub = []; for (const [name, f, a] of t.cases[c][1]) { sub.length = 0; into(f, v[name], sub, seen, what); for (let i = 0; i < sub.length; i++) s[o + a + i] = sub[i]; }
      s[o] = c; for (let i = 0; i < t.n; i++) if (s[o + i] === undefined) s[o + i] = 0;
      return;
    }
    const e = t.of, flat = ArrayBuffer.isView(v) && v.length !== undefined;   // a Float32Array and the like, too
    if (!flat && !Array.isArray(v)) bad(t, v, what);
    const had = seen.get(v); if (had) { if (had.t !== t) bad(t, v, what); s.push(had.p); return; }
    const n = v.length, step = size(e), p = x.alloc(16), d = x.alloc(n * step);
    seen.set(v, { p, t }); G.view(); G.I[p / 4] = n; G.I[p / 4 + 1] = n; G.I[p / 4 + 2] = d; s.push(p);
    if (e.k === 'float' && flat) { G.F.set(v, d / 8); return; }
    if (e.k === 'int') { for (let i = 0; i < n; i++) { if (!Number.isSafeInteger(v[i])) bad(e, v[i], what); G.F[d / 8 + i] = v[i]; } x.chk(d, n); return; }
    const one = [], whole = new Set(ints(e));
    for (let i = 0; i < n; i++) {
      one.length = 0; into(e, v[i], one, seen, what);
      if (e.k === 'bool') G.U[d + i] = one[0]; else { if (G.buf !== G.mem.buffer) G.view(); for (let k = 0; k < one.length; k++) if (whole.has(k)) $seti(G.I, d / 8 + i * e.n + k, one[k]); else G.F[d / 8 + i * e.n + k] = one[k]; }
    }
  };

  // Calls only ever add memory. When enough has piled up, slide what kept values still reach down over the rest.
  const collect = () => {
    G.view(); sweep();
    const I = G.I, F = G.F, blocks = new Map(), todo = [], roots = [];
    const block = (a, n) => { if (!(blocks.get(a) >= n)) blocks.set(a, n); }, met = new Set();
    // (an empty list's data takes no room, so it can have the same address as the block after it)
    const reach = (p, t) => { if (p !== 0 && !met.has(p)) { met.add(p); block(p, 16); block(I[p / 4 + 2], I[p / 4 + 1] * size(t.of)); todo.push(p, t); } };
    for (const w of kept) { const k = w.deref(); if (k) { roots.push(k); for (const [o, t] of refs(k.$t)) reach(k.$v[o], t); } }
    const lists = [];
    while (todo.length) {
      const t = todo.pop(), p = todo.pop(), e = t.of, r = refs(e), n = I[p / 4], d = I[p / 4 + 2] / 8; lists.push(p, t);
      if (r.length) for (let i = 0; i < n; i++) for (const [o, a] of r) reach(F[d + i * e.n + o], a);
    }
    const order = [...blocks.keys()].sort((a, b) => a - b), to = new Map([[0, 0]]); let h = G.base;
    for (const a of order) { to.set(a, h); h = (h + blocks.get(a) + 7) & ~7; }
    for (let q = 0; q < lists.length; q += 2) {   // new addresses first, while everything is still where it was
      const p = lists[q], e = lists[q + 1].of, r = refs(e), n = I[p / 4], d = I[p / 4 + 2] / 8;
      if (r.length) for (let i = 0; i < n; i++) for (const [o] of r) F[d + i * e.n + o] = to.get(F[d + i * e.n + o]);
      I[p / 4 + 2] = to.get(I[p / 4 + 2]);
    }
    for (const a of order) if (to.get(a) !== a) G.U.copyWithin(to.get(a), a, a + blocks.get(a));
    for (const k of roots) for (const [o] of refs(k.$t)) k.$v[o] = to.get(k.$v[o]);
    x.enter(h); limit = Math.max(h * 2 - G.base, h + D.slack);
    return h - G.base;
  };
  x.enter(G.base); limit = G.base + D.slack;

  const fns = {};
  for (const f of D.fns) {
    const w = x[f.w], ps = f.ps.map((p) => T[p[1]]), ret = T[f.ret], many = ret.n + f.ps.reduce((n, p, i) => n + (p[2] ? ps[i].n : 0), 0) > 1;
    const names = f.ps.map((p) => \`\${f.name}: '\${p[0]}'\`), changed = f.ps.flatMap((p, i) => p[2] ? [i] : []);
    fns[f.name] = (...a) => {
      if (a.length !== ps.length) throw new TypeError(\`\${f.name} takes \${ps.length} value\${ps.length === 1 ? '' : 's'}, not \${a.length}\`);
      f.ps.forEach((p, i) => { if (p[2] && !(a[i] instanceof Kept)) throw new TypeError(\`\${f.name} changes '\${p[0]}', so it takes a kept \${ps[i].show}\`); });
      for (const i of changed) for (const j of changed) if (i < j && a[i] === a[j]) throw new TypeError(\`\${f.name} changes '\${f.ps[i][0]}' and '\${f.ps[j][0]}', so they can't be the same \${ps[i].show}\`);
      if (x.top() > limit) collect();
      x.enter(x.top());                                       // a fresh undo log
      const s = [], seen = new Map(); for (let i = 0; i < a.length; i++) into(ps[i], a[i], s, seen, names[i]);
      if (f.fails) x.guard();
      let r;
      try { r = w(...s); } catch (e) {
        if (f.fails) x.unwind(0);                             // a call that fails, or stops, changes nothing
        x.enter(x.top());
        if (e === $BAIL) throw new Error(\`\${f.name} stopped: a contract didn't hold, an int went past 2^53, or there was no memory left. Run it with Sprout.load to see which and where\`);
        throw e;
      }
      if (!many) r = [r];
      let at = ret.n; G.view();
      f.ps.forEach((p, i) => { if (p[2]) { const v = a[i].$v; for (let k = 0; k < v.length; k++) v[k] = r[at + k]; at += v.length; } });
      return wrap(ret, r, 0);
    };
  }
  for (const [name, why] of D.skipped) fns[name] = () => { throw new Error(\`\${name} can't keep its data in WebAssembly: \${why}\`); };
  return { fns, collect, FAIL: $FAIL, skipped: D.skipped, get memory() { return { used: x.top() - G.base, size: G.mem.buffer.byteLength }; } };
};`;

  // The body of an async-returning function ($out, $host, $fs) that gives { fns, collect, FAIL, memory }.
  // opts.slack: how many bytes of leftovers to allow before the first cleanup.
  V.liveJS = (prog, opts = {}) => {
    if (!prog.wasm || !prog.wasm.bytes) throw new Error('nothing in this file compiles to WebAssembly' + ((prog.wasm && prog.wasm.skipped || [])[0] ? `: ${prog.wasm.skipped[0].name}: ${prog.wasm.skipped[0].reason}` : ''));
    const d = { ...describe(prog), slack: opts.slack === undefined ? 16 * 1024 * 1024 : opts.slack };
    return `${V.JS_RUNTIME}\n${V.WASM_RUNTIME}\n${RUNTIME}
return $wasmInit(${JSON.stringify(V.wasmB64(prog.wasm.bytes))}, ${JSON.stringify(prog.wasm.strs || [])}).then((x) => { if (!x) throw new Error('this device has no WebAssembly'); return $live(${JSON.stringify(d)}, x); });`;
  };
  // A JavaScript module for web pages, with the program inside and no compiler: `import open from './file.js'`.
  V.webText = (prog, name) => `// Made by sprout ${V.version} from ${name}. Don't edit: change that file and build again.
//   import open from './${name.replace(/\.sp$/, '')}.js'
//   const { fns } = await open()
export default function open({ out = console.log, host = {} } = {}) {
  const maths = Object.create(null); for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === 'function') maths[k] = Math[k];
  return $open(out, Object.assign(maths, host), null);
}
function $open($out, $host, $fs) {
${V.liveJS(prog)}
}
`;
})(globalThis.Sprout = globalThis.Sprout || {});
