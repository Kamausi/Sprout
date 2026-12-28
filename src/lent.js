// Variables that only look at what somebody else has. `let row = grid[i]` needs no reference of its own as long as nothing takes that row
// out of the grid while `row` is still used: the grid has one. The same goes for what a `match` or a loop hands out, and for parameters,
// which whoever makes the call has. For the native backend, which counts references.
//
// Goes through a function backwards and keeps which variables are used further on. Where something may let go of what one of those stands
// for, that one needs a reference of its own after all.
(function (V) {
  'use strict';
  const NOT = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind) f(n); for (const k in n) if (!NOT.has(k)) walk(n[k], f); };
  const ownFn = (e) => { const c = e.callee, r = c.builtin ? null : c.kind === 'Ident' ? c.rec : c.modRec; return r && r.kind === 'fn' && r.fn && r.fn.body ? r.fn : null; };
  const effects = (c) => (Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name][2] || [] : null);
  // Code that may run at another moment than where it stands, or that this can't see
  const ODD = new Set(['Lambda', 'Fn', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime']);
  const ANY = '?';

  // o:  counted(type)    are references to values of this type counted?
  //     structs, enums   what they're made of
  // Returns lent(fn): a Map from each variable of the function that needs no reference to the variables it's read out of, all the way up.
  V.lentVars = function (o) {
    const key = (t) => (!t || t.k === 'any' ? ANY : t.k === 'arr' || t.k === 'map' ? `${t.k}(${key(t.of)})` : t.name ? `${t.k} ${t.name}` : t.k);
    // everything that can go when a value of this type goes: the types of what's in it, and its own
    const insides = new Map(), inside = (type) => {
      const k = key(type); if (insides.has(k)) return insides.get(k);
      const s = new Set(), go = (t) => {
        const x = key(t); if (x.includes(ANY)) s.add(ANY); if (x === ANY || !o.counted(t) || s.has(x)) return; s.add(x);
        if (t.k === 'arr' || t.k === 'map') { if (t.k === 'map') s.add('str'); go(t.of); return; }
        const d = t.k === 'struct' ? o.structs.get(t.name) : t.k === 'enum' ? o.enums.get(t.name) : null;
        if (d) for (const f of d.fields || d.variants.flatMap((v) => v.fields)) go(f.type); else if (t.k === 'struct' || t.k === 'enum') s.add(ANY);
      };
      go(type); insides.set(k, s); return s;
    };
    const NONE = new Set(), ALL = new Set([ANY]);
    // What this one step takes out of places that aren't variables of the function itself. (Not what a function it calls does.)
    function takes(n) {
      if (n.kind === 'Assign') { const g = n.target; return g.kind === 'Ident' ? (!g.rec || g.rec.global || g.rec.inout || g.rec.byRef ? inside(g.rec && g.rec.type) : NONE) : g.kind === 'Index' ? (g.obj.ty && g.obj.ty.k === 'bytes' ? NONE : inside(g.obj.ty && g.obj.ty.of)) : inside(g.ty); }
      if (n.kind === 'Call' && n.callee.builtin) {
        const t = n.args[0] && n.args[0].ty, fx = effects(n.callee), name = n.callee.name;
        if (name === 'pop') return inside(t && t.of); if (name === 'remove') return new Set(['str', ...inside(t && t.of)]);
        return !fx || fx.includes('suspends') || fx.includes('unsafe') || (fx.includes('mut') && !V.GROWS.has(name) && name !== '$room' && name !== 'sort' && !V.INTO_BYTES.has(name)) ? ALL : NONE;
      }
      return (n.kind === 'Call' && !ownFn(n)) || ODD.has(n.kind) ? ALL : NONE;
    }
    // a list that only this function can see: nobody else misses what's taken out of it
    const listOf = (n) => { const l = n.kind === 'Assign' ? (n.target.kind === 'Index' ? n.target.obj : null) : n.kind === 'Call' && n.callee.builtin && n.callee.name === 'pop' ? n.args[0] : null; return l && l.kind === 'Ident' ? l.rec : null; };
    // the same for calling a function, with all that it calls
    const calls = new Map();
    function taken(fn) {
      if (calls.has(fn)) return calls.get(fn);
      const out = new Set(), seen = new Set([fn]), todo = [fn];
      while (todo.length) {
        const f = todo.pop(), own = V.ownLists(f);
        walk(f.body, (n) => {
          if (n.kind === 'Call') { const g = ownFn(n); if (g && !seen.has(g)) { seen.add(g); todo.push(g); } }
          if (!own.has(listOf(n))) for (const x of takes(n)) out.add(x);
        });
      }
      calls.set(fn, out); return out;
    }

    // The variables that a value is read out of, if it's read straight from a place: `a` for `a.b[i].c`. Null for anything else.
    function from(e) {
      if (e.kind === 'Ident') return e.rec && !e.rec.kind && !e.constPI && !e.constInt ? [e.rec] : null;
      if (e.kind === 'Field') return e.modRec ? null : from(e.obj);
      if (e.kind === 'Index') return e.obj.ty && (e.obj.ty.k === 'arr' || e.obj.ty.k === 'map') ? from(e.obj) : null;
      if (e.kind === 'Str' || (e.kind === 'EnumLit' && !e.args.length)) return [];      // it's there as long as the program runs
      if (e.kind === 'Or') { const a = from(e.l), r = e.r.kind === 'Block' && e.r.stmts.length === 1 && e.r.stmts[0].kind === 'ExprStmt' ? e.r.stmts[0].expr : e.r, b = a && from(r); return b && [...a, ...b]; }
      return null;
    }
    // `for x in split(s, ",")` makes one text a round, and never a list of them
    const pieces = (e) => e.kind === 'Call' && !!e.callee.builtin && e.callee.name === 'split';
    // something new, or a piece of it: nobody else has it, and it's kept until the statement it's in is over
    const isNew = (e) => ['Call', 'Array', 'StructLit', 'EnumLit'].includes(e.kind) || (((e.kind === 'Field' && !e.modRec) || (e.kind === 'Index' && !!e.obj.ty && (e.obj.ty.k === 'arr' || e.obj.ty.k === 'map'))) && isNew(e.obj));

    const known = new Map();
    function lent(fn) {
      if (known.has(fn)) return known.get(fn);
      const out = new Map(); known.set(fn, out);
      let odd = false; walk(fn.body, (n) => { if (ODD.has(n.kind)) odd = true; }); if (odd) return out;
      const own = V.ownLists(fn), root = (e) => { while (e.kind === 'Field' && !e.modRec) e = e.obj; return e.kind === 'Ident' ? e.rec : null; };
      const written = new Set(); walk(fn.body, (n) => { if (n.kind === 'Assign') written.add(root(n.target)); if (n.kind === 'Ref') written.add(root(n.e)); });

      // ---- which ones it could be ----
      const may = new Map();      // variable -> { key, up: what it's read out of, all the way up, copy: it must not see changes to the struct }
      const offer = (rec, up) => {
        const same = !!rec && (!!rec.inout || !!rec.byRef); if (!rec || !up || rec.global || rec.packed || !rec.type || !o.counted(rec.type) || key(rec.type).includes(ANY) || (written.has(rec) && !same)) return;
        const all = new Set(); for (const r of up) { all.add(r); if (may.has(r)) for (const x of may.get(r).up) all.add(x); }
        may.set(rec, { key: key(rec.type), up: all, copy: !same && rec.type.k === 'struct' });
      };
      for (const p of fn.params) offer(p.rec, []);
      walk(fn.body, (n) => {
        if (n.kind === 'Let') offer(n.rec, from(n.value));
        else if (n.kind === 'If' && n.bind) offer(n.rec, from(n.cond));
        else if (n.kind === 'For' && n.iter.ty && (n.iter.ty.k === 'arr' || n.iter.ty.k === 'map') && !pieces(n.iter)) offer(n.rec, from(n.iter) || (isNew(n.iter) ? [] : null));      // (the loop itself keeps the list)
        else if (n.kind === 'Match') { const up = from(n.subj) || (isNew(n.subj) ? [] : null); for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) offer(r, up); }
      });
      if (!may.size) return out;

      // ---- backwards ----
      // live: which of them are used further on. later: the same for whoever deals with a failure here. loops: for a `break` or `continue`.
      let live = new Set(); const later = [], loops = [], needs = new Set(), or = (a, b) => { const s = new Set(a); for (const x of b) s.add(x); return s; };
      const uses = (n) => { const s = new Set(); walk(n, (x) => { if (x.kind === 'Ident' && may.has(x.rec)) s.add(x.rec); }); return s; };
      // Something lets go of values of these types (types), of what the variable `rec` had, or changes a struct (n). list: only out of this list
      function gone(n, types, rec, list) {
        const group = own.get(list), hit = (r) => {
          if (needs.has(r)) return; const m = may.get(r);
          if ((rec && m.up.has(rec)) || ((types.has(ANY) || types.has(m.key)) && (!group || [...m.up].some((x) => own.get(x) === group))) || (m.copy && V.mayChange(n, r.type, o.structs))) needs.add(r);
        };
        live.forEach(hit); for (const l of later) l.forEach(hit);
      }
      // What's read straight from a variable is used until all the parts of an expression are known
      const direct = (parts) => { for (const e of parts) { const up = e && e.kind && from(e.kind === 'Ref' ? e.e : e); if (up) for (const r of up) if (may.has(r)) live.add(r); } };
      const parts = (l) => { direct(l); for (let i = l.length - 1; i >= 0; i--) ex(l[i]); };
      const body = (b) => { if (b.kind === 'Block') for (let i = b.stmts.length - 1; i >= 0; i--) st(b.stmts[i]); else ex(b); };
      function ex(e) {
        switch (e.kind) {
          case 'Num': case 'Str': case 'Bool': case 'Null': return;
          case 'Ident': if (may.has(e.rec)) live.add(e.rec); return;
          case 'Quant': case 'Old': live = or(live, uses(e)); return;
          case 'Unary': case 'Ref': ex(e.e); return;
          case 'Field': if (!e.modRec) ex(e.obj); return;
          case 'Index': parts([e.obj, e.idx]); return;
          case 'Bin': if (e.op === '&&' || e.op === '||') { const l = new Set(live); ex(e.r); live = or(live, l); ex(e.l); } else parts([e.l, e.r]); return;
          case 'Array': parts(e.items); return;
          case 'StructLit': parts(e.fields.map((f) => f.value)); return;
          case 'EnumLit': parts(e.args); return;
          case 'Range': parts([e.lo, e.hi]); return;
          case 'Call': { const g = ownFn(e); gone(e, g ? taken(g) : takes(e), null, g ? null : listOf(e)); parts(e.args); return; }
          case 'If': {
            const l = new Set(live), fails = !!e.bind || !!e.condFails; if (e.else) body(e.else); const no = live; live = l; body(e.then); live = or(live, no);
            if (fails) later.push(no); ex(e.cond); if (fails) later.pop(); if (e.bind) live.delete(e.rec); return;      // (what it stands for is there from when it's read, in the condition)
          }
          case 'Or': case 'Try': {
            const l = new Set(live); body(e.kind === 'Or' ? e.r : e.else); const no = live; live = l;
            later.push(no); body(e.kind === 'Or' ? e.l : e.body); later.pop(); live = or(live, no); return;
          }
          case 'Block': body(e); return;
          case 'Arena': body(e.body); return;
          case 'Match': {
            const l = live, recs = e.arms.flatMap((a) => (a.pat && a.pat.recs) || []); let all = new Set();
            for (const a of e.arms) { live = new Set(l); body(a.body); all = or(all, live); }
            live = all; if (!from(e.subj)) for (const r of recs) live.delete(r); ex(e.subj); for (const r of recs) live.delete(r); return;
          }
        }
        throw new Error(`lent.js doesn't know ${e.kind}`);
      }
      function st(n) {
        switch (n.kind) {
          case 'Struct': case 'Enum': case 'Extern': return;
          case 'ExprStmt': ex(n.expr); return;
          case 'Let': ex(n.value); live.delete(n.rec); return;
          case 'Assign': {
            const g = n.target; gone(n, takes(n), g.kind === 'Ident' ? g.rec : null, listOf(n));
            parts([...(g.kind === 'Index' ? [g.obj, g.idx] : [g.kind === 'Field' ? g.obj : g]), n.value]); return;      // (`p = v` writes to the struct that a `p` handed over as `&place` stands for)
          }
          case 'Return': live = new Set(atEnd); if (n.value) ex(n.value); return;
          case 'Fail': live = new Set(); return;
          case 'Break': case 'Continue': live = new Set(loops[loops.length - 1]); return;
          case 'Assert': live = or(live, uses(n.clause)); return;
          case 'While': case 'For': {
            const made = new Set([n.rec]); walk(n.body, (x) => { if (x.kind === 'Let' || x.kind === 'For' || x.kind === 'If') made.add(x.rec); if (x.kind === 'Match') for (const a of x.arms) for (const r of (a.pat && a.pat.recs) || []) made.add(r); });
            const again = new Set(live); for (const r of uses([n.cond, n.body, n.invariants, n.decreases])) if (!made.has(r)) again.add(r);      // whatever a round uses, the next one does too
            live = new Set(again); loops.push(again); body(n.body); loops.pop(); live = new Set(again);
            if (n.cond) { ex(n.cond); live = or(live, again); } else if (n.iter.kind === 'Range') parts([n.iter.lo, n.iter.hi]); else ex(n.iter); return;
          }
        }
        throw new Error(`lent.js doesn't know ${n.kind}`);
      }
      const atEnd = uses((fn.ensures || []).filter((c) => !c.proven)); live = new Set(atEnd);
      body(fn.body);
      for (const [r, m] of may) if (!needs.has(r)) out.set(r, m.up);
      return out;
    }
    return lent;
  };
})(globalThis.Sprout = globalThis.Sprout || {});
