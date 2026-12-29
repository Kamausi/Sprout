// What a failure has to put back: only what was written before something could still fail, and only what somebody can look at
// afterwards. Shared by the native and WebAssembly backends.
(function (V) {
  'use strict';
  const NOT = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']), SKIP = new Set([...NOT, 'invariants', 'decreases', 'requires', 'ensures', 'clause']);
  const walk = (n, f, skip = SKIP) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f, skip); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!skip.has(k)) walk(n[k], f, skip); };
  const recOf = (c) => (!c || c.builtin ? null : c.kind === 'Ident' ? c.rec : c.modRec);
  const ownFn = (e) => { const r = recOf(e.callee); return r && r.kind === 'fn' && r.fn && r.fn.body ? r.fn : null; };
  const effects = (c) => (Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name][2] || [] : null);
  const isList = (t) => !!t && (t.k === 'arr' || t.k === 'bytes'), plain = (t) => !!t && ['int', 'float', 'bool', 'str', 'void'].includes(t.k);
  // Code that may run at another moment than where it stands
  const ODD = new Set(['Lambda', 'Fn', 'Arena', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime']);
  // a function, and every function it can get to
  const reached = (fn, done) => { const all = [], seen = new Set(), go = (f) => { if (seen.has(f) || done(f)) return; seen.add(f); all.push(f); walk(f.body, (n) => { if (n.kind === 'Call') { const g = ownFn(n); if (g) go(g); } }); }; go(fn); return all; };

  // ---- lists that only one function can see ----
  // A list made by a function, that's never stored anywhere, nor handed to a function that keeps it: only the function's own
  // variables lead to it. Variables that may stand for the same list are one group. Bytes count as a list, and a slice of them is
  // the same bytes.
  const NEW = new Set(['array', 'split', 'keys', 'values', 'concat', 'slice', 'new_bytes', 'bytes_of', 'bytes_from', 'f32_bytes', 'f64_bytes', 'read_file', 'embed_bytes', '$room']);      // these give back a new list, or new bytes
  // function -> { kept: which parameters it keeps (or gives back), own: variable -> its group, from: for a variable whose list the function made, or was
  // handed: the numbers of the parameters it may be }
  const facts = new WeakMap();
  function look(fn, kept) {              // kept(g, i): does function g keep its parameter i?
    const up = new Map(), group = (r) => { let x = r; while (up.has(x) && up.get(x) !== x) x = up.get(x); return x; };
    const gone = new Set(), other = new Set(), back = new Set();
    const mine = (r) => { if (!r || r.kind || r.global || !isList(r.type)) return false; if (!up.has(r)) up.set(r, r); return true; };
    // where a value goes: into a list variable, or it's only looked at, somebody else holds it from then on, or the function gives it back
    const LOOK = 'look', KEPT = 'kept', BACK = 'back';
    const to = (r) => (mine(r) ? r : r && plain(r.type) ? LOOK : KEPT), unknown = (dest) => { if (typeof dest === 'object') other.add(dest); };
    const everything = (n) => walk(n, (x) => { if (x.kind === 'Ident' && mine(x.rec)) gone.add(x.rec); }, NOT);
    function ex(e, dest) {
      if (!e || typeof e !== 'object') return; if (Array.isArray(e)) { for (const x of e) ex(x, dest); return; }
      switch (e.kind) {
        case 'Num': case 'Str': case 'Bool': case 'Null': case 'Quant': case 'Old': return;
        case 'Ident':
          if (!mine(e.rec)) unknown(dest); else if (typeof dest === 'object') up.set(group(e.rec), group(dest)); else if (dest !== LOOK) (dest === KEPT ? gone : back).add(e.rec);
          return;
        case 'Index': ex(e.obj, LOOK); ex(e.idx, LOOK); unknown(dest); return;
        case 'Field': ex(e.obj, LOOK); unknown(dest); return;
        case 'Array': ex(e.items, KEPT); return;
        case 'StructLit': for (const f of e.fields) ex(f.value, KEPT); return;
        case 'EnumLit': ex(e.args, KEPT); return;
        case 'Bin': ex(e.l, LOOK); ex(e.r, LOOK); unknown(dest); return;
        case 'Unary': case 'Ref': ex(e.e, LOOK); return;
        case 'If': ex(e.cond, e.bind ? to(e.rec) : LOOK); block(e.then, dest); if (e.else) block(e.else, dest); return;
        case 'Or': ex(e.l, dest); block(e.r, dest); return;
        case 'Try': block(e.body, dest); block(e.else, dest); return;
        case 'Block': block(e, dest); return;
        case 'Match': ex(e.subj, LOOK); for (const a of e.arms) { for (const r of (a.pat && a.pat.recs) || []) if (mine(r)) other.add(r); block(a.body, dest); } return;
        case 'Call': {
          const c = e.callee, g = ownFn(e);
          if (c.builtin && c.name === 'slice' && !(e.args[0].ty && e.args[0].ty.k === 'arr')) { ex(e.args[0], dest); e.args.slice(1).forEach((a) => ex(a, LOOK)); return; }
          if (c.builtin) { e.args.forEach((a, i) => ex(a, i && (c.name === 'push' || c.name === 'array') ? KEPT : LOOK)); if (!NEW.has(c.name)) unknown(dest); return; }
          e.args.forEach((a, i) => ex(a, g && !kept(g, i) ? LOOK : KEPT)); unknown(dest); return;
        }
      }
      everything(e); unknown(dest);
    }
    function block(b, dest) {
      if (b.kind !== 'Block') { ex(b, dest); return; }
      b.stmts.forEach((x, i) => (i === b.stmts.length - 1 && x.kind === 'ExprStmt' ? ex(x.expr, dest) : st(x)));
    }
    function st(n) {
      switch (n.kind) {
        case 'Let': ex(n.value, to(n.rec)); return;
        case 'ExprStmt': ex(n.expr, LOOK); return;
        case 'Assign': {
          const g = n.target; if (g.kind === 'Ident') { ex(n.value, g.rec && (g.rec.byRef || g.rec.inout) ? KEPT : to(g.rec)); return; }
          ex(g.obj, LOOK); if (g.idx) ex(g.idx, LOOK); ex(n.value, KEPT); return;
        }
        case 'Return': if (n.value) ex(n.value, BACK); return;
        case 'While': ex(n.cond, LOOK); block(n.body, LOOK); return;
        case 'For': if (n.iter.kind === 'Range') { ex(n.iter.lo, LOOK); ex(n.iter.hi, LOOK); } else ex(n.iter, LOOK); if (mine(n.rec)) other.add(n.rec); block(n.body, LOOK); return;
        case 'Fail': case 'Break': case 'Continue': case 'Assert': return;
      }
      everything(n);
    }
    const params = fn.params.map((p) => p.rec), given = params.filter(mine);
    block(fn.body, BACK);
    const strange = new Set([...other].map(group)), bad = new Set([...gone, ...other, ...given].map(group)), lost = new Set([...gone, ...back].map(group)), own = new Map(), from = new Map();
    for (const r of up.keys()) if (!bad.has(group(r))) own.set(r, group(r));
    for (const r of up.keys()) if (!strange.has(group(r))) from.set(r, params.flatMap((q, i) => (given.includes(q) && group(q) === group(r) ? [i] : [])));
    return { kept: new Set(params.map((r, i) => i).filter((i) => (up.has(params[i]) ? lost.has(group(params[i])) : !params[i] || !plain(params[i].type)))), own, from };
  }
  // Functions call each other, and themselves: start with none that keeps anything, and go on until nothing changes
  function learn(fn) {
    if (facts.has(fn)) return facts.get(fn);
    const all = reached(fn, (f) => facts.has(f)), now = new Map(), kept = (g, i) => { const x = facts.get(g) || now.get(g); return !!x && x.kept.has(i); };
    for (let more = true; more;) { more = false; for (const f of all) { const was = now.get(f), x = look(f, kept); now.set(f, x); if (!was || was.kept.size !== x.kept.size) more = true; } }
    for (const f of all) facts.set(f, now.get(f));
    return facts.get(fn);
  }
  const ownLists = (fn) => learn(fn).own;

  // ---- what nobody looks at any more once something has failed ----
  // For each `try`, `or` and `if` whose condition can fail: the groups of a function's own lists that are never looked at after
  // it failed. Whatever was written to them can stay.
  const ends = new WeakMap(), NONE = new Set();
  function lostLists(fn) {
    if (ends.has(fn)) return ends.get(fn);
    const own = ownLists(fn), out = new Map(), groups = new Set(own.values()); ends.set(fn, out); if (!own.size) return out;
    const names = new Map(), named = (n) => { if (!n) return NONE; if (!names.has(n)) { const s = new Set(); walk(n, (x) => { if (x.kind === 'Ident' && own.has(x.rec)) s.add(own.get(x.rec)); }, NOT); names.set(n, s); } return names.get(n); };
    const and = (...l) => { const s = new Set(); for (const x of l) for (const g of x) s.add(g); return s; };
    // the groups that live only within a loop's body: every round has new ones
    const within = (b) => { const made = new Set(), s = new Set(groups); walk(b, (x) => { if (x.kind === 'Let' && own.has(x.rec)) made.add(x.rec); }); for (const [r, g] of own) if (!made.has(r)) s.delete(g); return s; };
    const leaves = (b, caught) => {      // does this block always leave the function? caught: a failure is dealt with in this function
      const l = b && (b.kind === 'Block' ? b.stmts[b.stmts.length - 1] : { kind: 'ExprStmt', expr: b }); if (!l) return false;
      if (l.kind === 'Return') return true; if (l.kind === 'Fail') return !caught; if (l.kind !== 'ExprStmt') return false;
      const e = l.expr; return e.kind === 'Block' ? leaves(e, caught) : e.kind === 'If' ? !!e.else && leaves(e.then, caught) && leaves(e.else, caught) : e.kind === 'Match' ? !e.mayMiss && e.arms.every((a) => leaves(a.body, caught)) : false;
    };
    const fails = (node, handler, later, caught) => { const read = and(named(handler), leaves(handler, caught) ? NONE : later); out.set(node, new Set([...groups].filter((g) => !read.has(g)))); };
    // later: what may still be looked at after this piece of code
    function go(n, later, caught) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach((x, i) => go(x, and(later, ...n.slice(i + 1).map(named)), caught)); return; }
      switch (n.kind) {
        case 'Block': go(n.stmts, later, caught); return;
        case 'ExprStmt': go(n.expr, later, caught); return;
        case 'Let': case 'Return': go(n.value, later, caught); return;
        case 'While': case 'For': {
          const mine = within(n.body), whole = [n.cond, n.iter, n.invariants, n.decreases].map(named), again = and(later, ...whole, [...named(n.body)].filter((g) => !mine.has(g)));
          go(n.cond || n.iter, and(again, named(n.body)), caught); go(n.body, again, caught); return;
        }
        case 'Try': fails(n, n.else, later, caught); go(n.body, and(later, named(n.else)), true); go(n.else, later, caught); return;
        case 'Or': fails(n, n.r, later, caught); go(n.l, and(later, named(n.r)), true); go(n.r, later, caught); return;
        case 'If':
          if (n.bind || n.condFails) fails(n, n.else, later, caught);
          go(n.cond, and(later, named(n.then), named(n.else)), caught || !!n.bind || !!n.condFails); go(n.then, later, caught); go(n.else, later, caught); return;
        case 'Match': go(n.subj, and(later, ...n.arms.map((a) => named(a.body))), caught); for (const a of n.arms) go(a.body, later, caught); return;
      }
      const all = and(later, named(n)); for (const k in n) if (!SKIP.has(k)) go(n[k], all, caught);      // any of its parts may come last
    }
    go(fn.body, NONE, false);
    return out;
  }

  // ---- what a failure has to put back ----
  // Only what was written before something could still fail: `xs[i] = v` on its own fails before it writes anything.
  // o:  sure(e)    this index, division or pop can't fail
  //     calls(e)   a call of one of the program's functions: { writes, maps, fails, dirty, into }. into: the numbers of the parameters that are lists it
  //                writes to, writes: it writes to something else. dirty: it can fail after it wrote something
  //     maps       changing a map counts as writing memory (otherwise it's reported apart)
  //     memory(r)  a variable that lives in memory
  //     boxed(e)   this struct lives in memory, even where it's a variable's: writing a field, or handing it to an inout parameter, writes memory
  //     lost(r)    a list variable: whatever is written to its list can stay
  //     into(r)    a list variable, when it's asked what calling the function does: the numbers of the parameters its list may be, if it can't be any other
  //                that was there before
  //     given(r)   an inout parameter, when it's asked what calling the function does: whoever calls it knows what it handed over
  // Returns what was written when something can fail: { mem: memory, maps, locals: variables, given, spoilt: a parameter's list }, whether it can fail
  // at all (fails), and whether it writes memory, parameters' lists or changes maps at all (writes, into, changes).
  function risks(node, o) {
    const r = { mem: false, maps: false, given: false, spoilt: false, locals: new Set(), fails: false, writes: false, changes: false, into: new Set() };
    let given = false, handled = 0; const locals = new Set();
    const failPoint = () => { if (handled) return; r.fails = true; if (r.writes) r.mem = true; if (r.changes) r.maps = true; if (given) r.given = true; if (r.into.size) r.spoilt = true; for (const x of locals) r.locals.add(x); };
    const write = () => { r.writes = true; }, change = () => { if (o.maps) write(); else r.changes = true; };
    const root = (e) => (e.kind === 'Ident' ? e.rec : e.kind === 'Field' ? root(e.obj) : null);
    const inMemory = (e) => (e.kind === 'Ident' ? !!e.rec && (!!e.rec.byRef || !!(o.memory && o.memory(e.rec))) : e.kind === 'Field' ? inMemory(e.obj) || !!(o.boxed && o.boxed(e.obj)) : true);
    const changed = (l) => {      // something in the list l is written to, or its length changes
      const rec = l && l.kind === 'Ident' ? l.rec : null; if (rec && o.lost && o.lost(rec)) return;
      const p = rec && o.into && o.into(rec); if (p) for (const i of p) r.into.add(i); else write();
    };
    const lists = new Map();            // the variable of a `for &x in xs` -> xs
    const wrote = (t, inside) => {      // inside: the struct at t is changed where it is
      let b = t; while (b.kind === 'Field' && !b.modRec) b = b.obj;      // (a struct in a list, or a field of one, is a part of that list)
      if (b.kind === 'Index') { changed(b.obj); return; } if (b.kind === 'Ident' && lists.has(b.rec)) { changed(lists.get(b.rec)); return; }
      if (o.given && t.kind !== 'Index' && root(t) && o.given(root(t))) given = true; else if (inMemory(t) || (inside && o.boxed && o.boxed(t))) write(); else locals.add(root(t));
    };
    const inner = (f) => { handled++; try { f(); } finally { handled--; } };
    const body = (b) => { if (b.kind === 'Block') b.stmts.forEach(st); else ex(b); };
    // what a loop's body wrote may be there when the next round fails
    const twice = (f) => { const is = () => [r.writes, r.changes, given, locals.size, r.into.size].join(), had = is(); f(); if (is() !== had) f(); };
    function ex(e) {
      if (!e || typeof e !== 'object') return;
      if (Array.isArray(e)) { e.forEach(ex); return; }
      switch (e.kind) {
        case 'Ident': case 'Num': case 'Bool': case 'Str': case 'Null': return;
        case 'Index': ex(e.obj); ex(e.idx); if (!o.sure(e)) failPoint(); return;
        case 'Bin': ex(e.l); ex(e.r); if ((e.op === '/' || e.op === '%') && e.ty && e.ty.k === 'int' && !o.sure(e)) failPoint(); return;
        case 'Call': {
          for (const a of e.args) ex(a.kind === 'Ref' ? a.e : a);
          for (const a of e.args) if (a.kind === 'Ref') walk(a.e, (x) => { if (x.kind === 'Index' && !o.sure(x)) failPoint(); });      // looked up again, when all are known
          const c = e.callee;
          if (c.builtin) {
            const fx = effects(c) || ['fails', 'mut'];
            if (fx.includes('fails') && !o.sure(e)) failPoint();
            if (c.name === 'remove') change(); else if (fx.includes('mut')) changed(e.args[0]);
            return;
          }
          const g = o.calls(e); if (g.fails || e.checks) failPoint();
          for (const a of e.args) if (a.kind === 'Ref') wrote(a.e, true);
          for (const i of g.into) changed(e.args[i]); if (g.writes) write(); if (g.maps) change(); if (g.fails && g.dirty) failPoint();
          return;
        }
        case 'If':
          if (e.bind || e.condFails) inner(() => ex(e.cond)); else ex(e.cond);
          body(e.then); if (e.else) body(e.else); return;
        case 'Try': inner(() => body(e.body)); body(e.else); return;
        case 'Or': inner(() => ex(e.l)); body(e.r); return;
        case 'Block': body(e); return;
        case 'Match': ex(e.subj); if (e.mayMiss) failPoint(); for (const a of e.arms) body(a.body); return;
        case 'Quant': case 'Old': return;
        case 'Unary': ex(e.e); return;
        case 'Field': ex(e.obj); return;
        case 'StructLit': for (const f of e.fields) ex(f.value); return;
        case 'EnumLit': ex(e.args); return;
        case 'Array': ex(e.items); return;
        case 'Range': ex(e.lo); ex(e.hi); return;
      }
      for (const k in e) if (!SKIP.has(k)) ex(e[k]);      // (closures, arenas and so on: whatever is in them, and then as if they wrote and failed)
      if (e.kind) { write(); failPoint(); }
    }
    function st(s) {
      switch (s.kind) {
        case 'Let': ex(s.value); return;
        case 'ExprStmt': ex(s.expr); return;
        case 'Assign': {
          const t = s.target;
          if (t.kind === 'Index') { ex(t.obj); ex(t.idx); } else if (t.kind === 'Field') ex(t.obj);
          ex(s.value);
          if (t.kind === 'Index' && t.obj.ty && t.obj.ty.k === 'map') { if (s.op !== '=') failPoint(); change(); return; }   // `m[k] += 1` fails when k isn't there
          if (t.kind === 'Index' && !o.sure(t)) failPoint();
          if (t.kind !== 'Ident') walk(t.obj, (x) => { if (x.kind === 'Index' && !o.sure(x)) failPoint(); });      // looked up again, after the value
          wrote(t); return;
        }
        case 'Return': ex(s.value); return;
        case 'Fail': failPoint(); return;
        case 'Break': case 'Continue': case 'Assert': return;
        case 'While': ex(s.cond); twice(() => { body(s.body); ex(s.cond); }); return;
        case 'For':
          if (s.iter.kind === 'Range') { ex(s.iter.lo); ex(s.iter.hi); } else ex(s.iter);
          if (o.maps && s.iter.ty && s.iter.ty.k === 'map') write();   // the map knows it's being walked
          if (s.byRef && s.rec) lists.set(s.rec, s.iter);
          twice(() => body(s.body)); return;
      }
      write(); failPoint();
    }
    const go = (n) => { if (Array.isArray(n)) n.forEach(go); else if (n.kind === 'Block') body(n); else if (['Let', 'ExprStmt', 'Assign', 'Return', 'Fail', 'While', 'For', 'Break', 'Continue', 'Assert'].includes(n.kind)) st(n); else ex(n); };
    go(node); return r;
  }
  // What calling a function does, seen from outside: gives calls(e) for `risks`. about(fn): what `risks` wants to know about that function's code.
  // Nobody outside sees what a function writes to lists that it made itself.
  function callDeeds(about) {
    const done = new Map(), ALL = { writes: true, maps: true, fails: true, dirty: true, into: [] };
    const of = (fn) => {
      if (done.has(fn)) return done.get(fn);
      const all = reached(fn, (f) => done.has(f)), now = new Map(all.map((f) => [f, { writes: false, maps: false, fails: false, dirty: false, into: new Set() }]));
      const calls = (e) => { const g = ownFn(e); return (g && (done.get(g) || now.get(g))) || ALL; };
      for (let more = true; more;) {
        more = false;
        for (const f of all) {
          const { own, from } = learn(f), r = risks(f.body, { ...about(f), calls, lost: (x) => own.has(x), into: (x) => from.get(x), given: (x) => !!x.inout }), was = now.get(f);
          const is = { writes: r.writes, maps: r.changes, fails: r.fails, dirty: r.mem || r.maps || r.given || r.spoilt, into: r.into };
          if (is.into.size !== was.into.size || ['writes', 'maps', 'fails', 'dirty'].some((k) => is[k] !== was[k])) { more = true; now.set(f, is); }
        }
      }
      for (const f of all) done.set(f, now.get(f)); return done.get(fn);
    };
    return (e) => { const g = ownFn(e); return g ? of(g) : ALL; };
  }

  // The same code without the `try`s that can't fail: what's in them stands there on its own. `fails(body)`: can it?
  // Expressions stay the very same objects.
  function withoutTries(s, fails) {
    let changed = false;
    const block = (b) => ({ ...b, stmts: b.stmts.flatMap((x) => {
      if (x.kind === 'ExprStmt' && x.expr.kind === 'Try' && !fails(x.expr.body)) { changed = true; return block(x.expr.body).stmts; }
      return [stmt(x)];
    }) });
    const cond = (e) => { const c = { ...e, then: block(e.then) }; if (e.else) c.else = e.else.kind === 'If' ? cond(e.else) : block(e.else); return c; };
    const stmt = (x) => {
      const was = changed; changed = false; let y = x;
      if (x.kind === 'For' || x.kind === 'While') y = { ...x, body: block(x.body) };
      else if (x.kind === 'ExprStmt' && x.expr.kind === 'If') y = { ...x, expr: cond(x.expr) };
      else if (x.kind === 'ExprStmt' && x.expr.kind === 'Block') y = { ...x, expr: block(x.expr) };
      else if (x.kind === 'ExprStmt' && x.expr.kind === 'Try') y = { ...x, expr: { ...x.expr, body: block(x.expr.body) } };
      if (!changed) y = x; changed = changed || was; return y;
    };
    return stmt(s);
  }
  // ---- functions that something around them can take back ----
  // Those that are called while a `try`, an `or` or an `if` with a condition that can fail is open, or by one of these; those that can fail themselves (somebody catches that); and those that
  // are kept in a variable, because nobody knows who calls them. What all the others write, only a `try` of their own ever puts back.
  const opens = (n, k) => (n.kind === 'Try' && k === 'body') || (n.kind === 'Or' && k === 'l') || (n.kind === 'If' && k === 'cond' && (!!n.bind || !!n.condFails)), answers = new WeakMap();
  function takenBack(prog) {
    if (answers.has(prog)) return answers.get(prog); const all = new Set(), todo = [], files = new Set(), add = (r) => { const f = r && r.kind === 'fn' && r.fn; if (f && !all.has(f)) { all.add(f); todo.push(f); } };
    const look = (n, inside) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) look(x, inside); return; }
      if (n.kind === 'Import') { if (!files.has(n.module)) { files.add(n.module); look(n.module.body, false); } return; }
      if (n.kind === 'Fn') { if ((n.effects || []).includes('fails')) add(n.rec); look(n.body, false); return; }
      if (n.kind === 'Call') { if (!ownFn(n)) look(n.callee, inside); else if (inside) add(recOf(n.callee)); look(n.args, inside); return; }
      if (n.kind === 'Ident' || (n.kind === 'Field' && n.modRec)) { add(n.kind === 'Ident' ? n.rec : n.modRec); return; }
      for (const k in n) if (!SKIP.has(k)) look(n[k], inside || ODD.has(n.kind) || opens(n, k));
    };
    look(prog.body, false); while (todo.length) look(todo.pop().body, true); answers.set(prog, all); return all;
  }

  Object.assign(V, { ownLists, lostLists, risks, callDeeds, withoutTries, takenBack });
})(globalThis.Sprout = globalThis.Sprout || {});
