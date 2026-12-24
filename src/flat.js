// Which structs the native backend can keep as plain numbers side by side: in registers, and in a list one after the other. The
// others live in a box of their own, behind a pointer.
(function (V) {
  'use strict';
  const MOST = 16;          // numbers in one struct
  const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!SKIP.has(k)) walk(n[k], f); };
  const ODD = new Set(['Lambda', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime']);
  const isStruct = (t) => !!t && t.k === 'struct';

  // The two ways differ in one thing. `&place` is the struct that's there when the call is made: if other code puts a new one
  // in its place meanwhile, the function goes on with the old one. A box can do that; numbers in place would be written over,
  // or, in a list that grows, move. So where a struct is handed over like that (or gone through with `for &x`), the code that
  // runs until it's given back is looked at, and a struct that could be replaced or moved by it isn't kept flat.
  function find(prog) {
    const structs = prog.structs || new Map(), enums = prog.enums || new Map(), out = new Map(); if (!structs.size) return out;
    // ---- by what's in them ----
    const shapes = new Map(), shape = (name) => {
      if (shapes.has(name)) return shapes.get(name);
      shapes.set(name, null); const st = structs.get(name); if (!st || !st.fields.length) return null;       // (null meanwhile: one that contains itself)
      const fields = []; let at = 0;
      for (const f of st.fields) {
        const t = f.type, in_ = isStruct(t) ? shape(t.name) : null, n = in_ ? in_.slots : t && ['int', 'float', 'bool'].includes(t.k) && !t.c ? 1 : 0;
        if (!n) return null; fields.push({ name: f.name, type: t, at, n }); at += n;
      }
      const r = at <= MOST ? { slots: at, fields } : null; shapes.set(name, r); return r;
    };
    for (const name of structs.keys()) shape(name);
    if (![...shapes.values()].some(Boolean)) return out;
    const plain = (t) => isStruct(t) && !!shapes.get(t.name), no = new Set();
    // is a struct of type s in one of type t, or t itself, with nothing but flat ones between them?
    const inside = (t, s) => structs.get(t).fields.some((f) => plain(f.type) && holds(f.type.name, s)), holds = (t, s) => t === s || inside(t, s);

    // ---- where they'd be in something that holds one number for each value: a map, or what C is given ----
    const seen = new Set(), type = (t) => {
      if (!t || typeof t !== 'object' || seen.has(t)) return; seen.add(t);
      if (t.k === 'map' && isStruct(t.of)) no.add(t.of.name);
      if (t.of) type(t.of); if (t.ret) type(t.ret); if (Array.isArray(t.params)) t.params.forEach(type);
    };
    const given = (t) => { if (!t || typeof t !== 'object') return; if (isStruct(t)) no.add(t.name); if (t.of) given(t.of); };
    for (const st of structs.values()) for (const f of st.fields) type(f.type);
    for (const en of enums.values()) for (const v of en.variants) for (const f of v.fields) type(f.type);

    // ---- what code does to structs that others can see ----
    const fns = new Map(), sites = [], recOf = (c) => (!c || c.builtin ? null : c.kind === 'Ident' ? c.rec : c.modRec);
    const root = (e) => (e.kind === 'Field' ? root(e.obj) : e), byRef = (r) => !!r && (r.byRef || r.inout);
    const elem = (t) => (t && t.k === 'arr' ? t.of : null);
    // puts: types put in a place (mem: an element of a list or map), over: types written over where they are, moves: the types of lists that grow or shrink
    function does(node) {
      const d = { puts: { global: new Set(), mem: new Set(), ref: new Set() }, over: new Set(), moves: new Set(), odd: false, calls: new Set() };
      walk(node, (n) => {
        if (n.kind === 'Fn' || n.kind === 'Import') return false;
        if (ODD.has(n.kind)) d.odd = true;
        if (n.kind === 'Assign') {
          const g = n.target, t = g.ty || (g.rec && g.rec.type); if (!isStruct(t)) return;
          const r = root(g), v = r.kind === 'Ident' ? r.rec : null;
          if (g.kind === 'Ident' && byRef(v)) { d.over.add(t.name); return; }
          if (!plain(t)) return;               // (a box: it's replaced, not written over)
          if (!v) d.puts.mem.add(t.name); else if (byRef(v)) d.puts.ref.add(t.name); else if (v.global) d.puts.global.add(t.name);
        }
        if (n.kind === 'Call') {
          const c = n.callee, r = recOf(c);
          if (c.builtin) { if (c.name === 'push' || c.name === 'pop') { const t = elem(n.args[0].ty); if (plain(t)) d.moves.add(t.name); else if (!t || t.k === 'any') d.odd = true; } }
          else if (r && r.kind === 'fn' && r.fn && r.fn.body) d.calls.add(r.fn); else if (!r || !['struct', 'enum', 'extern'].includes(r.kind)) d.odd = true;
        }
      });
      return d;
    }
    const known = new Map(), of = (fn) => { if (!known.has(fn)) known.set(fn, does(fn.body)); return known.get(fn); };
    // `kind`: where the struct is that's handed over: a variable of the function's own (local), global, in a list (mem), or it was handed over itself (ref)
    function check(kind, s, first) {
      if (!plain(s) || no.has(s.name)) return; const S = s.name, done = new Set(), todo = [first]; let bad = false;
      const any = (set) => { for (const t of set) if (holds(t, S)) return true; return false; };
      while (todo.length && !bad) {
        const d = todo.pop();
        bad = d.odd || any(d.puts.ref) || [...d.over].some((t) => inside(t, S)) || ((kind === 'global' || kind === 'ref') && any(d.puts.global)) || ((kind === 'mem' || kind === 'ref') && (any(d.puts.mem) || any(d.moves)));
        for (const g of d.calls) if (!done.has(g)) { done.add(g); todo.push(of(g)); }
      }
      if (bad) no.add(S);
    }
    function look(node) {
      walk(node, (n) => {
        if (n.kind === 'Fn' || n.kind === 'Import') return false;
        type(n.ty); if (n.rec && n.rec.type) type(n.rec.type);
        if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) if (r) type(r.type);
        if (n.kind === 'Call' && n.args.some((a) => a.kind === 'Ref')) {
          const r = recOf(n.callee), f = r && r.kind === 'fn' && r.fn && r.fn.body ? r.fn : null;
          for (const a of n.args) if (a.kind === 'Ref') {
            const x = root(a.e), v = x.kind === 'Ident' ? x.rec : null, s = a.e.ty || (v && v.type) || a.ty;
            sites.push(() => check(!v ? 'mem' : byRef(v) ? 'ref' : v.global ? 'global' : 'local', s, f ? { puts: { global: [], mem: [], ref: [] }, over: [], moves: [], odd: false, calls: [f] } : { odd: true, puts: { ref: [] }, over: [], calls: [] }));
          }
        }
        if (n.kind === 'For' && n.byRef) sites.push(() => check('mem', n.rec.type, does(n.body)));
      });
    }
    (function all(list, module) {
      for (const s of list) {
        if (s.kind === 'Import') { if (s.module && !fns.has(s.module)) { fns.set(s.module, true); all(s.module.body, true); } continue; }
        if (s.kind === 'Extern') { for (const p of s.params) given(p.type); if (s.sig) given(s.sig.ret); continue; }
        if (s.kind !== 'Fn') { look(s); continue; }
        if (!(s.rec && s.rec.reachable)) continue;      // (natively, what nobody calls isn't there)
        for (const p of s.params) type(p.type); if (s.sig) type(s.sig.ret);
        look(s.body); walk(s.body, (n) => { if (n.kind === 'Fn') all([n], false); });
      }
    })(prog.body, false);
    for (const f of sites) f();

    // ---- a struct is flat if all that's in it is ----
    const ok = (name) => !no.has(name) && !!shapes.get(name) && structs.get(name).fields.every((f) => !isStruct(f.type) || ok(f.type.name));
    for (const name of structs.keys()) if (ok(name)) out.set(name, shapes.get(name));
    return out;
  }
  const found = new WeakMap();
  V.flatStructs = (prog) => { if (!found.has(prog)) found.set(prog, find(prog)); return found.get(prog); };
})(globalThis.Sprout = globalThis.Sprout || {});
