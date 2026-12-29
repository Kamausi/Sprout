// Lists and numbers that a struct holds, or that stand outside all functions, and that a loop works with: shared by the native and
// WebAssembly backends.
//
// `for i in 0..len(w.x) { w.x[i] += w.vx[i] * dt }`: most programs keep what they work with in a struct. But everything that makes a loop
// fast (one look before it starts whether all places are there, several rounds at a time, a `try` that needs no notes) is about lists that
// have a name of their own. So while the backends are at work, such a loop has them: `let x = w.x` and `let vx = w.vx` stand just before
// it, and the loop uses those. The same goes for a number (`w.width`), which would be read from memory in every round, for what stands
// outside all functions, and for a `try` that writes to such a list, or to such bytes.
//
// That's only right for what stays the same for as long as the loop runs. A parameter or a `let` is a value, so whatever is in it does.
// A `var`, or what was handed over as `&place`, does if nothing in the loop, nor in a function that's called there, writes to such a field.
(function (V) {
  'use strict';
  const SHARED = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
  const ODD = new Set(['Lambda', 'Fn', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime', 'ComptimeBlock']);      // code that may run at another moment than where it stands
  const KEPT = new Set(['arr', 'bytes', 'int', 'float', 'bool']);

  // `w.size.width`: { rec: the variable w, path: [[type of the struct, name of the field], ...] }, or null for what isn't read straight from a
  // variable. One that stands outside all functions is such a place itself, with an empty path.
  function place(e) {
    const path = []; let x = e; while (x.kind === 'Field' && !x.modRec && x.obj.ty && x.obj.ty.k === 'struct') { path.unshift([x.obj.ty.name, x.name]); x = x.obj; }
    const rec = x.kind === 'Ident' ? x.rec : null;
    return rec && rec.type && (path.length ? rec.type.k === 'struct' : rec.global) ? { rec, path } : null;
  }
  // Does such a place hold the same for as long as the statement s runs? A struct is in one place only, so what's in it changes when a field on the way there
  // gets another value, or when another struct takes the place of one on the way, or of one that the variable's struct is a part of.
  function stays({ rec, path }, s, structs) {
    if (!rec.mut) return true; const w = V.structsWritten(s); if (!w || w.vars.has(rec)) return false;
    const holds = (name, type, seen = new Set()) => {      // is there a struct of that type in every struct called name?
      if (name === type) return true; if (seen.has(name)) return false; seen.add(name); const d = structs.get(name); return !d || d.fields.some((f) => f.type.k === 'any' || (f.type.k === 'struct' && holds(f.type.name, type, seen)));
    };
    return !path.some(([type, field], i) => w.fields.has(`${type}.${field}`) || [...w.puts].some((name) => (i ? name === type : holds(name, type))));
  }

  // Every change to the tree, in order: [what holds it, under which name, what was there, what's there while the backends are at work]
  function plan(prog) {
    const steps = [], structs = prog.structs || new Map(), put = (o, k, v) => { steps.push([o, k, o[k], v]); o[k] = v; };
    // Variables outside all functions: a number that's written in the program is known better than any variable, and one that no function mentions is one of the code's there
    const numbers = new Set(), mentioned = new Set(), files = new Set();
    (function look(n, inside) {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) look(x, inside); return; }
      if (n.kind === 'Import') { if (n.module && !files.has(n.module)) { files.add(n.module); look(n.module.body, false); } return; }
      if (n.kind === 'Fn' || n.kind === 'Lambda') inside = true; if (inside && n.kind === 'Ident' && n.rec && n.rec.global) mentioned.add(n.rec);
      if (n.kind === 'Let' && !n.mut && n.rec && n.rec.global) { const v = n.value.kind === 'Unary' && n.value.op === '-' ? n.value.e : n.value; if (v.kind === 'Num' || v.kind === 'Bool') numbers.add(n.rec); }
      for (const k in n) if (!SHARED.has(k)) look(n[k], inside);
    })(prog.body, false);
    // What's taken out of the loop or `try` s (at `code`): the `let`s that go before it. id: the function it's in
    function before(s, code, loop, id) {
      const made = new Set(), found = new Map(); let writes = false;      // made: variables that are only there inside
      (function walk(n, owner, key, how) {      // how: 'set' for what gets another value, 'into' for the list that a place in it is written to; bytes are written to by functions
        if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x, i) => walk(x, n, i, null)); return; } if (ODD.has(n.kind)) return;
        if (n.kind === 'Let' || n.kind === 'For' || n.bind) made.add(n.rec); if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) made.add(r);
        if (n.kind === 'Call' && n.callee.builtin && (n.callee.name === 'copy_bytes' || V.INTO_BYTES.has(n.callee.name)) && place(n.args[0])) writes = true;
        const p = how !== 'set' && (n.kind === 'Field' || n.kind === 'Ident') && n.ty && KEPT.has(n.ty.k) ? place(n) : null;
        if (p) {
          if (!p.path.length && (numbers.has(p.rec) || !mentioned.has(p.rec))) return; let m = found.get(p.rec); if (!m) found.set(p.rec, m = new Map());
          const name = p.path.map((x) => x[1]).join('.'); if (!m.has(name)) m.set(name, { ...p, uses: [] }); m.get(name).uses.push([owner, key, n]); if (how === 'into') writes = true; return;
        }
        for (const k in n) if (!SHARED.has(k)) walk(n[k], n, k, n.kind === 'Assign' && k === 'target' ? 'set' : n.kind === 'Index' && k === 'obj' && how === 'set' ? 'into' : null);
      })(code, null, null, null);
      if (!loop && !writes) return [];
      return [...found.values()].flatMap((m) => [...m.values()]).filter((p) => !made.has(p.rec) && stays(p, s, structs)).map(({ rec, path, uses }) => {
        const n = uses[0][2], name = path.length ? path[path.length - 1][1] : V.plainName(rec.name), own = { name, type: n.ty, mut: false, global: false, fnId: id === null ? rec.fnId : id };
        for (const [owner, key, e] of uses) put(owner, key, { line: e.line, col: e.col, kind: 'Ident', name, rec: own, ty: e.ty });
        return { line: n.line, col: n.col, kind: 'Let', name, mut: false, value: n, rec: own };
      });
    }
    const seen = new Set();
    (function look(n, id, module) {      // id: the function it's in
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { for (const x of n) look(x, id, module); return; }
      if (n.kind === 'Import') { look(n.module, null, true); return; } if (n.kind === 'Fn' && module && !(n.rec && n.rec.reachable)) return; if (n.fnId !== undefined) id = n.fnId;
      const at = n.kind === 'Program' ? 'body' : 'stmts', list = n[at];
      if (Array.isArray(list)) {
        const to = list.flatMap((s) => {
          if (s.kind === 'For' || s.kind === 'While') return [...before(s, s, true, id), s];
          const e = s.kind === 'ExprStmt' ? s.expr : ['Let', 'Return', 'Assign'].includes(s.kind) ? s.value : null; return e && e.kind === 'Try' ? [...before(s, e.body, false, id), s] : [s];
        });
        if (to.length > list.length) put(n, at, to);
      }
      for (const k in n) if (!SHARED.has(k)) look(n[k], id, module);
    })(prog, null, false);
    for (const [o, k, was] of steps.slice().reverse()) o[k] = was; return steps;
  }
  V.placeOf = place; V.staysSame = stays;
  // f(), while the loops in `prog` use variables of their own for what stays the same in a struct. (The same ones every time: what's found out about them is kept.)
  const known = new WeakMap();
  V.withFields = function (prog, f) {
    if (V.noFields) return f(); if (!known.has(prog)) known.set(prog, plan(prog)); const steps = known.get(prog);
    for (const [o, k, , to] of steps) o[k] = to; V.treeChanged();
    try { return f(); } finally { for (const [o, k, was] of steps.slice().reverse()) o[k] = was; V.treeChanged(); }
  };
})(globalThis.Sprout = globalThis.Sprout || {});
