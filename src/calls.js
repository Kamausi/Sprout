// Functions that call themselves. Shared by the native and WebAssembly backends: both put copies of a short one inside itself, in
// place of its calls, so that far fewer calls do the same work.
(function (V) {
  'use strict';
  const NOT_CODE = new Set(['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'resultRec', 'stuck']);
  const each = (n, visit) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) each(x, visit); return; }
    if (n.kind) visit(n);
    for (const k in n) if (!NOT_CODE.has(k) && n[k] && typeof n[k] === 'object') each(n[k], visit);
  };
  const callee = (n) => (n.callee.kind === 'Field' ? n.callee.modRec : n.callee.rec);

  // How far each call moves a number: fib(n - 1) + fib(n - 2) by 1 and by 2. Null unless they all move the same one the same way.
  // It only says which calls end soonest: a copy is right wherever it's put.
  function steps(f, calls) {
    for (let p = 0; p < f.params.length; p++) {
      const by = new Map(); let way = '';
      if (calls.every((c) => {
        const a = c.args[p], d = a.kind === 'Bin' && (a.op === '-' || a.op === '+') && a.l.kind === 'Ident' && a.l.rec === f.params[p].rec && a.r.kind === 'Num' && !a.r.isFloat && a.r.value;
        return Number.isInteger(d) && d > 0 && (way = way || a.op) === a.op && by.set(c, d);
      })) return by;
    }
    return null;
  }

  // The function up to where it has to call itself: tests that change nothing, what it does if they settle it, and otherwise the
  // same call. In place of a call, this leaves out the ones that would return at once: half of fib's, three in four of tak's.
  const VALUES = new Set(['int', 'float', 'bool']), PLAIN = new Set(['Block', 'ExprStmt', 'Return', 'Fail', 'If', 'Ident', 'Num', 'Bool', 'Str', 'Bin', 'Unary', 'Field', 'StructLit', 'EnumLit']);
  const quiet = (n) => n.kind === 'Num' || n.kind === 'Bool' || (n.kind === 'Ident' && !!n.rec && n.rec.kind !== 'fn') || (n.kind === 'Unary' && quiet(n.e)) || (n.kind === 'Field' && !n.modRec && quiet(n.obj))
    || (n.kind === 'Bin' && !n.fails && !!n.ty && VALUES.has(n.ty.k) && quiet(n.l) && quiet(n.r)) || (n.kind === 'Call' && !!n.callee.builtin && n.callee.name === 'len' && quiet(n.args[0]));
  const plain = (b) => { let ok = true; each(b, (x) => { if (!PLAIN.has(x.kind) || x.bind || x.condFails) ok = false; }); return ok; };
  const leaves = (b) => {   // never gets past the end of the block
    const s = b.stmts[b.stmts.length - 1], e = s && s.kind === 'ExprStmt' && s.expr.kind === 'If' && s.expr;
    return !!s && (s.kind === 'Return' || s.kind === 'Fail' || (!!e && !!e.else && leaves(e.then) && leaves(e.else)));
  };
  function first(f, calls) {
    if ([...(f.requires || []), ...(f.ensures || [])].some((c) => !c.proven) || f.params.some((p) => p.inout || p.byRef)) return null;
    const at = { line: f.line, col: f.col }, again = { ...calls[0], args: f.params.map((p) => ({ kind: 'Ident', ...at, name: p.name, rec: p.rec, ty: p.type })) };
    const call = f.sig.ret.k === 'void' ? [{ kind: 'ExprStmt', ...at, expr: again }, { kind: 'Return', ...at, value: null }] : [{ kind: 'Return', ...at, value: again }];
    const upTo = (b, stmts) => ({ ...b, stmts: [...stmts, ...call], ty: { k: 'void' } });
    const settle = (b) => {   // the block, with the call from the first thing on that isn't such a test. Null if that's all that would be left
      if (plain(b)) return b;
      const tests = [];
      for (const s of b.stmts) {
        const e = s.kind === 'ExprStmt' && s.expr.kind === 'If' ? s.expr : null;
        if (!e || e.bind || e.condFails || !quiet(e.cond)) break;
        if (s === b.stmts[b.stmts.length - 1]) {   // (without an `else`, the function is over)
          const yes = settle(e.then), no = e.else && settle(e.else);
          if (!yes && e.else && !no) break;
          return { ...b, stmts: [...tests, { ...s, expr: { ...e, then: yes || upTo(e.then, []), else: e.else && (no || upTo(e.else, [])) } }] };
        }
        if (e.else || !leaves(e.then) || !plain(e.then)) break;
        tests.push(s);
      }
      return tests.length ? upTo(b, tests) : null;
    };
    const body = settle(f.body); let size = 0; each(body, () => { size++; });
    return size <= 60 ? body : null;
  }

  const done = new WeakMap();
  // Null for a function that doesn't call itself. Otherwise `calls`, where it does; `steps` and `first`, as above; and `others`, the
  // functions it calls besides
  V.selfCalls = (f) => {
    if (!done.has(f)) {
      const calls = [], others = [];
      each(f.body, (n) => { if (n.kind !== 'Call' || n.callee.builtin) return; const r = callee(n); if (r === f.rec) calls.push(n); else if (r && r.fn) others.push(r.fn); });
      done.set(f, calls.length ? { calls, steps: steps(f, calls), first: first(f, calls), others } : null);
    }
    return done.get(f);
  };
  // With room for `most` copies: how far they can go down together. Copy k has copies in place of the calls that go down by k or less
  V.countDown = (by, most) => {
    const copies = [];
    for (let k = 0; k <= 8; k++) { copies[k] = by.reduce((n, d) => n + (k >= d ? copies[k - d] : 0), 1); if (copies[k] > most) return k - 1; }
    return 8;
  };
})(globalThis.Sprout);
