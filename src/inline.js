// Small functions that a loop calls, and small structs that it works with: shared by the native and WebAssembly backends.
//
//   for i in 0..n { let d = sub(point(xs, i), eye); far = max(far, dot(d, d)) }
//
// Everything that makes a loop fast (several rounds at a time, one look before it starts whether all places are there) has to see what a round
// does, and here that's in three functions, with structs going in between. So while the backends are at work, small functions stand in the place
// of their calls, and a struct with only numbers in it is as many variables as it has fields:
//
//   for i in 0..n { let x = (xs[3 * i] or 0.0) - eye.x; let y = ...; let z = ...; far = max(far, x * x + y * y + z * z) }
//
// It has to come to the same in every way. What's handed over is worked out first, from left to right; a parameter keeps the value that it was
// given, whatever happens to where that came from; what a function requires is checked before it does anything, and named as the function's own;
// and of two things that could stop the program, the first one does. JavaScript, the prover and the editor see the program as written.
(function (V) {
  'use strict';
  const SHARED = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']), SMALL = 100, MOST = 900, DEEP = 6, LEAVES = 12;
  const ELSEWHERE = new Set(['Lambda', 'Fn', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Unsafe', 'Comptime', 'ComptimeBlock']);      // code that may run at another moment than where it stands
  // A function with one of these in it keeps its calls
  const KEEPS = new Set([...ELSEWHERE, 'For', 'While', 'Break', 'Continue', 'Arena', 'Old', 'Quant', 'Import', 'Struct', 'Enum', 'Extern', 'Externs']);
  const NUMBERS = new Set(['int', 'float', 'bool']), LEAVE = new Set(['Assert', 'For', 'While', 'Return', 'Break', 'Continue', 'Arena']);
  const CALM = new Set(['sqrt', 'abs', 'min', 'max', 'sin', 'cos', 'tan', 'exp', 'log', 'atan2', 'pow', 'float', 'len', 'wrap_add', 'wrap_sub', 'wrap_mul', 'read_f32', 'read_f64', 'read_i32']);      // built-in functions that can't stop the program
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!SHARED.has(k)) walk(n[k], f); };
  const some = (n, f) => { let hit = false; walk(n, (x) => { if (hit) return false; if (f(x)) hit = true; return !hit; }); return hit; };
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), kindOf = (e) => (e && e.ty ? e.ty.k : null), numeric = (e) => NUMBERS.has(kindOf(e));
  const fnOf = (c) => { const r = c.kind === 'Ident' ? c.rec : c.kind === 'Field' ? c.modRec : null; return r && r.kind === 'fn' && r.fn && r.fn.kind === 'Fn' && r.fn.body ? r.fn : null; };
  const rootOf = (e) => { while (e.kind === 'Field' && !e.modRec) e = e.obj; return e; }, recOf = (e) => { const r = rootOf(e); return r.kind === 'Ident' ? r.rec : null; };      // `w.size.width`: w
  const say = (at, expr) => ({ line: at.line, col: at.col, kind: 'ExprStmt', expr }), blockOf = (at, stmts, ty) => ({ line: at.line, col: at.col, kind: 'Block', stmts, ty });
  const identOf = (at, r) => ({ line: at.line, col: at.col, kind: 'Ident', name: r.name, rec: r, ty: r.type }), letOf = (at, r, value) => ({ line: at.line, col: at.col, kind: 'Let', name: r.name, mut: r.mut, type: null, value, rec: r });
  const valueOf = (b) => { if (b.kind !== 'Block') return b; const l = b.stmts[b.stmts.length - 1]; return l && l.kind === 'ExprStmt' && !b.voidTail && b.ty && b.ty.k !== 'void' ? l.expr : null; }, before = (b) => (b.kind === 'Block' ? b.stmts.slice(0, -1) : []);

  // ---- functions that can stand in the place of a call ----
  const returns = (n) => some(n, (x) => x.kind === 'Return'), sideOf = (b) => (!b ? [] : b.kind === 'Block' ? b.stmts : [say(b, b)]);
  const over = (l) => { const s = l[l.length - 1]; return !!s && (s.kind === 'Return' || (s.kind === 'ExprStmt' && s.expr.kind === 'If' && !!s.expr.else && over(sideOf(s.expr.then)) && over(sideOf(s.expr.else)))); };
  // Statements with no `return` in them that do the same, and whose last one is the value: `if c { return a }; b` is `if c { a } else { b }`. Null if that can't be done
  function ending(list, ty) {
    const i = list.findIndex(returns); if (i < 0) return list; const s = list[i], after = list.slice(i + 1);
    if (s.kind === 'Return') return some(s.value, (x) => x.kind === 'Return') ? null : [...list.slice(0, i), ...(s.value ? [say(s, s.value)] : [])];
    if (s.kind !== 'ExprStmt' || s.expr.kind !== 'If' || returns(s.expr.cond)) return null;
    const e = s.expr, sides = [sideOf(e.then), sideOf(e.else)]; if (after.length && !sides.some(over)) return null;
    const [a, b] = sides.map((l) => ending(over(l) ? l : [...l, ...after], ty)); if (!a || !b) return null;
    return [...list.slice(0, i), say(s, { ...e, then: blockOf(e.then, a, ty), else: blockOf(e.else || e, b, ty), fails: false, ty })];
  }
  // Does it call itself, or something that calls it? (Those have ways of their own to be quick, see calls.js)
  function again(g) {
    const seen = new Set(), todo = [g]; while (todo.length) if (some(todo.pop().body, (n) => { const h = n.kind === 'Call' && !n.callee.builtin && fnOf(n.callee); if (h && !seen.has(h)) { seen.add(h); todo.push(h); } return h === g; })) return true;
    return false;
  }
  const known = new WeakMap();
  function small(g) {      // { stmts, size }, or null
    if (known.has(g)) return known.get(g); known.set(g, null); const ret = g.sig && g.sig.ret, fx = g.effects || []; if (again(g)) return null;
    if (!ret || ret.k === 'any' || fx.includes('suspends') || fx.includes('fails') || (g.ensures || []).some((c) => !c.proven) || g.params.some((p) => p.byRef || !p.rec || !p.type || ['any', 'fn'].includes(p.type.k))) return null;
    let size = 0, no = false; walk([g.body, g.requires], (n) => { if (++size > SMALL || KEEPS.has(n.kind) || (n.kind === 'Call' && (n.checks || !(n.callee.builtin || fnOf(n.callee))))) no = true; return !no; }); if (no) return null;
    const l = ending(g.body.stmts, ret), last = l && l[l.length - 1]; if (!l || (ret.k !== 'void' && !(last && last.kind === 'ExprStmt' && kindOf(last.expr) === ret.k))) return null;
    const r = { stmts: l, size }; known.set(g, r); return r;
  }

  // ---- what code can do ----
  // Does it change anything that other code could see? (Variables of its own don't count)
  function changes(n) {
    const own = new Set(); walk(n, (x) => { if (x.kind === 'Let') own.add(x.rec); });
    return some(n, (x) => (x.kind === 'Assign' ? !own.has(recOf(x.target)) : x.kind === 'Ref' || x.kind === 'Arena' || ELSEWHERE.has(x.kind) || (x.kind === 'Call' && !((x.callee.builtin ? V.BUILTINS[x.callee.name][2] : (x.callee.ty && x.callee.ty.effects) || []).includes('pure')))));
  }
  // Could it stop the program, or leave? (A sum of whole numbers that gets too large stops it, and says in which line)
  const stops = (n) => some(n, (x) => LEAVE.has(x.kind) || ((x.kind === 'Bin' || (x.kind === 'Unary' && x.e.kind !== 'Num')) && kindOf(x) === 'int') || (x.kind === 'Assign' && x.op !== '=' && kindOf(x.target) !== 'float') || (x.kind === 'Call' && !(x.callee.builtin && CALM.has(x.callee.name) && x.args.every((a) => a.ty && a.ty.k !== 'any' && a.ty.k !== 'str'))));
  function fails(n) {      // could all of it fail? (What an `or` or a `try` catches doesn't count)
    if (!n || typeof n !== 'object') return false; if (Array.isArray(n)) return n.some(fails); if (ELSEWHERE.has(n.kind)) return false;
    switch (n.kind) { case 'Fail': case 'Index': return true; case 'Or': return fails(n.r); case 'Try': return fails(n.else); case 'If': return (!n.condFails && !n.bind && fails(n.cond)) || fails(n.then) || fails(n.else); case 'Call': if (n.fails) return true; }
    for (const k in n) if (!SHARED.has(k) && n[k] && typeof n[k] === 'object' && fails(n[k])) return true; return false;
  }
  // A number that's written in the program, a variable, or a field of a struct in a variable: is it the same after that code as before?
  function steady(e, code, structs) {
    if (e.kind === 'Num' || e.kind === 'Bool' || e.kind === 'Str' || (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num')) return true;
    const r = rootOf(e); if (r.kind !== 'Ident') return false; if (r.constPI || r.constInt) return e === r; if (!r.rec || r.rec.kind || !r.rec.type) return false; if (!r.rec.mut) return true;
    const w = V.structsWritten(code); if (!w || w.vars.has(r.rec)) return false; if (e !== r) { const p = V.placeOf(e); if (!p || !V.staysSame(p, code, structs)) return false; }
    return kindOf(e) !== 'struct' || !V.mayChange(code, e.ty, structs);
  }
  // Would anybody notice if x were worked out after that code, and not before it?
  function movable(x, code, structs) {
    if (steady(x, code, structs)) return true; if (changes(code) || changes(x)) return false;
    return !(stops(code) && (stops(x) || fails(x))) && !(fails(code) && stops(x));
  }
  // Is the variable r the first thing that e comes to, before anything that could stop the program or fail, whatever happens? (true: yes; false: it isn't in there; null: something else comes first)
  // given: what will stand in the place of other variables
  function first(e, r, given) {
    const each = (l) => { for (const x of l) { const y = first(x, r, given); if (y !== false) return y; } return false; }, then = (y, ok) => (y === false && !ok ? null : y);
    switch (e.kind) {
      case 'Num': case 'Bool': case 'Str': return false; case 'Ident': return e.rec === r ? true : given.has(e.rec) && stops(given.get(e.rec)) ? null : false; case 'Field': return e.modRec ? null : first(e.obj, r, given);
      case 'Unary': return then(first(e.e, r, given), kindOf(e) !== 'int'); case 'Bin': return e.op === '&&' || e.op === '||' ? then(first(e.l, r, given), false) : then(each([e.l, e.r]), kindOf(e) !== 'int');
      case 'Index': return then(each([e.obj, e.idx]), false); case 'Or': return then(first(e.l, r, given), false); case 'If': return e.bind ? null : then(first(e.cond, r, given), false);
      case 'Call': return e.callee.builtin && !changes(e) ? then(each(e.args), !e.fails && !stops({ ...e, args: [] })) : null; case 'StructLit': return each(e.fields.map((f) => f.value));
    }
    return null;
  }

  // ---- one loop ----
  // id: the function it's in; captured: the variables that code uses that runs at another moment; made: how many variables this added to the
  // program so far. Null if there's nothing to do
  function redo(loop, id, structs, captured, made) {
    let room = MOST; walk(loop, () => (room -= 1) >= 0); if (room < 0) return null;
    const calls = [], names = [], leafs = new Map(), done = new WeakSet(), fresh = (name, type, mut) => ({ name: `${V.plainName(name)}$${++made.n}`, type, mut, global: false, fnId: id === null ? 0 : id });
    const still = (e, code) => steady(e, code, structs), moves = (e, code) => movable(e, code, structs);

    // A copy of a function's code, with variables of its own; given: parameter -> what stands in its place
    function copy(n, own, given) {
      if (Array.isArray(n)) return n.map((x) => (x && typeof x === 'object' ? copy(x, own, given) : x)); if (n.kind === 'Ident' && given.has(n.rec)) return copy(given.get(n.rec), new Map(), new Map());
      const o = { ...n }; if ((n.kind === 'Let' || n.bind) && n.rec) own.set(n.rec, fresh(n.rec.name, n.rec.type, !!n.rec.mut));
      if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) if (r) own.set(r, fresh(r.name, r.type, false));
      if (n.rec && own.has(n.rec)) { o.rec = own.get(n.rec); if (n.kind === 'Ident' || n.kind === 'Let') o.name = o.rec.name; if (n.bind) o.bind = o.rec.name; }
      for (const k in n) { const v = n[k]; if (k === 'recs') o.recs = v.map((r) => own.get(r) || r); else if (!SHARED.has(k) && v && typeof v === 'object') { const p = Object.getPrototypeOf(v); if (Array.isArray(v) || p === Object.prototype || p === null) o[k] = copy(v, own, given); } }
      return o;
    }
    // `&w` or `&w.size`, handed to g as p: can that place stand wherever g names its parameter? (`p = other` writes into the struct that's there. With
    // a variable from outside this function in its place, it would put another one there, and somebody else may be holding on to the first)
    function leads(e, others, g, p) {
      const r = rootOf(e); if (r.kind !== 'Ident' || !r.rec || r.rec.kind || !r.rec.mut || some(others, (x) => x.kind === 'Ident' && x.rec === r.rec)) return false;
      if (id !== null && r.rec.fnId !== id && some(g.body, (x) => x.kind === 'Assign' && x.target.kind === 'Ident' && x.target.rec === p.rec)) return false;
      return [others, g.body].every((code) => { const w = V.structsWritten(code); if (!w || w.vars.has(r.rec)) return false; const p = e === r ? null : V.placeOf(e); return e === r || (!!p && V.staysSame(p, code, structs)); });
    }
    // g(args), as a block: what's handed over, what g requires, and what it does. Null if the call has to stay
    function stand(e, g, args, stack) {
      const s = small(g); if (!s || s.size > room || stack.length >= DEEP || e.checks || args.length !== g.params.length) return null;
      const own = new Map(), given = new Map(), lets = [];
      for (let i = 0; i < args.length; i++) {
        const p = g.params[i], a = args[i];
        if (p.inout) { if (a.kind !== 'Ref' || !leads(a.e, args.filter((x) => x !== a), g, p)) return null; given.set(p.rec, a.e); continue; }
        if (a.kind === 'Ref' || !a.ty || a.ty.k !== p.type.k) return null; if (still(a, args.slice(i + 1)) && still(a, g.body)) { given.set(p.rec, a); continue; }
        if (p.type.k === 'struct' && !leaves(p.type)) return null;      // (that would copy all of it)
        const r = fresh(p.name, p.type, false); own.set(p.rec, r); lets.push(letOf(e, r, a));
      }
      room -= s.size; calls.push(g); const todo = (g.requires || []).filter((c) => !c.proven), only = s.stmts.length === 1 && s.stmts[0].kind === 'ExprStmt' && !todo.length ? s.stmts[0].expr : null;
      while (only && lets.length) {      // what's used only once needs no variable, if it can be worked out there: `xs[3 * i]`
        const v = lets[lets.length - 1].value, p = g.params.find((x) => own.get(x.rec) === lets[lets.length - 1].rec); let n = 0; walk(only, (x) => { if (x.kind === 'Ident' && x.rec === p.rec) n++; });
        if (n !== 1 || !numeric(v) || fails(v) || some(v, (x) => x.kind === 'Block') || !(stops(v) ? first(only, p.rec, given) === true : !changes(only))) break; lets.pop(); own.delete(p.rec); given.set(p.rec, v);
      }
      const asked = todo.map((c) => ({ line: c.line, col: c.col, kind: 'Assert', of: g.name, clause: { ...c, expr: copy(c.expr, own, given) } }));
      return { ...blockOf(e, [...lets, ...asked, ...copy(s.stmts, own, given)], g.sig.ret), placed: true };
    }

    // ---- code, with functions in the place of calls ----
    // Everything gives back what it got if nothing in it changed.
    function ex(e, stack) {
      if (!e || typeof e !== 'object' || done.has(e) || ELSEWHERE.has(e.kind) || e.kind === 'Ident' || e.kind === 'Num' || e.kind === 'Ref') return e;
      if (e.kind === 'Block') { const l = list(e.stmts, stack, !!valueOf(e)); return same(l, e.stmts) ? e : { ...e, stmts: l }; }
      if (e.kind === 'Call') {
        const args = e.args.map((a) => { const x = ex(a, stack); done.add(x); return x; }), g = e.callee.builtin ? null : fnOf(e.callee), b = g && stand(e, g, args, stack); if (!b) return same(args, e.args) ? e : { ...e, args };
        const value = b.ty.k !== 'void', l = list(b.stmts, [...stack, g], value); return value && l.length === 1 ? l[0].expr : { ...b, stmts: l };
      }
      return inside(e, stack);
    }
    function inside(e, stack) {
      let o = null; for (const k in e) {
        const v = e[k]; if (SHARED.has(k) || k === 'callee' || k === 'pat' || !v || typeof v !== 'object') continue; let to;
        if (Array.isArray(v)) { const l = v.map((x) => part(x, stack)); to = same(l, v) ? v : l; } else to = part(v, stack); if (to !== v) { if (!o) o = { ...e }; o[k] = to; }
      }
      return o || e;
    }
    const part = (x, stack) => (!x || typeof x !== 'object' ? x : x.kind ? ex(x, stack) : Object.getPrototypeOf(x) === Object.prototype ? inside(x, stack) : x);
    // Statements. What a block in one of them does first can stand before it: no two variables here are the same one. value: the last one is what they come to
    function list(stmts, stack, value) {
      const out = [], put = (s, k) => { const e = ex(s[k], stack), [pre, x] = lift(e); out.push(...pre, x === s[k] ? s : { ...s, [k]: x }); };
      stmts.forEach((s, i) => {
        switch (s.kind) {
          case 'Let': put(s, 'value'); return; case 'Return': if (s.value) put(s, 'value'); else out.push(s); return;
          case 'ExprStmt': { if (value && i === stmts.length - 1) { put(s, 'expr'); return; } const e = ex(s.expr, stack), [pre, x] = e.placed ? [e.stmts] : lift(e); out.push(...pre); if (x) out.push(x === s.expr ? s : { ...s, expr: x }); return; }
          case 'Assign': {
            let t = ex(s.target, stack), v = ex(s.value, stack); const [, spot] = lift(t, out), [pre, x] = lift(v), held = pre.length ? aim(spot, s.op, pre) : null; t = spot;
            if (held) { out.push(...held[0], ...pre); t = held[1]; v = x; } out.push(t === s.target && v === s.value ? s : { ...s, target: t, value: v }); return;
          }
          case 'While': { V.stuckVars(s, structs); const cond = asked(s.cond, stack), body = ex(s.body, stack); out.push(cond === s.cond && body === s.body ? s : { ...s, cond, body }); return; }
          case 'For': {
            const body = ex(s.body, stack), it = ex(s.iter, stack), [pre, iter] = it.kind === 'Range' ? (([p, [lo, hi]]) => [p, lo === s.iter.lo && hi === s.iter.hi ? s.iter : { ...it, lo, hi }])(liftAll([it.lo, it.hi])) : lift(it);
            out.push(...pre, body === s.body && iter === s.iter ? s : { ...s, iter, body }); return;
          }
          case 'Assert': { const expr = asked(s.clause.expr, stack); out.push(expr === s.clause.expr ? s : { ...s, clause: { ...s.clause, expr } }); return; }
        }
        out.push(s);
      });
      return out;
    }
    // A condition that's asked again and again, or one of a contract: only what needs no variable of its own. (Natively a contract that looks into a list itself can't be checked)
    const asked = (e, stack) => {
      const had = [room, calls.length], c = ex(e, stack); if (!some(c, (x) => x.kind === 'Block' && x.stmts.length > 1) && (!some(c, (x) => x.kind === 'Index') || some(e, (x) => x.kind === 'Index'))) return c;
      [room, calls.length] = had; return e;
    };
    // The place t gets a value (or something is added to it), and what that value does first is to stand before the statement. The place is worked out before that:
    // [what has to be worked out by then, the place as it's written after that], or null if it can't be done
    function aim(t, op, pre) {
      const held = [], spots = []; for (let x = t; x.kind === 'Index' || (x.kind === 'Field' && !x.modRec); x = x.obj) if (x.kind === 'Index') spots.unshift(x);
      if (!spots.length) return op === '=' || still(t, pre) ? [held, t] : null;
      const root = spots[0].obj; if (!still(root, pre) || ((op !== '=' || spots.length > 1) && (changes(pre) || stops(pre)))) return null;
      if (spots.every((x) => moves(x.idx, pre))) return [held, t]; if (spots.length > 1 || !numeric(spots[0].idx)) return null;      // (`grid[y][x] = v`: if there's no grid[y], nobody works out x)
      const go = (x) => (x.kind === 'Index' ? { ...x, idx: named(x.idx, held) } : { ...x, obj: go(x.obj) }); return [held, go(t)];
    }
    const named = (e, pre) => { const r = fresh('t', e.ty, false); pre.push(letOf(e, r, e)); return identOf(e, r); };      // a number, from now on under a name of its own
    // [what can stand before the statement that e is in, what's left of e]. to: where it goes instead
    function lift(e, to) {
      const l = lifts(e); if (to) { to.push(...l[0]); return [[], l[1]]; } return l;
    }
    function lifts(e) {
      const one = (k) => { const [pre, x] = lifts(e[k]); return pre.length ? [pre, { ...e, [k]: x }] : [[], e]; }, two = (a, b) => { const [pre, [x, y]] = liftAll([e[a], e[b]]); return pre.length ? [pre, { ...e, [a]: x, [b]: y }] : [[], e]; }, many = (k) => { const [pre, l] = liftAll(e[k]); return pre.length ? [pre, { ...e, [k]: l }] : [[], e]; };
      switch (e.kind) {
        case 'Block': { const v = e.placed ? valueOf(e) : null; if (!v) return [[], e]; const [pre, x] = lifts(v); return [[...before(e), ...pre], x]; }
        case 'Unary': return one('e'); case 'Bin': return e.op === '&&' || e.op === '||' ? one('l') : two('l', 'r'); case 'Index': return two('obj', 'idx'); case 'Field': return e.modRec ? [[], e] : one('obj'); case 'Array': return many('items');
        case 'If': return e.bind || e.condFails ? [[], e] : one('cond'); case 'Match': return one('subj'); case 'Or': { const l = one('l'); return fails(l[0]) || changes(l[0]) ? [[], e] : l; }
        case 'Call': return e.callee.builtin || fnOf(e.callee) ? many('args') : [[], e];
        case 'StructLit': { const [pre, l] = liftAll(e.fields.map((f) => f.value)); return pre.length ? [pre, { ...e, fields: e.fields.map((f, i) => ({ ...f, value: l[i] })) }] : [[], e]; }
      }
      return [[], e];
    }
    // Several that are worked out one after the other. Whatever comes before a later one, and could notice that what that does first is done already, gets a
    // name; and then so does everything before that one, unless it's the same after all of them
    function liftAll(es) {
      const pre = [], out = []; for (const e of es) {
        const [p, x] = lifts(e); if (!p.length) { out.push(e); continue; }
        if (!out.every((y) => moves(y, p))) {
          const later = (i) => [...p, ...out.slice(i + 1)]; if (!out.every((y, i) => numeric(y) || moves(y, later(i)))) { out.push(e); continue; }
          const names = out.map((y, i) => (numeric(y) && !still(y, later(i)) ? named(y, pre) : y)); out.splice(0, out.length, ...names);
        }
        pre.push(...p); out.push(x);
      }
      return [pre, out];
    }

    // ---- structs with only numbers in them, as a variable for each ----
    function leaves(type, deep = 0) {      // [[path, type]], or null
      if (!type || type.k !== 'struct') return null; if (!deep && leafs.has(type.name)) return leafs.get(type.name); const l = deep < 4 ? leavesOf(type, deep) : null; if (!deep) leafs.set(type.name, l); return l;
    }
    function leavesOf(type, deep) {
      const d = structs.get(type.name), out = []; if (!d) return null;
      for (const f of d.fields) { if (NUMBERS.has(f.type.k)) out.push([f.name, f.type]); else { const l = leaves(f.type, deep + 1); if (!l) return null; for (const [p, t] of l) out.push([`${f.name}.${p}`, t]); } }
      return out.length && out.length <= LEAVES ? out : null;
    }
    function apart(loop) {      // [what goes before the loop, the loop, what comes after it]
      // Which ones: those made in the loop, and those made before it that get another value in it, unless somebody needs all of one in one place
      const inner = new Set(), outer = new Set(), whole = new Set(captured), at = loop;
      const can = (e) => {      // is what e comes to known field by field?
        const v = e && leaves(e.ty) ? valueOf(e) : null; if (!v) return false; if (v !== e) return can(v); if (e.kind === 'StructLit') return e.fields.every((f) => kindOf(f.value) !== 'struct' || can(f.value));
        return e.kind === 'If' ? !!e.else && can(e.then) && can(e.else) : (e.kind === 'Ident' || e.kind === 'Field') && !!recOf(e) && !recOf(e).kind;
      };
      walk(loop, (n) => {
        if (ELSEWHERE.has(n.kind)) return false; if (n.kind === 'Ref') whole.add(recOf(n.e)); if (n.kind === 'For' && n.byRef) whole.add(recOf(n.iter));
        if (n.kind === 'Let' && leaves(n.rec.type)) { inner.add(n.rec); if (!can(n.value)) whole.add(n.rec); }
        if (n.kind === 'Assign') { const r = recOf(n.target); if (r && leaves(r.type)) { if (r.inout || r.byRef || (id !== null && r.fnId !== id)) whole.add(r); outer.add(r); if (kindOf(n.target) === 'struct' && !can(n.value)) whole.add(r); } }
      });
      const parts = new Map(), make = (r) => { parts.set(r, new Map(leaves(r.type).map(([p, t]) => [p, fresh(`${V.plainName(r.name)}_${p.replace(/\./g, '_')}`, t, !!r.mut)]))); };
      for (const r of inner) if (!whole.has(r)) make(r); const moved = [...outer].filter((r) => !whole.has(r) && !inner.has(r)); moved.forEach(make); if (!parts.size) return [[], loop, []]; for (const r of parts.keys()) names.push(V.plainName(r.name));
      const to = sp(loop), set = new Set(); walk(to, (n) => { if (n.kind === 'Assign' && n.target.kind === 'Ident') set.add(n.target.rec); });
      for (const m of parts.values()) for (const x of m.values()) if (x.mut && !set.has(x)) x.mut = false; walk(to, (n) => { if (n.kind === 'Let' && n.part) n.mut = n.rec.mut; });
      const each = (f) => moved.flatMap((r) => [...parts.get(r)].map(([p, x]) => f(x, reach(identOf(at, r), p)))); return [each((x, e) => start(at, x, e)).map((s) => ({ ...s, mut: s.rec.mut })), to, each((x, e) => (x.mut ? { line: at.line, col: at.col, kind: 'Assign', target: e, op: '=', value: identOf(at, x) } : null)).filter(Boolean)];

      function reach(e, path) { for (const name of path.split('.')) e = { line: e.line, col: e.col, kind: 'Field', obj: e, name, fails: false, ty: structs.get(e.ty.name).fields.find((f) => f.name === name).type }; return e; }
      function again(e) { return copy(e, new Map(), new Map()); }
      function rebuilt(at, m, path, ty) { const l = structs.get(ty.name).fields; return { line: at.line, col: at.col, kind: 'StructLit', name: ty.name, fields: l.map((f) => ({ name: f.name, value: m.has(path + f.name) ? identOf(at, m.get(path + f.name)) : rebuilt(at, m, `${path}${f.name}.`, f.type) })), order: l.map((f) => f.name), fails: false, ty }; }
      function pathOf(e) { const l = []; while (e.kind === 'Field' && !e.modRec) { l.unshift(e.name); e = e.obj; } return e.kind === 'Ident' && parts.has(e.rec) ? { rec: e.rec, m: parts.get(e.rec), path: l.join('.') } : null; }
      function sp(e) {      // the same code, with those variables
        if (!e || typeof e !== 'object') return e; if (Array.isArray(e)) { const l = e.map(sp); return same(l, e) ? e : l; } if (e.kind === 'Block') { const l = e.stmts.flatMap(st); return same(l, e.stmts) ? e : { ...e, stmts: l }; }
        if (e.kind === 'Field' || e.kind === 'Ident') { const p = pathOf(e); if (p) return p.m.has(p.path) ? identOf(e, p.m.get(p.path)) : rebuilt(e, p.m, p.path && `${p.path}.`, e.ty); }
        let o = null; for (const k in e) { const v = e[k]; if (SHARED.has(k) || k === 'callee' || !v || typeof v !== 'object') continue; const p = Object.getPrototypeOf(v); if (!Array.isArray(v) && p !== Object.prototype && p !== null) continue; const x = sp(v); if (x !== v) { if (!o) o = { ...e }; o[k] = x; } }
        return o || e;
      }
      function chooses(e) { const v = valueOf(e); return v !== e ? chooses(v) : e.kind === 'If' || (e.kind === 'StructLit' && e.fields.some((f) => kindOf(f.value) === 'struct' && (before(f.value).length > 0 || chooses(f.value)))); }      // is there an `if` in it that picks a struct (or something to do before one of them is there)?
      // [[path, value]]: what a struct comes to, in the order it's worked out; what has to be done before that goes into `pre`
      function split(e, pre) {
        const v = valueOf(e); if (v !== e) { for (const s of before(e)) pre.push(...st(s)); return split(v, pre); }
        if (e.kind === 'StructLit') return e.fields.flatMap((f) => (kindOf(f.value) === 'struct' ? split(f.value, pre).map(([p, x]) => [`${f.name}.${p}`, x]) : [[f.name, sp(f.value)]]));
        const p = pathOf(e); return leaves(e.ty).map(([n]) => [n, p ? identOf(e, p.m.get(p.path ? `${p.path}.${n}` : n)) : reach(again(e), n)]);
      }
      // What's at `path` in the variables m gets the value e, which doesn't mention any of them
      function give(m, path, e, s) {
        const v = valueOf(e), side = (b) => blockOf(b, give(m, path, b, s), { k: 'void' }); if (v !== e) return [...before(e).flatMap(st), ...give(m, path, v, s)];
        if (e.kind === 'If') return [say(e, { ...e, cond: sp(e.cond), then: side(e.then), else: side(e.else), ty: { k: 'void' } })];
        if (chooses(e)) return e.fields.flatMap((f) => (kindOf(f.value) === 'struct' ? give(m, `${path}${f.name}.`, f.value, s) : [assign(m.get(path + f.name), sp(f.value), s)]));
        const pre = [], l = split(e, pre).map(([n, x]) => assign(m.get(path + n), x, s)); return [...pre, ...l];
      }
      function assign(x, value, s) { return { line: s.line, col: s.col, kind: 'Assign', target: identOf(s, x), op: '=', value }; }
      function start(s, x, value) { return { ...letOf(s, x, value), part: true }; }
      function init(m, e, s) {      // the variables m begin with the value e. fixed: nothing else is ever put in there
        if (chooses(e)) return [...[...m.values()].map((x) => { x.mut = true; return start(s, x, x.type.k === 'bool' ? { line: s.line, col: s.col, kind: 'Bool', value: false, ty: x.type } : { line: s.line, col: s.col, kind: 'Num', value: 0, isFloat: x.type.k === 'float', raw: x.type.k === 'float' ? '0.0' : '0', ty: x.type }); }), ...give(m, '', e, s)];
        const pre = [], l = split(e, pre), fixed = s.kind !== 'Let' || !s.rec.mut, twin = ([n, v]) => fixed && v.kind === 'Ident' && !!v.rec && !v.rec.mut && !v.rec.kind && !v.rec.global;      // (another name for the same number)
        const twins = l.filter(twin), more = l.filter((x) => !twins.includes(x)).map(([n, v]) => start(s, m.get(n), v)); for (const [n, v] of twins) m.set(n, v.rec); return [...pre, ...more];
      }
      function st(s) {
        if (s.kind === 'Let' && parts.has(s.rec)) return init(parts.get(s.rec), s.value, s);
        const p = s.kind === 'Assign' && kindOf(s.target) === 'struct' ? pathOf(s.target) : null; if (!p) return [sp(s)]; const path = p.path && `${p.path}.`;
        if (!some(s.value, (x) => x.kind === 'Ident' && x.rec === p.rec)) return give(p.m, path, s.value, s);
        if (!chooses(s.value)) {      // `p = v3(p.y, p.x, 0.0)`: what a later number still needs the old one of is put there at the end
          const pre = [], l = split(s.value, pre), late = [], now = l.map(([n, v], i) => {
            const x = p.m.get(path + n); if (!some(l.slice(i + 1).map((y) => y[1]), (y) => y.kind === 'Ident' && y.rec === x)) return assign(x, v, s); const r = fresh('t', x.type, false); late.push(assign(x, identOf(s, r), s)); return letOf(s, r, v);
          }); return [...pre, ...now, ...late];
        }
        const m = new Map(leaves(s.value.ty).map(([n, t]) => [n, fresh('t', t, false)])), l = init(m, s.value, s); return [...l, ...[...m].map(([n, x]) => assign(p.m.get(path + n), identOf(s, x), s))];
      }
    }

    const body = ex(loop.body, []); let cond = loop.cond; if (loop.kind === 'While') { V.stuckVars(loop, structs); cond = asked(loop.cond, []); }
    const [pre, now, post] = apart(body === loop.body && cond === loop.cond ? loop : { ...loop, body, ...(cond ? { cond } : {}) }); return now === loop ? null : { list: [...pre, now, ...post], calls, apart: names };
  }

  // Every change to the tree, in order: [what holds it, under which name, what was there, what's there while the backends are at work]
  const plans = new WeakMap();
  function plan(prog) {
    const steps = [], structs = prog.structs || new Map(), seen = new Set(), loops = [], made = { n: 0 };
    (function look(n, id, module, captured) {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { for (const x of n) look(x, id, module, captured); return; }
      if (n.kind === 'Import') { look(n.module, null, true, null); return; } if (n.kind === 'Fn' && module && !(n.rec && n.rec.reachable)) return;
      if (n.fnId !== undefined) id = n.fnId; if (n.kind === 'Fn' || n.kind === 'Program' || n.kind === 'Lambda' || !captured) { captured = new Set(); walk(n.body, (x) => { if (!ELSEWHERE.has(x.kind)) return true; walk(x, (y) => { if (y.rec && !y.rec.kind) captured.add(y.rec); }); return false; }); }
      const at = Array.isArray(n.body) ? 'body' : 'stmts', list = n[at];
      if (Array.isArray(list)) {
        const to = list.flatMap((s) => { const r = s.kind === 'For' || s.kind === 'While' ? redo(s, id, structs, captured, made) : null; if (!r) return [s]; loops.push({ loop: s, to: r.list, calls: r.calls, apart: r.apart }); seen.add(s); return r.list; });
        if (!same(to, list)) steps.push([n, at, list, to]);
      }
      for (const k in n) if (!SHARED.has(k)) look(n[k], id, module, captured);
    })(prog, null, false, null);
    return { steps, loops };
  }
  const planned = (prog) => { if (!plans.has(prog)) plans.set(prog, plan(prog)); return plans.get(prog); };
  // f(), while small functions stand in the loops of `prog` that call them. (The same way every time: what's found out about them is kept.)
  V.withInline = function (prog, f) {
    if (V.noInline) return f(); const { steps } = planned(prog); for (const [o, k, , to] of steps) o[k] = to; V.treeChanged();
    try { return f(); } finally { for (const [o, k, was] of steps.slice().reverse()) o[k] = was; V.treeChanged(); }
  };
  // f(), while only the functions count as reachable that code still calls. (For a program that's native altogether: JavaScript calls them as they're
  // written.) What nobody calls could be handed any number, and `push(xs, k)` in it would mean that anything may be in that list
  V.onlyCalled = function (prog, f) {
    const all = new Set(), called = new Set(), files = new Set();
    const look = (n) => walk(n, (x) => {
      if (x.kind === 'Fn') { all.add(x.rec); return false; } if (x.kind === 'Import') { if (!files.has(x.module)) { files.add(x.module); look(x.module.body); } return false; }
      for (const r of [x.rec, x.modRec]) if (r && r.kind === 'fn' && !called.has(r)) { called.add(r); if (r.fn) for (const k in r.fn) if (!SHARED.has(k)) look(r.fn[k]); }
      return true;
    });
    look(prog.body); if (prog.exportFns) return f();
    const gone = [...all].filter((r) => r && r.reachable && !called.has(r)); for (const r of gone) r.reachable = false;
    try { return f(); } finally { for (const r of gone) r.reachable = true; }
  };
  V.inlined = (prog) => planned(prog).loops;      // (for tests)
})(globalThis.Sprout = globalThis.Sprout || {});
