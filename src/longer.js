// Loops that make a list longer: shared by the native and WebAssembly backends.
//
//   for x in xs { push(out, x * x) }
//
// A push has to look whether there's room, say how long the list is now, and note how long it was, in case a failure has to undo it. With that in
// every round, no two rounds can be done together. But before such a loop starts, it's known how many rounds there will be, and so how many places
// it needs at most. So while the backends are at work, it goes through its rounds a block at a time: it makes room for all that a block can add,
// writes it there as into any list, and only then says how long the list is.
//
//   let b = len(xs)
//   if b >= 16 && !$same(out, xs) {
//     var at = 0
//     while at < b {
//       let end = min(at + BLOCK, b)
//       let t = $room(out, at, end - at, 0, false)       # place number i of t is where what round i adds belongs
//       for i in at..end { let x = xs[i]; t[i] = x * x }
//       $longer(out, t, at, end - at, false)
//       at = end
//     }
//   } else { for x in xs { push(out, x * x) } }
//
// Where a round may add nothing (`if x > 0.0 { push(out, x) }`), a variable counts what's there already: `t[k] = x; k += 1`. Then nobody knows how
// much room the list will need. So if there isn't enough, such a block writes to a place of its own (that's what the `true` is for), and what it
// wrote is copied from there.
//
// Nobody looks at the list meanwhile: the loop doesn't mention it, every other list of its type in there has a name of its own, and `$same` asks
// whether one of those is that very list. And if a round fails, or stops the program, then nobody looks at what it added: a failure takes that back.
// JavaScript, the prover and the editor see the loop as written.
(function (V) {
  'use strict';
  // The rounds in a block, and in one where a round may add nothing. As many lists, and pushes in a round, as there's room for in the places of such a block's own
  const BLOCK = 65536, FEW = 1024, LISTS = 4, PUSHES = 4;
  const LEAST = 16, SIZE = 250, FAR = 2 ** 31 - 2 ** 20;      // a loop with fewer rounds stays as it is, one with more in it too, and one whose numbers don't fit in 32 bits
  const SHARED = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']), CLAUSES = new Set(['invariants', 'decreases']);
  const NOT_HERE = new Set(['For', 'While', 'Break', 'Return', 'Lambda', 'Fn', 'Arena', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Match', 'Quant', 'Old', 'Comptime', 'ComptimeBlock']);      // a loop with one of these in it stays as it is
  const INT = { k: 'int' }, BOOL = { k: 'bool' }, VOID = { k: 'void' }, PLAIN = new Set(['int', 'float', 'bool', 'void', 'bytes', 'fn', 'never']);
  // (No program can name these, so nobody has to hear of them.)
  const OURS = { $room: [null, { k: 'any' }, ['mut']], $longer: [null, VOID, ['mut']], $same: [null, BOOL, ['pure']] };
  for (const n in OURS) Object.defineProperty(V.BUILTINS, n, { value: OURS[n] });
  V.GROWS = new Set(['push', '$longer']);             // the built-in functions that make a list longer
  V.AHEAD = { few: FEW * PUSHES, lists: LISTS };      // numbers in a block's own place, and how many such places there are
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!SHARED.has(k)) walk(n[k], f); };
  const pushOf = (s) => (s.kind === 'ExprStmt' && s.expr.kind === 'Call' && s.expr.callee.builtin && s.expr.callee.name === 'push' ? s.expr : null), partOf = (s) => (s.kind === 'ExprStmt' ? s.expr : { kind: null });
  const named = (e) => e.kind === 'Ident' && !!e.rec && !e.rec.kind && !!e.rec.type && !e.rec.global && !e.rec.inout && !e.rec.byRef && !e.rec.packed;
  const isList = (t) => !!t && t.k === 'arr' && !!t.of && (t.of.k === 'int' || t.of.k === 'float');
  const known = new WeakMap(); let made = 0; V.apart = 0;

  // What stands in the place of the loop s, or null if it has to stay as it is. id: the function it's in
  function longer(s, id) {
    const range = s.iter.kind === 'Range' ? s.iter : null; if (s.byRef || s.edge || !s.rec || (s.invariants || []).some((c) => !c.proven)) return null;
    if (!range && !(named(s.iter) && (isList(s.iter.ty) || (s.iter.ty && s.iter.ty.k === 'bytes')))) return null;
    const fixed = (e) => (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num' ? -e.e.value : e.kind === 'Num' && Number.isInteger(e.value) ? e.value : null), lo = range ? fixed(range.lo) : 0, hi = range ? fixed(range.hi) : null;
    if ((lo !== null && (lo < 0 || lo > FAR)) || (hi !== null && hi > FAR) || (lo !== null && hi !== null && hi - lo < 2 * LEAST)) return null;
    // ---- what a round does
    const grows = new Set(), others = new Set(), own = new Map([[s.rec, null]]), NO = {}; let size = 0, skips = false;
    const list = (b) => { if (b.kind !== 'Block') throw NO; for (const x of b.stmts) st(x); };      // (a push may stand where a statement does. Anywhere else, it's part of something larger)
    const st = (x) => {
      const p = pushOf(x), e = partOf(x);
      if (p) { if (!named(p.args[0]) || !isList(p.args[0].ty)) throw NO; grows.add(p.args[0].rec); look(p.args[1]); return; }
      if (e.kind === 'If') { if (e.bind) own.set(e.rec, null); look(e.cond); list(e.then); if (e.else) list(e.else); return; }
      if (e.kind === 'Block') { list(e); return; } if (x.kind === 'Continue') { skips = true; return; } look(x);
    };
    const look = (n) => walk(n, (x) => {
      if (++size > SIZE || NOT_HERE.has(x.kind) || x.kind === 'Continue') throw NO; if ((x.kind === 'Let' || x.bind) && x.rec) own.set(x.rec, null);
      if (x.kind === 'Assign' && x.target.kind === 'Ident' && !PLAIN.has(x.target.rec.type.k)) throw NO;
      if (x.kind === 'Call') {      // (nothing in a block may take memory: see `$room` in wasm.js)
        const fx = x.callee.builtin && Object.hasOwn(V.BUILTINS, x.callee.name) ? V.BUILTINS[x.callee.name][2] : null;
        if (!fx || !(fx.every((f) => f === 'pure' || f === 'fails') || V.INTO_BYTES.has(x.callee.name)) || !x.ty || !PLAIN.has(x.ty.k) || x.ty.k === 'bytes') throw NO; x.args.forEach(look); return false;
      }
      if (!x.ty || PLAIN.has(x.ty.k)) return !(x.kind === 'Field' && x.modRec);
      if (!isList(x.ty) || !named(x)) throw NO; others.add(x.rec); return true;
    });
    try { list(s.body); } catch (e) { if (e !== NO) throw e; return null; }
    if (!range && isList(s.iter.ty)) others.add(s.iter.rec);
    if (!grows.size || grows.size > LISTS || [...grows].some((r) => others.has(r)) || [...grows, ...others].some((r) => own.has(r))) return null;      // (a list with a name that a round gives it: which one that is, nobody knows before)
    // How many times does each list get a push in a round? null: that depends
    const times = (b, r) => {
      let n = 0;
      for (const x of b.stmts) {
        const p = pushOf(x), e = partOf(x); if (p) { if (p.args[0].rec === r) n++; } else if (e.kind === 'Block') { const k = times(e, r); if (k === null) return null; n += k; }
        else if (e.kind === 'If') { const k = times(e.then, r); if (k === null || k !== (e.else ? times(e.else, r) : 0)) return null; n += k; }
      } return n;
    };
    const most = (b, r) => b.stmts.reduce((n, x) => { const p = pushOf(x), e = partOf(x); return n + (p ? +(p.args[0].rec === r) : e.kind === 'Block' ? most(e, r) : e.kind === 'If' ? Math.max(most(e.then, r), e.else ? most(e.else, r) : 0) : 0); }, 0);

    // ---- the same, a block at a time
    const p = { line: s.line, col: s.col }, fresh = (name, type, mut, more) => ({ name: `${V.plainName(name)}$l${++made}`, type, mut, global: false, fnId: id === null ? 0 : id, ...more });
    const num = (v) => ({ ...p, kind: 'Num', value: v, raw: String(v), isFloat: false, ty: INT }), ident = (r) => ({ ...p, kind: 'Ident', name: r.name, rec: r, ty: r.type }), bin = (op, l, r, ty = INT) => ({ ...p, kind: 'Bin', op, l, r, fails: false, ty });
    const call = (name, args, ty) => ({ ...p, kind: 'Call', callee: { ...p, kind: 'Ident', name, builtin: true, ty: { k: 'fn', params: [], ret: ty, effects: V.BUILTINS[name][2] } }, args, target: 'builtin', fails: false, ty });
    const say = (expr) => ({ ...p, kind: 'ExprStmt', expr }), put = (r, value) => ({ ...p, kind: 'Let', name: r.name, mut: r.mut, type: null, value, rec: r }), set = (r, op, value) => ({ ...p, kind: 'Assign', target: ident(r), op, value }), block = (stmts) => ({ ...p, kind: 'Block', stmts, ty: VOID });
    const by = (k, e) => (k === 1 ? e : e.kind === 'Num' ? num(k * e.value) : bin('*', num(k), e)), plus = (e, k) => (k ? bin('+', e, num(k)) : e);
    const lists = [...grows].map((r) => { const each = skips ? null : times(s.body, r); return { rec: r, each, max: most(s.body, r), view: fresh(r.name, r.type, false, { view: true }), k: each === null ? fresh('k', INT, true) : null }; }), of = new Map(lists.map((l) => [l.rec, l]));
    const width = Math.max(...lists.map((l) => l.max)), far = Math.floor(FAR / width), steady = lists.every((l) => !l.k); if ((!steady && width > PUSHES) || (hi !== null && hi > far) || (lo !== null && lo > far)) return null;
    const a = lo !== null ? null : fresh('from', INT, false), b = hi !== null ? null : fresh('to', INT, false), at = fresh('at', INT, true), end = fresh('end', INT, false), from = () => (a ? ident(a) : num(lo)), to = () => (b ? ident(b) : num(hi));
    for (const r of own.keys()) own.set(r, r === s.rec && !range ? { name: r.name, type: r.type, mut: false, global: false, fnId: r.fnId } : { ...r });
    const i = range ? own.get(s.rec) : fresh('i', INT, false, { loopVar: true });
    // A copy of a round, with variables of its own. here: how many pushes came before this one, for each list that gets the same number of them every time
    const plain = (v) => { const q = Object.getPrototypeOf(v); return q === Object.prototype || q === null; };
    const copy = (n) => { const o = { ...n }; if (n.rec && own.has(n.rec)) o.rec = own.get(n.rec); for (const k in n) { const v = n[k]; if (SHARED.has(k) || CLAUSES.has(k) || !v || typeof v !== 'object') continue; o[k] = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? copy(x) : x)) : plain(v) ? copy(v) : v; } return o; };
    const stmts = (all, here) => all.flatMap((x) => {
      const q = pushOf(x), e = partOf(x);
      if (q) {
        const l = of.get(q.args[0].rec), j = here.get(l), w = { line: x.line, col: x.col }, place = l.k ? ident(l.k) : plus(by(l.each, ident(i)), j); here.set(l, j + 1);
        return [{ ...w, kind: 'Assign', target: { ...w, kind: 'Index', obj: ident(l.view), idx: place, fails: false, there: true, ty: l.rec.type.of }, op: '=', value: copy(q.args[1]) }, ...(l.k ? [set(l.k, '+=', num(1))] : [])];
      }
      if (e.kind === 'If') { const mine = new Map(here), o = { ...e, cond: copy(e.cond), then: side(e.then, here), else: e.else ? side(e.else, mine) : e.else }; if (e.bind) o.rec = own.get(e.rec); return [{ ...x, expr: o }]; }
      return [e.kind === 'Block' ? { ...x, expr: side(e, here) } : copy(x)];
    });
    const side = (b, here) => ({ ...b, stmts: stmts(b.stmts, here) });
    const body = side(s.body, new Map(lists.map((l) => [l, 0]))); if (!range) body.stmts.unshift({ ...p, kind: 'Let', name: s.name, mut: false, type: null, value: { ...p, kind: 'Index', obj: ident(s.iter.rec), idx: ident(i), fails: false, there: true, ty: s.rec.type }, rec: own.get(s.rec) });
    const much = () => bin('-', ident(end), ident(at)), start = (l) => (l.k ? num(0) : by(l.each, ident(at)));
    const inner = { ...s, name: i.name, rec: i, iter: { ...p, kind: 'Range', lo: ident(at), hi: ident(end), says: range && range.says ? range.says : { ...p, kind: 'Range', lo: from(), hi: to() } }, invariants: [], body, left: to() };      // left: the last block ends there
    const round = [put(end, call('min', [bin('+', ident(at), num(steady ? BLOCK : FEW)), to()], INT)), ...lists.map((l, j) => put(l.view, call('$room', [ident(l.rec), start(l), by(l.max, much()), num(j), { ...p, kind: 'Bool', value: !!l.k, ty: BOOL }], l.rec.type))),
      ...lists.filter((l) => l.k).map((l) => put(l.k, num(0))), inner, ...lists.map((l) => say(call('$longer', [ident(l.rec), ident(l.view), start(l), l.k ? ident(l.k) : by(l.each, much()), { ...p, kind: 'Bool', value: !!l.k, ty: BOOL }], VOID))), set(at, '=', ident(end))];
    // ---- when that can be done (none of these sums can be too large, one after the other)
    const all = [...grows], same = all.flatMap((r, x) => [...others, ...all.slice(x + 1)].filter((o) => V.showType(o.type) === V.showType(r.type)).map((o) => ({ ...p, kind: 'Unary', op: '!', e: call('$same', [ident(r), ident(o)], BOOL), fails: false, ty: BOOL })));
    const asks = [...(a ? [bin('>=', from(), num(0), BOOL)] : []), ...(b ? [bin('<', to(), num(far), BOOL)] : []), ...(a && b ? [bin('>=', to(), num(LEAST), BOOL), bin('>=', bin('-', to(), from()), num(LEAST), BOOL)] : a ? [bin('<=', from(), num(hi - LEAST), BOOL)] : b ? [bin('>=', to(), num(lo + LEAST), BOOL)] : []), ...same];
    const quick = [put(at, from()), { ...p, kind: 'While', cond: bin('<', ident(at), to(), BOOL), invariants: [], decreases: [], body: block(round), blocks: true }], slow = { ...s, edge: true, ...(range ? { iter: { ...range, lo: from(), hi: to() } } : {}) };
    const out = [...(a ? [put(a, range.lo)] : []), ...(b ? [put(b, range ? range.hi : call('len', [ident(s.iter.rec)], INT))] : []),
      ...(asks.length ? [say({ ...p, kind: 'If', bind: null, cond: asks.reduce((x, y) => bin('&&', x, y, BOOL)), then: block(quick), else: block([slow]), condFails: false, ty: VOID })] : quick)];
    out.apart = steady ? 0 : lists.length; return out;
  }

  // f(), while the loops in `prog` that make a list longer go a block at a time
  V.withLonger = function (prog, f) {
    if (V.noLonger) return f(); const undo = [], seen = new Set(), was = V.apart; let apart = 0;
    (function look(n, id) {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { for (const x of n) look(x, id); return; }
      if (n.kind === 'Import') { look(n.module, null); return; } if (n.fnId !== undefined) id = n.fnId; for (const k in n) if (!SHARED.has(k)) look(n[k], id);
      const at = n.kind === 'Program' ? 'body' : 'stmts'; if (!Array.isArray(n[at])) return;
      const to = n[at].map((s) => { if (s.kind !== 'For') return s; if (!known.has(s)) known.set(s, longer(s, id)); return known.get(s) || s; });
      if (to.some(Array.isArray)) { undo.push([n, at, n[at]]); n[at] = to.flat(); for (const x of to) if (Array.isArray(x)) apart = Math.max(apart, x.apart); }
    })(prog, null);
    V.apart = apart; V.treeChanged();      // how many places apart the blocks need
    try { return f(); } finally { V.apart = was; for (const [n, at, list] of undo) n[at] = list; V.treeChanged(); }
  };
})(globalThis.Sprout = globalThis.Sprout || {});
