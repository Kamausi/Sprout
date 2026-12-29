// Keeping data in WebAssembly memory between calls. `Sprout.load` copies arrays in and out of every
// call; here a list or struct a function returns stays where it is, and JavaScript holds a small
// object that stands for it: a kept value. Passing it to another function costs nothing, whatever its
// size, and `view()` reads its numbers in place (to upload to a GPU, say).
//
//   const p = await Sprout.open(src)            // or: sprout build file.spr --web, then import it
//   const world = p.fns.make(1000)              // a kept struct
//   p.fns.step(world, 0.016)                    // changed in place
//   world.positions.view()                      // Float64Array over WebAssembly memory (ints: BigInt64Array)
//   world.free()                                // nobody needs it any more: its memory can be used again right away
//
// Only functions that compile to WebAssembly can be called this way, and the file's top level doesn't run.
(function (V) {
  // What JavaScript has to know about each type: how many 8-byte slots it takes and what is in them.
  // { k: 'int' | 'float' | 'bool' | 'str' | 'bytes' } | { k: 'arr', of } | { k: 'struct' | 'enum', name, n, ... } | { k: 'js' }
  function describe(prog) {
    const list = [], ids = new Map();
    // T: the types as that function sees them. Its strings lie in memory, or are JavaScript's own (see wasm.js).
    const id = (t, T) => {
      const key = !t || t.k === 'void' ? 'void' : V.showType(t), own = T.isText(t) || !t || t.k !== 'str' ? key : 'js:' + key;
      if (ids.has(own)) return ids.get(own);
      const i = list.length; ids.set(own, i); list.push(null);
      const fields = (fs, at) => fs.map((f) => { const n = T.flat(f.type).length, r = [f.name, id(f.type, T), at]; at += n; return r; });
      let d;
      if (key === 'void') d = { k: 'void', n: 0 };
      else if (t.k === 'int' || t.k === 'float' || t.k === 'bool') d = { k: t.k, n: 1 };
      else if (T.isText(t) || t.k === 'bytes') d = { k: t.k, n: 1 };
      else if (t.k === 'arr') d = { k: 'arr', n: 1, of: id(t.of, T) };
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
      if (prog.wasm.bytes && f.wasmName) fns.push({ name: f.name, w: f.wasmName, ps: f.params.map((p) => [p.name, id(p.type, prog.wasm.typesOf(f)), p.inout ? 1 : 0]), ret: id(f.sig.ret, prog.wasm.typesOf(f)), fails: f.sig.effects.includes('fails') ? 1 : 0, maps: f.wasmInfo.maps ? 1 : 0 });
      else { const s = [...skipped.values()].find((s) => s.name === f.name); out.push([f.name, s ? s.reason : f.wasmName === null ? V.holdsItself : 'it isn\'t typed']); }
    }
    return { types: list, fns, skipped: out };
  }

  // A line that ends in //@list (or any, struct, enum, str, bytes, js, map) is left out of a program whose functions
  // use nothing of the kind: `any` is a list, struct or enum. A block starts with //@list{ and ends with //@}.
  const RUNTIME = `
const $live = (D, x) => {
  const T = D.types;
  T.forEach((t) => { if (t.of !== undefined) t.of = T[t.of]; if (t.fields) t.fields.forEach((f) => { f[1] = T[f[1]]; }); if (t.cases) t.cases.forEach((c) => c[1].forEach((f) => { f[1] = T[f[1]]; })); }); //@any
  const size = (t) => t.k === 'bool' ? 1 : t.n * 8;      // bytes an element of a list takes //@list
  // Where the lists, strings and bytes are among a type's slots (for an enum, in every case: an unused slot holds 0).
  const refs = (t) => t.refs || (t.refs = t.k === 'arr' || t.k === 'str' || t.k === 'bytes' ? [[0, t]] : (t.fields || (t.cases || []).flatMap((c) => c[1])).flatMap(([, f, at]) => refs(f).map(([o, a]) => [at + o, a]))); //@any
  // Which of a type's slots are ints: those are stored as such, every other slot as a float.
  const ints = (t) => t.ints || (t.ints = t.k === 'int' ? [0] : t.k === 'enum' ? [0, ...t.cases.flatMap((c) => c[1]).flatMap(([, f, at]) => ints(f).map((o) => at + o))] : (t.fields || []).flatMap(([, f, at]) => ints(f).map((o) => at + o))); //@any
  // The slots of the element of type t at slot o in memory, as JavaScript numbers.
  const slots = (t, o) => { const s = Array.from($wa.F.subarray(o, o + t.n)); for (const i of ints(t)) s[i] = $geti($wa.I, o + i); return s; }; //@list
  const bad = (t, v, what) => { throw new TypeError(\`\${what} takes \${t.show}, not \${v === null ? 'null' : v && v.$t ? v.$t.show : Array.isArray(v) ? 'this list' : typeof v === 'object' ? 'this object' : typeof v === 'number' ? v : typeof v}\`); };

  // Kept values. $v holds the slots: for a list, its address. Weakly held here, so one JavaScript no
  // longer uses stops keeping its memory.
  //@any{
  let kept = [], limit = 0, freed = false; const gone = new WeakSet();
  const places = (t, v) => { for (const [o] of refs(t)) v[o] >>>= 0; return v; };      // (an address beyond 2 GB is below 0 when it comes from WebAssembly)
  class Kept {
    constructor(t, v) { Object.defineProperties(this, { $t: { value: t }, $v: { value: places(t, v), configurable: true } }); if (refs(t).length) { kept.push(new WeakRef(this)); if (kept.length > 4096 && kept.length > kept.live * 2) sweep(); } }
    read() { $wa.view(); return out(this.$t, this.$v, 0, new Map()); }     // a plain JavaScript copy
    // Says that nobody needs this any more. JavaScript finds that out by itself too, but only now and then, and never while a script goes on without a pause.
    free() { const show = this.$t.show; if (gone.has(this)) return; gone.add(this); freed = true; Object.defineProperty(this, '$v', { get() { throw new TypeError(\`this \${show} is gone: free() was called for it\`); } }); }
  }
  kept.live = 0;
  const sweep = () => { const on = kept.filter((w) => { const k = w.deref(); return k !== undefined && !gone.has(k); }); on.live = on.length; kept = on; };
  class List extends Kept {
    get length() { return $wa.view(), $wa.I[this.$v[0] / 4]; }
    get stride() { return this.$t.of.n; }                                // numbers per element in view()
    // The numbers themselves, not a copy: valid until the next call, so ask again each frame.
    view() {
      $wa.view(); const p = this.$v[0] / 4, n = $wa.I[p], at = $wa.I[p + 2] >>> 0, e = this.$t.of;
      if (e.k === 'str') throw new TypeError('view() needs a list of numbers, not of str. Use at(i) or read()'); //@str
      if (e.k !== 'int' && ints(e).length) throw new TypeError(\`view() needs a list of numbers, or of structs of floats: \${e.show} has ints in it. Use at(i) or read()\`);
      return e.k === 'bool' ? new Uint8Array($wa.buf, at, n) : e.k === 'int' ? new BigInt64Array($wa.buf, at, n) : new Float64Array($wa.buf, at, n * e.n);
    }
    at(i) {
      const n = this.length; if (!Number.isInteger(i) || i < 0 || i >= n) return undefined;
      const e = this.$t.of, d = $wa.I[this.$v[0] / 4 + 2] >>> 0;
      return wrap(e, e.k === 'bool' ? [$wa.U[d + i]] : slots(e, d / 8 + i * e.n), 0);
    }
  }
  //@bytes{
  class Bytes extends Kept {
    get length() { return $wa.view(), $wa.I[this.$v[0] / 4]; }
    // The bytes themselves, not a copy: valid until the next call, so ask again each frame.
    view() { $wa.view(); const p = this.$v[0] / 4; return new Uint8Array($wa.buf, $wa.I[p + 2] >>> 0, $wa.I[p]); }
    at(i) { return this.view()[i]; }
  }
  //@}
  const classOf = (t) => {
    if (t.cls) return t.cls;
    if (t.k === 'bytes') return t.cls = Bytes; //@bytes
    if (t.k !== 'struct') return t.cls = t.k === 'arr' ? List : Kept;
    const C = t.cls = class extends Kept {};
    for (const [name, f, at] of t.fields) Object.defineProperty(C.prototype, name === 'read' || name === 'free' ? '$' + name : name, {
      get() { return wrap(f, this.$v, at); }, set(v) { const s = []; into(f, v, s, new Map(), \`\${t.name}.\${name}\`); for (let i = 0; i < s.length; i++) this.$v[at + i] = s[i]; }, enumerable: true });
    return C;
  };
  //@}
  const wrap = (t, S, at) => {
    if (t.k === 'arr' || t.k === 'struct' || t.k === 'enum') return new (classOf(t))(t, Array.from(S.slice(at, at + t.n))); //@any
    if (t.k === 'str') return $wa.str(S[at]); //@str
    if (t.k === 'bytes') return new (classOf(t))(t, [S[at]]); //@bytes
    return t.k === 'void' ? undefined : t.k === 'bool' ? S[at] !== 0 : S[at];
  };

  // Copying out: the same list twice stays one list.
  //@any{
  const out = (t, S, at, seen) => {
    if (t.k === 'bool') return S[at] !== 0;
    if (t.k === 'int' || t.k === 'float' || t.k === 'js') return S[at];
    if (t.k === 'str') return $wa.str(S[at]); //@str
    if (t.k === 'bytes') { const p = S[at] / 4, d = $wa.I[p + 2] >>> 0; let u = seen.get(p); if (!u) { u = $wa.U.slice(d, d + $wa.I[p]); seen.set(p, u); } return u; } //@bytes
    if (t.k === 'struct') { const o = { $s: $nm(t.name) }; for (const [name, f, a] of t.fields) o[name] = out(f, S, at + a, seen); return o; } //@struct
    if (t.k === 'enum') { const [name, fs] = t.cases[S[at]], o = { $s: $nm(t.name), $v: name }; for (const [n, f, a] of fs) o[n] = out(f, S, at + a, seen); return o; } //@enum
  //@list{
    const p = S[at]; let a = seen.get(p); if (a) return a;
    const n = $wa.I[p / 4], d = $wa.I[p / 4 + 2] >>> 0, e = t.of; a = new Array(n); seen.set(p, a);
    if (e.k === 'bool') for (let i = 0; i < n; i++) a[i] = $wa.U[d + i] !== 0;
    else if (e.k === 'int') for (let i = 0; i < n; i++) a[i] = $geti($wa.I, d / 8 + i);
    else if (ints(e).length) for (let i = 0; i < n; i++) a[i] = out(e, slots(e, d / 8 + i * e.n), 0, seen);
    else for (let i = 0; i < n; i++) a[i] = out(e, $wa.F, d / 8 + i * e.n, seen);
    return a;
  //@}
  };
  //@}
  // Copying in: pushes a value's slots onto s. Kept values are passed as they are.
  const into = (t, v, s, seen, what) => {
    if (v instanceof Kept) { if (v.$t !== t) bad(t, v, what); for (const x of v.$v) s.push(x); return; } //@any
    if (t.k === 'float') { if (typeof v !== 'number') bad(t, v, what); s.push(v); return; }
    if (t.k === 'int') { if (!Number.isSafeInteger(v)) bad(t, v, what); s.push(v); return; }
    if (t.k === 'bool') { if (typeof v !== 'boolean') bad(t, v, what); s.push(v ? 1 : 0); return; }
    if (t.k === 'str') { if (typeof v !== 'string') bad(t, v, what); s.push($wa.made(v)); return; } //@str
  //@bytes{
    if (t.k === 'bytes') {
      if (!(v instanceof Uint8Array)) bad(t, v, what); const had = seen.get(v); if (had) { if (had.t !== t) bad(t, v, what); s.push(had.p); return; }
      const n = v.length, p = x.alloc(16 + n) >>> 0; seen.set(v, { p, t }); $wa.view(); $wa.I[p / 4] = n; $wa.I[p / 4 + 1] = p; $wa.I[p / 4 + 2] = p + 16; $wa.I[p / 4 + 3] = 0; $wa.U.set(v, p + 16); s.push(p); return;
    }
  //@}
    if (t.k === 'js') { if (t.map ? !(v instanceof Map) : typeof v !== 'string') bad(t, v, what); s.push(v); return; } //@js
    if (v === null || typeof v !== 'object') bad(t, v, what); //@any
    if (t.k === 'struct') { if (Array.isArray(v) || (v.$s !== undefined && v.$s !== t.name && v.$s !== $nm(t.name))) bad(t, v, what); for (const [name, f] of t.fields) into(f, v[name], s, seen, \`\${what}, field '\${name}',\`); return; } //@struct
  //@enum{
    if (t.k === 'enum') {
      const c = t.cases.findIndex((c) => c[0] === v.$v), o = s.length; if (c < 0) bad(t, v, what);
      const sub = []; for (const [name, f, a] of t.cases[c][1]) { sub.length = 0; into(f, v[name], sub, seen, what); for (let i = 0; i < sub.length; i++) s[o + a + i] = sub[i]; }
      s[o] = c; for (let i = 0; i < t.n; i++) if (s[o + i] === undefined) s[o + i] = 0;
      return;
    }
  //@}
  //@list{
    const e = t.of, flat = ArrayBuffer.isView(v) && v.length !== undefined;   // a Float32Array and the like, too
    if (!flat && !Array.isArray(v)) bad(t, v, what);
    const had = seen.get(v); if (had) { if (had.t !== t) bad(t, v, what); s.push(had.p); return; }
    const n = v.length, step = size(e), p = x.alloc(16) >>> 0, d = x.alloc(n * step) >>> 0;
    seen.set(v, { p, t }); $wa.view(); $wa.I[p / 4] = n; $wa.I[p / 4 + 1] = n; $wa.I[p / 4 + 2] = d; $wa.I[p / 4 + 3] = 0; s.push(p);
    if (e.k === 'float' && flat) { $wa.F.set(v, d / 8); return; }
    if (e.k === 'int') { for (let i = 0; i < n; i++) { if (!Number.isSafeInteger(v[i])) bad(e, v[i], what); $wa.F[d / 8 + i] = v[i]; } x.chk(d, n); return; }
    const one = [], whole = new Set(ints(e));
    for (let i = 0; i < n; i++) {
      one.length = 0; into(e, v[i], one, seen, what);
      if (e.k === 'bool') $wa.U[d + i] = one[0]; else { if ($wa.buf !== $wa.mem.buffer) $wa.view(); for (let k = 0; k < one.length; k++) if (whole.has(k)) $seti($wa.I, d / 8 + i * e.n + k, one[k]); else $wa.F[d / 8 + i * e.n + k] = one[k]; }
    }
  //@}
  };

  // Calls only ever add memory. When enough has piled up, slide what kept values still reach down over the rest.
  //@list{
  const collect = () => {
    $wa.view(); sweep();
    let I = $wa.I, F = $wa.F; const blocks = new Map(), todo = [], roots = [];
    const raws = []; //@bytes                                     // bytes: where each is, and whose they are
    const alone = new Map(), inBlock = []; //@str                 // a part of a long text -> the text of its own it becomes; long texts and the blocks they're in (see text.js)
    const block = (a, n) => { if (!(blocks.get(a) >= n)) blocks.set(a, n); }, met = new Set();
    // (an empty list's data takes no room, so it can have the same address as the block after it)
    const reach = (p, t) => {
      if (p === 0 || met.has(p)) return;
      met.add(p);
      if (t.k === 'str') { //@str
        if (p < $wa.base) return; //@str
        const q = x.tflat(p) >>> 0; $wa.view(); const n = $wa.I[p / 4], part = $wa.I[p / 4 + 1] === -3; //@str
        if (part) { const c = x.tnew(n) >>> 0; $wa.view(); $wa.U.copyWithin(c + 8, q + 8, q + 8 + 2 * n); alone.set(p, c); block(c, 8 + 2 * n); } //@str
        else if (q === p) block(p, 8 + 2 * n); else { block(p, 16); block(q - 8, 16 + 2 * n); inBlock.push(p, q - 8); } //@str
        I = $wa.I; F = $wa.F; return; //@str
      } //@str
      if (t.k === 'bytes') { const all = I[p / 4 + 1] >>> 0; raws.push(p, all); if (all === p) block(p, 16 + I[p / 4]); else { block(p, 16); reach(all, t); } return; } //@bytes      // (a slice keeps all that it's cut from)
      block(p, 16); block(I[p / 4 + 2] >>> 0, I[p / 4 + 1] * size(t.of)); todo.push(p, t);
    };
    for (const w of kept) { const k = w.deref(); if (k) { roots.push(k); for (const [o, t] of refs(k.$t)) reach(k.$v[o], t); } }
    const lists = [];
    while (todo.length) {
      const t = todo.pop(), p = todo.pop(), e = t.of, r = refs(e), n = I[p / 4], d = (I[p / 4 + 2] >>> 0) / 8; lists.push(p, t);
      if (r.length) for (let i = 0; i < n; i++) for (const [o, a] of r) reach(F[d + i * e.n + o], a);
    }
    const order = [...blocks.keys()].sort((a, b) => a - b), to = new Map(); let h = $wa.base;
    for (const a of order) { to.set(a, h); h = (h + blocks.get(a) + 7 & ~7) >>> 0; }
    for (const [p, c] of alone) to.set(p, to.get(c)); //@str
    for (let i = 0; i < inBlock.length; i += 2) { const p = inBlock[i], a = inBlock[i + 1]; I[p / 4 + 2] = to.get(a) + 8; I[a / 4 + 2] = I[a / 4 + 3] = (blocks.get(a) - 16) / 2; } //@str      // (each block keeps the longest text in it, and no room)
    const now = (p) => p < $wa.base ? p : to.get(p);   // (0 is no list; the program's own strings stay where they are)
    for (let q = 0; q < lists.length; q += 2) {   // new addresses first, while everything is still where it was
      const p = lists[q], e = lists[q + 1].of, r = refs(e), n = I[p / 4], d = (I[p / 4 + 2] >>> 0) / 8;
      if (r.length) for (let i = 0; i < n; i++) for (const [o] of r) F[d + i * e.n + o] = now(F[d + i * e.n + o]);
      I[p / 4 + 2] = to.get(I[p / 4 + 2] >>> 0);
    }
    for (let i = 0; i < raws.length; i += 2) { const p = raws[i], all = raws[i + 1]; I[p / 4 + 1] = to.get(all); I[p / 4 + 2] = to.get(all) + (I[p / 4 + 2] >>> 0) - all; } //@bytes
    for (const a of order) if (to.get(a) !== a) $wa.U.copyWithin(to.get(a), a, a + blocks.get(a));
    for (const k of roots) for (const [o] of refs(k.$t)) k.$v[o] = now(k.$v[o]);
    x.enter(h); limit = Math.max(h * 2 - $wa.base, h + D.slack);
    return h - $wa.base;
  };
  //@}
  x.enter($wa.base); limit = $wa.base + D.slack; //@list

  const fns = {};
  for (const f of D.fns) {
    const w = x[f.w], ps = f.ps.map((p) => T[p[1]]), ret = T[f.ret], many = ret.n + f.ps.reduce((n, p, i) => n + (p[2] ? ps[i].n : 0), 0) > 1;
    const names = f.ps.map((p) => \`\${f.name}: '\${p[0]}'\`);
    const changed = f.ps.flatMap((p, i) => p[2] ? [i] : []); //@any
    fns[f.name] = (...a) => {
      if (a.length !== ps.length) throw new TypeError(\`\${f.name} takes \${ps.length} value\${ps.length === 1 ? '' : 's'}, not \${a.length}\`);
      f.ps.forEach((p, i) => { if (p[2] && !(a[i] instanceof Kept)) throw new TypeError(\`\${f.name} changes '\${p[0]}', so it takes a kept \${ps[i].show}\`); }); //@any
      for (const i of changed) for (const j of changed) if (i < j && a[i] === a[j]) throw new TypeError(\`\${f.name} changes '\${f.ps[i][0]}' and '\${f.ps[j][0]}', so they can't be the same \${ps[i].show}\`); //@any
      if (freed) { freed = false; sweep(); if (!kept.length) { x.enter($wa.base); limit = $wa.base + D.slack; } } //@list      // (nobody has anything any more)
      if (x.top() >>> 0 > limit) collect(); //@list
      x.enter(x.top()); //@list                               // a fresh undo log
      x.enter($wa.base); //@nolist                            // (nothing outlives a call)
      const s = [], seen = new Map(); for (let i = 0; i < a.length; i++) into(ps[i], a[i], s, seen, names[i]);
      // a call that fails changes nothing
      if (f.fails) x.guard(); //@list
      const d0 = $D, m0 = f.maps ? $enter() : 0; //@map
      let r;
      try { r = w(...s); } catch (e) {
        if (f.maps) $wa.rollback(d0, m0); //@map
        if (f.fails) x.unwind(0); //@list
        x.enter(x.top()); //@list
        if (e === $BAIL) throw new Error(\`\${f.name} stopped: a contract didn't hold, an int went past 2^53, or there was no memory left. Run it with Sprout.load to see which and where\`);
        throw e;
      }
      if (f.maps) $wa.commit(d0); //@map
      if (!many) r = [r];
      $wa.view(); //@list
      let at = ret.n; //@any
      f.ps.forEach((p, i) => { if (p[2]) { const v = a[i].$v; for (let k = 0; k < v.length; k++) v[k] = r[at + k]; places(a[i].$t, v); at += v.length; } }); //@any
      return wrap(ret, r, 0);
    };
  }
  for (const [name, why] of D.skipped) fns[name] = () => { throw new Error(\`\${name} can't keep its data in WebAssembly: \${why}\`); };
  return { fns, FAIL: $FAIL, skipped: D.skipped,
    collect, get memory() { return { used: (x.top() >>> 0) - $wa.base, size: $wa.mem.buffer.byteLength }; } //@list
    collect: () => 0, get memory() { return { used: 0, size: $wa.mem.buffer.byteLength }; } //@nolist
  };
};`;

  // The body of an async-returning function ($out, $host, $fs) that gives { fns, collect, FAIL, memory }.
  // opts.slack: how many bytes of leftovers to allow before the first cleanup.
  V.liveJS = (prog, opts = {}) => {
    if (!prog.wasm || !prog.wasm.bytes) throw new Error('nothing in this file compiles to WebAssembly' + ((prog.wasm && prog.wasm.skipped || [])[0] ? `: ${prog.wasm.skipped[0].name}: ${prog.wasm.skipped[0].reason}` : ''));
    const d = { ...describe(prog), slack: opts.slack === undefined ? 16 * 1024 * 1024 : opts.slack }, live = runtimeFor(d);
    // only what the JavaScript here calls is exported, and only what those functions call is in the module
    const names = new Set([...d.fns.map((f) => f.w), ...[...live.matchAll(/\bx\.(\w+)\(/g)].map((m) => m[1])]);
    const needs = prog.wasm.only(names).imports;
    if (needs.includes('full')) names.add('alloc');   // $wa.full makes room for the undo log
    if (d.types.some((t) => t.k === 'str') || needs.some((n) => n.startsWith('x_'))) names.add('tnew').add('tflat');   // what $wa.made and $wa.str call
    const { bytes, imports } = prog.wasm.only(names);
    return V.shrink(`${V.JS_RUNTIME}\n${V.WASM_RUNTIME}\n${live}
return $wasmInit($chars(${V.wasmChars(bytes)}), ${JSON.stringify(prog.wasm.strs || [])}${prog.wasm.base ? `, ${prog.wasm.base}` : ''}).then((x) => { if (!x) throw new Error('this device has no WebAssembly'); return $live(${JSON.stringify(d)}, x); });`, imports);
  };
  function runtimeFor(d) {
    const has = new Set(d.types.map((t) => (t.k === 'arr' ? 'list' : t.k)));
    if (['list', 'struct', 'enum', 'bytes'].some((k) => has.has(k))) has.add('any');
    if (d.types.some((t) => (t.fields || (t.cases || []).flatMap((c) => c[1])).some((f) => d.types[f[1]].k === 'str')) || has.has('bytes')) has.add('list');   // strings or bytes that outlive a call
    if (!has.has('list')) has.add('nolist');
    if (d.fns.some((f) => f.maps)) has.add('map');
    const open = [];
    return RUNTIME.split('\n').filter((l) => {
      const m = /\/\/@(\w*)([{}]?)/.exec(l);
      if (m && m[2] === '{') { open.push(has.has(m[1])); return false; }
      if (m && m[2] === '}') { open.pop(); return false; }
      return open.every(Boolean) && (!m || has.has(m[1]));
    }).join('\n');
  }
  // A JavaScript module for web pages, with the program inside and no compiler: `import open from './file.js'`.
  V.webText = (prog, name) => {
    const js = V.liveJS(prog), used = (n) => js.includes(n);
    const maths = 'const maths = Object.create(null); for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === \'function\') maths[k] = Math[k];\n  ';
    return `// Made by sprout ${V.version} from ${name}. Don't edit: change that file and build again.
//   import open from './${name.replace(/\.spr?$/, '')}.js'
//   const { fns } = await open()
export default function open({ out = console.log, host = {} } = {}) {
  ${used('$host') ? maths : ''}return $open(out, ${used('$host') ? 'Object.assign(maths, host)' : 'host'}, null);
}
function $open($out, $host, $fs) {
${js}}
`;
  };
})(globalThis.Sprout = globalThis.Sprout || {});
