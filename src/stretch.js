// Loops over whole numbers that need no overflow checks for a whole stretch of rounds: shared by the native and WebAssembly backends.
(function (V) {
  'use strict';
  const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck', 'callee']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, f)); return; } if (n.kind) f(n); for (const k in n) if (!SKIP.has(k)) walk(n[k], f); };
  const kind = (e) => e.ty && e.ty.k, isInt = (e) => kind(e) === 'int', PLAIN = new Set(['int', 'float', 'bool']), last = (b) => { const n = b.stmts[b.stmts.length - 1]; return n && n.kind === 'ExprStmt' && !b.voidTail ? n.expr : null; };
  // `while v < b { ...; v += 1 }` is `for v in v..b { ... }`: { s: that loop, last: v may reach b }. b is worked out once, as the first
  // thing the loop does anyway. Null if it isn't such a loop.
  V.asFor = function (s) {
    const st = s.body.stmts, a = st[st.length - 1], c = s.cond; if ([...(s.invariants || []), ...(s.decreases || [])].some((x) => !x.proven)) return null;
    if (!a || a.kind !== 'Assign' || a.op !== '+=' || a.target.kind !== 'Ident' || a.value.kind !== 'Num' || !isInt(a.value) || Number(a.value.value) !== 1) return null;
    const rec = a.target.rec; if (!rec || rec.kind || !rec.type || rec.type.k !== 'int' || c.kind !== 'Bin' || !['<', '<='].includes(c.op) || c.l.kind !== 'Ident' || c.l.rec !== rec) return null;
    const used = new Set(), fine = (e) => { if (!isInt(e)) return false; if (e.kind === 'Num') return true; if (e.kind === 'Ident') { if (!e.rec || e.rec.kind) return !!e.constInt; used.add(e.rec); return true; }
      if (e.kind === 'Call') { const x = e.args[0]; if (!e.callee.builtin || e.callee.name !== 'len' || x.kind !== 'Ident' || kind(x) !== 'arr') return false; used.add(x.rec); return true; }
      return e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && fine(e.l) && fine(e.r); };
    if (!fine(c.r) || used.has(rec)) return null;
    let good = true; const body = st.slice(0, -1); walk(body, (n) => { if (n.kind === 'Continue') good = false; if (n.kind === 'Assign') { let g = n.target; while (g.kind === 'Field') g = g.obj; if (g.kind === 'Ident' && (g.rec === rec || used.has(g.rec))) good = false; } if (n.kind === 'Let' && used.has(n.rec)) good = false; });
    return good ? { s: { kind: 'For', rec, iter: { kind: 'Range', lo: c.l, hi: c.r }, body: { kind: 'Block', stmts: body } }, last: c.op === '<=' } : null;
  };

  // `for x in xs { if x > 500 { t += x * x } }`: every sum has to be checked for overflow, and a loop full of checks can't do several
  // rounds at once. But in a few thousand rounds a sum only gets so far. If what adds up is small enough as a stretch of rounds begins,
  // and every number read on the way is too, no sum in it can overflow. So a stretch runs with plain sums, on copies of the variables,
  // and collects on the side how large the numbers were that it read. Was one too large, then nothing has happened yet that anybody can
  // see: the copies are thrown away, and the loop as written does some rounds. (What went into lists it writes once more, all of it,
  // so nothing may have read that. If something does, as in `xs[i] = xs[i] * 3`, the stretch looks at the numbers before it starts.)
  // After a sum that does overflow, a stretch goes on with a wrong number. The program stops in that very round, when the loop as
  // written comes to it, so nobody ever sees what came of it. But a wrong number must never lead to a place outside a list. So a place
  // is either as far from the loop's counter in every round, and then it's tested before the stretch; or it's known to be there, and then
  // neither the place nor any condition around it may depend on a sum that can be wrong.
  //
  // What the caller gives: R, the ranges of ranges.js; sure(e): the index e.idx is always inside the list e.obj; exact(e): this sum can't
  // overflow (it was tested before the loop); flat(type): a struct of this type is plain numbers; quiet(list): nothing written to it has to
  // be put back by anybody; differ(a, b): these two variables are known to hold different lists; most: how large any number can be that a
  // variable or a list holds (2^53 in WebAssembly), and web: it does the rounds two by two itself.
  // Returns null, or
  //   top      every number that's looked at must be at least -top and less than top (0: none has to be looked at)
  //   reads    the places in lists and the fields that are looked at; item: so is what the loop itself takes from the list
  //   first    look at them before the stretch, not on the way
  //   start    where a stretch begins, each variable of `sums` must be at least -start and less than start
  //   limits   [variable, most]: variables that don't change, and must be at least -most and less than most; ends: so must both ends of the
  //            range (0: they can be anything)
  //   spots    places that are as far from the counter in every round, or always the same (moves: false), each once: { obj, terms, moves, read,
  //            written, sure, firm }. The counter and all `terms` ({ e, minus }) make the index. Not `sure`: test that it's inside the list, first and
  //            last round. `firm`: it's sure, and there in every round, also where nobody looks it up
  //   there    the indexes these stand for; free: the places (nodes) that can be read in every round, also where a condition says no
  //   exact    sums that can't go wrong whatever is read: what places are worked out from
  //   apart    pairs of lists, [variable, variable], that must not be the same one
  //   changes  the variables that outlive a round and are given something in one; own: those that are made in every round
  //   kinds    what becomes of each of `changes`: 'sum', 'max', 'min', { flag: what it's set to }, or 'odd'
  //   bounds   how large each number can get, at most (only for web)
  //   tighter  for web, if there's something to gain: () => a plan for numbers of 32 bits
  // V.stretchAny = true (for tests): also loops that gain nothing by it. V.stretchDoubt = true: look at the firm ones too, and stop where one isn't there. A stretch is STRETCH_FIRST rounds long to begin with, and twice as
  // long each time that goes well, up to STRETCH; fewer than STRETCH_FEW aren't worth it. After one that went wrong, the loop as written does
  // as many rounds as the first one had, and twice as many each time that happens again, up to STRETCH_PAUSE.
  Object.assign(V, { STRETCH: 4096, STRETCH_FIRST: 64, STRETCH_FEW: 16, STRETCH_PAUSE: 65536, STRETCH_NEAR: 2 ** 28, STRETCH_BLOCK: 256 });
  const LIMIT = 2 ** 62 * (1 + 2 ** -40), NO = -Infinity, power = (e) => e.kind === 'Num' && Number.isInteger(Math.log2(Number(e.value)));
  V.planStretch = function (s, o) {
    const { R } = o, STOP = {}, own = new Set(), sets = new Map(), over = s.iter.kind === 'Range' ? 'range' : kind(s.iter), MOST = o.most || Infinity, ROUNDS = o.web ? V.STRETCH_BLOCK : V.STRETCH + V.STRETCH_FEW;
    if (s.byRef || (s.invariants || []).some((c) => !c.proven)) return null;
    if (over === 'arr' ? !(PLAIN.has(s.iter.ty.of.k) || o.flat(s.iter.ty.of)) || (s.iter.rec && s.iter.rec.packed) : over !== 'range' && (over !== 'bytes' || o.web)) return null;
    // ---- may all of it be in there?
    const sums = [], places = [], through = new Set(), asks = []; let around = [];       // through: whole numbers that are made into floats on the way, and so have to be small enough (only for web); asks: conditions that decide whether a round goes on; around: those around what's being looked at
    const variable = (e, struct) => {
      const r = e.rec; if (!r || r.kind || !r.type || e.opened) throw STOP;
      if (!(PLAIN.has(r.type.k) && r.type.k === kind(e)) && !(struct && o.flat(r.type))) throw STOP;
    };
    const place = (e, struct, write, read = true) => {
      const of = e.obj.kind === 'Ident' && kind(e.obj) === 'arr' && e.obj.ty.of, r = e.obj.rec; if (!of || !r || r.kind || r.packed || !(struct ? o.flat(of) : PLAIN.has(of.k))) throw STOP;
      val(e.idx); places.push({ e, write, read, around: [...around] });
    };
    let asking = false; const under = (c, f) => { if (c) asking = true; around.push(c); f(); around.pop(); };
    const struct = (e) => { if (!o.flat(e.ty)) throw STOP; if (e.kind === 'Ident') variable(e, true); else if (e.kind === 'Index') place(e, true); else if (e.kind === 'Field' && !e.modRec) struct(e.obj); else throw STOP; };
    const same = (e, type) => { if (type.k === kind(e)) return; if (type.k === 'float' && isInt(e)) through.add(e); else throw STOP; };
    // (What can fail here are only places in lists. A stretch starts when all of them are there, so there's never another side to an `or`, a `try` or a condition.)
    const val = (e) => {
      if (!e || !PLAIN.has(kind(e))) throw STOP;
      switch (e.kind) {
        case 'Num': case 'Bool': return;
        case 'Ident': if (!e.constPI && !e.constInt) variable(e); return;
        case 'Unary': val(e.e); if (e.op === '-' && isInt(e) && e.e.kind !== 'Num') sums.push(e); else if (e.op !== '-' && e.op !== '!') throw STOP; return;
        case 'Bin':
          val(e.l); under(e.op === '&&' || e.op === '||' ? e.l : null, () => val(e.r)); if (!isInt(e.l) || !isInt(e.r)) { for (const x of [e.l, e.r]) if (isInt(x)) through.add(x); return; }
          if (e.op === '/' || e.op === '%') { if (e.dyndiv || e.r.kind !== 'Num' || !(Number(e.r.value) > 0)) throw STOP; if (!power(e.r)) through.add(e.l); } else if (['+', '-', '*'].includes(e.op)) sums.push(e);
          return;
        case 'Index': place(e); return;
        case 'Field': if (e.modRec) throw STOP; struct(e.obj); return;
        case 'Or': if (e.l.kind !== 'Index') throw STOP; val(e.l); same(e.l, e.ty); return;
        case 'If': if (e.bind || !e.else) throw STOP; val(e.cond); under(e.cond, () => { result(e.then, e.ty); result(e.else, e.ty); }); return;
        case 'Block': result(e, e.ty); return;
        case 'Try': result(e.body, e.ty); return;
        case 'Call': {
          const c = e.callee; if (!c.builtin) throw STOP;
          if (c.name === 'len') { const a = e.args[0]; if (a.kind !== 'Ident' || !['arr', 'bytes'].includes(kind(a))) throw STOP; return; }
          if (!['min', 'max', 'sqrt', 'abs', 'float', 'wrap_add', 'wrap_sub', 'wrap_mul'].includes(c.name) && !(['int', 'floor', 'round'].includes(c.name) && isInt(e.args[0]))) throw STOP;
          if (e.args.some((a) => a.ty.k === 'bool')) throw STOP; e.args.forEach(val); if (kind(e) === 'float') e.args.forEach((a) => { if (isInt(a)) through.add(a); }); return;
        }
      }
      throw STOP;
    };
    const result = (b, type) => {            // a block that gives a value, or goes on with the next round
      if (b.kind !== 'Block') { val(b); same(b, type); return; }
      const l = last(b); b.stmts.forEach((n) => { if (!l || n.expr !== l) st(n); }); if (l) { val(l); same(l, type); } else if (!b.stmts.length || b.stmts[b.stmts.length - 1].kind !== 'Continue') throw STOP;
    };
    const give = (rec, n) => { if (!sets.has(rec)) sets.set(rec, []); sets.get(rec).push(n); };
    const st = (n) => {
      switch (n.kind) {
        case 'Let':
          if (!n.rec || !n.rec.type || n.rec.packed) throw STOP;
          if (PLAIN.has(n.rec.type.k)) { val(n.value); same(n.value, n.rec.type); } else struct(n.value);
          own.add(n.rec); give(n.rec, n); return;
        case 'Assign': {
          const g = n.target; if (!['=', '+=', '-=', '*='].includes(n.op)) throw STOP;
          if (g.kind === 'Index') { if (!o.quiet(g.obj)) throw STOP; place(g, false, true, n.op !== '='); val(n.value); same(n.value, g.obj.ty.of); if (n.op !== '=' && kind(g) === 'int') sums.push(n); return; }
          const r = g.kind === 'Ident' && g.rec; if (!r || r.kind || !r.type || !PLAIN.has(r.type.k) || r === s.rec || r.loopVar) throw STOP;
          val(n.value); same(n.value, r.type); if (n.op !== '=' && r.type.k === 'int') sums.push(n); give(r, n); return;
        }
        case 'Continue': asks.push(...around); return;
        case 'ExprStmt': {
          const e = n.expr; if (e.kind === 'Block') { e.stmts.forEach(st); return; } if (e.kind === 'Try') { e.body.stmts.forEach(st); return; }
          if (e.kind !== 'If') { val(e); return; }
          if (e.bind) throw STOP; val(e.cond);
          under(e.cond, () => { for (const b of [e.then, e.else]) if (b) { if (b.kind === 'Block') b.stmts.forEach(st); else st({ kind: 'ExprStmt', expr: b }); } });
          return;
        }
      }
      throw STOP;
    };
    try { s.body.stmts.forEach(st); } catch (e) { if (e !== STOP) throw e; return null; }
    const changes = [...sets.keys()].filter((r) => !own.has(r)), kinds = apart(s, changes, places.some((p) => p.write)); if (!kinds && (o.web || !V.stretchAny)) return null;
    // ---- where in the lists?
    const ids = new Map(), id = (r) => { if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); };
    // a number that's the same in every round
    const still = (e) => isInt(e) && (e.kind === 'Num' || (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num') || (e.kind === 'Ident' && (!!e.constInt || (!sets.has(e.rec) && e.rec !== s.rec))) || (e.kind === 'Call' && e.callee.name === 'len') || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && still(e.l) && still(e.r)));
    const key = (e) => (e.kind === 'Num' ? String(e.value) : e.kind === 'Unary' ? `(-${key(e.e)})` : e.kind === 'Ident' ? (e.constInt || 'v' + id(e.rec)) : e.kind === 'Call' ? '#' + id(e.args[0].rec) : `(${key(e.l)}${e.op}${key(e.r)})`);
    // the counter plus or minus such numbers, or only those; `way`: the sums on the way there
    const along = (e, way) => {
      if (still(e)) { walk(e, (n) => { if (n.kind === 'Bin') way.push(n); }); return { moves: false, terms: [{ e, minus: false }] }; }
      if (e.kind === 'Ident') {
        if (e.rec === s.rec) return over === 'range' ? { moves: true, terms: [] } : null;
        const g = sets.get(e.rec); return own.has(e.rec) && g.length === 1 && isInt(g[0].value) ? along(g[0].value, way) : null;
      }
      if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-')) return null;
      const l = along(e.l, way), r = l && along(e.r, way); if (!r || (r.moves && (l.moves || e.op === '-'))) return null;
      way.push(e); return { moves: l.moves || r.moves, terms: [...l.terms, ...r.terms.map((t) => ({ e: t.e, minus: t.minus !== (e.op === '-') }))] };
    };
    const spots = new Map(), there = new Set(), tested = new Set(), others = [], spotOf = new Map();
    for (const p of places) {
      const way = [], a = along(p.e.idx, way); if (!a) { if (p.write) return null; others.push(p); continue; }
      const name = `${id(p.e.obj.rec)}${a.moves ? '~' : '='}${a.terms.map((t) => (t.minus ? '-' : '+') + key(t.e)).sort().join('')}`; if (!spots.has(name)) spots.set(name, { obj: p.e.obj, ...a, read: false, written: false });
      const at = spots.get(name); at.read = at.read || p.read; at.written = at.written || !!p.write; there.add(p.e.idx); spotOf.set(p.e, at); way.forEach((n) => tested.add(n));
    }
    // Between the counter and the place nothing may overflow either: what's added on the way is small
    const terms = new Set(); let widest = 0;
    const size = (e) => {
      if (e.kind === 'Num') return Math.abs(Number(e.raw || e.value)); if (e.kind === 'Unary') return size(e.e); if (e.kind === 'Call') return 2 ** 48;
      if (e.kind === 'Bin') return e.op === '*' ? size(e.l) * size(e.r) : size(e.l) + size(e.r);
      if (e.constInt) return Infinity; const [lo, hi] = R.of(e), m = Math.max(-lo, hi); if (m <= V.STRETCH_NEAR) return m; if (MOST < Infinity) return MOST; terms.add(e.rec); return V.STRETCH_NEAR;
    };
    for (const at of spots.values()) widest = Math.max(widest, at.terms.reduce((n, x) => n + size(x.e), 0)); if (widest > 2 ** 60) return null;
    // What a sum is made of may already be wrong, but not the sum's own doing
    const fits = (n) => { const r = n.kind === 'Assign' ? R.bin(n.op[0], n.target, n.value) : n.kind === 'Unary' ? R.of(n) : R.bin(n.op, n.l, n.r); return (r[0] > -Infinity && r[1] < Infinity) || o.exact(n); }, anyway = (n) => tested.has(n) || fits(n);
    // No sum that this is worked out from can have gone wrong
    const writes = new Set(places.filter((p) => p.write).map((p) => p.e.obj.rec));
    const right = (e) => {
      if (!e) return true;
      switch (e.kind) {
        case 'Num': case 'Bool': return true;
        case 'Ident': { const g = sets.get(e.rec); return !g || (own.has(e.rec) && g.length === 1 && (PLAIN.has(e.rec.type.k) ? right(g[0].value) : true)); }
        case 'Unary': return right(e.e) && (e.op === '!' || e.e.kind === 'Num' || !isInt(e) || anyway(e));
        case 'Bin': return right(e.l) && right(e.r) && (!isInt(e) || !['+', '-', '*'].includes(e.op) || anyway(e));
        case 'Index': return !writes.has(e.obj.rec);        // (where it is, is looked at with the others)
        case 'Field': return true;
        case 'Or': return right(e.l);
        case 'Call': return e.callee.name === 'len' || e.args.every(right);
      }
      return false;
    };
    if (others.length && !(asks.every(right) && others.every((p) => o.sure(p.e) && right(p.e.idx) && p.around.every(right)))) return null;
    // ---- what's written: always in the round's own place, and nothing else in the loop has anything to do with that list
    const pairs = [], lists = new Set(places.map((p) => p.e.obj.rec)); let first = false;        // (a loop over a list has no counter, and so it can't write anywhere)
    for (const at of spots.values()) if (at.written) {
      const w = at.obj.rec; if (!at.moves || others.some((p) => p.e.obj.rec === w) || [...spots.values()].some((x) => x !== at && x.obj.rec === w)) return null;
      if (at.read) first = true; for (const r of lists) if (r !== w && !o.differ(w, r) && !pairs.some(([a, b]) => a === r && b === w)) pairs.push([w, r]);
    }
    // Where no sum can overflow and there's nothing to ask on the way, clang does several rounds at a time by itself
    const loose = sums.filter((n) => !anyway(n)); if (!loose.length && !asking && places.every((p) => o.sure(p.e)) && [...tested].every(fits) && !V.stretchAny && !o.web) return null;
    // A place needs no test if it's known to be there in every round. Or if it's known to be there each time it's looked up, and
    // whether that's so depends on the counter (`if i > 0 { xs[i - 1] }`): then a test would only say that it isn't there in some rounds.
    // (Known to be there may mean: because it was there a moment ago, in the same round. So it takes every one that looks there.)
    const plainly = (p) => [...asks, ...p.around].every((c) => !c);
    const firm = new Set([...spots.values()].filter((at) => { const l = places.filter((p) => spotOf.get(p.e) === at); return l.some((p) => o.always(p.e)) || (l.every((p) => o.sure(p.e)) && l.some(plainly)); }));
    const about = (c) => { let yes = false; walk(c, (n) => { if (n.kind === 'Ident' && (n.rec === s.rec || own.has(n.rec) || changes.includes(n.rec))) yes = true; }); return yes; };
    for (const at of spots.values()) at.sure = (at.firm = firm.has(at)) || (!first && !o.web && places.every((p) => spotOf.get(p.e) !== at || (o.sure(p.e) && [...asks, ...p.around].every((c) => right(c)) && [...asks, ...p.around].some((c) => c && about(c)))));
    // what can be looked up in every round, whatever the conditions say
    const free = new Set(places.filter((p) => { const at = spotOf.get(p.e); return at && !p.write && (!at.sure || firm.has(at)); }).map((p) => p.e));
    if (o.web && (others.length || places.some((p) => p.write && [...asks, ...p.around].some((c) => c)))) { if (others.length) return null; first = true; }      // (with numbers that are too large, conditions may say anything there)
    // ---- which numbers have to be small for these sums to fit?
    const atMost = ([lo, hi]) => { const m = Math.max(-lo, hi, 0); return m <= 2 ** 32 ? m : null; }, most = (e) => atMost(R.of(e));      // (a length can be anything below 2^48: then it's better to ask)
    const reads = new Set(), vars = new Set();
    const need = (e) => {
      if (!isInt(e) || most(e) !== null) return;
      switch (e.kind) {
        case 'Ident': if (e.rec) needVar(e.rec); return;
        case 'Unary': need(e.e); return;
        case 'Bin': if (['+', '-', '*'].includes(e.op)) { need(e.l); need(e.r); } else if (e.op === '/') need(e.l); return;
        case 'Index': case 'Field': reads.add(e); return;
        case 'Or': need(e.l); return;
        case 'If': tails(e.then); tails(e.else); return;
        case 'Block': tails(e); return;
        case 'Try': tails(e.body); return;
        case 'Call': if (e.callee.name !== 'len') e.args.forEach(need); return;
      }
    };
    const tails = (b) => { const l = b.kind === 'Block' ? last(b) : b; if (l) need(l); };
    const needVar = (r) => { if (vars.has(r)) return; vars.add(r); for (const n of sets.get(r) || []) need(n.value); };
    for (const n of loose) if (n.kind === 'Assign') { need(n.target); need(n.value); } else if (n.kind === 'Unary') need(n.e); else { need(n.l); need(n.r); }
    if (o.web) through.forEach(need);
    // ---- how small? What a value can be, at most: { r, a }, no more than r beyond what the variable `v` was as the round began, or no more than a
    const running = changes.filter((r) => r.type.k === 'int'), of = (rec) => { const x = R.all.get(rec); return x ? atMost(x) : null; };
    const plain = (a) => ({ r: NO, a }), ANY = plain(Infinity), HELD = plain(MOST), NONE = plain(NO), up = (x) => (x >= 2 ** 53 ? x * (1 + 2 ** -50) : x), add = (p, q) => (p === NO || q === NO ? NO : up(p + q));      // (up: numbers this large are rounded here, and 2^53 + 1 isn't 2^53)
    const join = (x, y) => ({ r: Math.max(x.r, y.r), a: Math.max(x.a, y.a) });
    const plus = (x, y) => (x.r > NO && y.r > NO ? ANY : { r: Math.max(add(x.r, y.a), add(y.r, x.a)), a: add(x.a, y.a) });
    const times = (x, y) => (x.r > NO || y.r > NO ? ANY : x.a === NO || y.a === NO ? NONE : plain(x.a === 0 || y.a === 0 ? 0 : up(x.a * y.a)));
    const bounds = new Map(), looked = new Set([...reads].map((e) => spotOf.get(e))), redone = [...spots.values()].filter((at) => at.read && at.written && at.obj.ty.of.k === 'int');       // (redone: what's read there can be what this round wrote)
    function holds(start, far, top) {
      const total = new Map(); let now, went, wrong = false, checking = false;      // total: what a variable can be at most, as any of the rounds begins
      const both = (p, q) => { if (!p || !q) return p || q; const out = new Map(p); for (const [r, x] of q) out.set(r, out.has(r) ? join(out.get(r), x) : x); return out; };
      const check = (n, x) => { if (checking && !(x.a <= LIMIT) && !anyway(n)) wrong = true; return x; };
      const value = (e) => { let x = raw(e); if (isInt(e)) { const m = most(e); if (m !== null && !(x.r === NO && x.a <= m)) x = plain(m); if (checking) { bounds.set(e, x.a); if (o.web && through.has(e) && !(x.a <= 2 ** 51)) wrong = true; } } return x; };
      const pick = (sides) => { const before = now; let x = NONE, after = null; for (const b of sides) { now = before && new Map(before); const y = b(); if (now) x = join(x, y); after = both(after, now); } now = after; return x; };
      const raw = (e) => {
        switch (e.kind) {
          case 'Num': return isInt(e) ? plain(Math.abs(Number(e.raw || e.value))) : ANY;
          case 'Ident':
            if (e.constInt) return plain(Math.abs(Number(e.constInt))); if (!e.rec || !isInt(e)) return ANY;
            if (now && now.has(e.rec)) return now.get(e.rec); if (!vars.has(e.rec)) return HELD;
            return plain(Math.min(MOST, e.rec === s.rec && over !== 'range' ? top : far));
          case 'Unary': { const x = value(e.e); return e.op === '-' && isInt(e) && e.e.kind !== 'Num' ? check(e, x) : x; }
          case 'Bin': {
            const x = value(e.l); if (e.op === '&&' || e.op === '||') { pick([() => value(e.r), () => NONE]); return ANY; }
            const y = value(e.r); if (!isInt(e.l) || !isInt(e.r) || !isInt(e)) return ANY;
            switch (e.op) {
              case '+': case '-': return check(e, plus(x, y));
              case '*': return check(e, times(x, y));
              case '/': return { r: x.r, a: x.a / Number(e.r.value) };
              case '%': return plain(Math.min(Number(e.r.value) - 1, x.r > NO ? Infinity : x.a));
              case '>>>': return plain(e.r.kind === 'Num' && e.r.value >= 0 && e.r.value < 32 ? 2 ** (32 - Number(e.r.value)) : 2 ** 32);
            }
            return plain(2 ** 32);
          }
          case 'Index': { value(e.idx); const at = spotOf.get(e); return at && now && now.has(at) ? now.get(at) : reads.has(e) ? plain(Math.min(MOST, top)) : HELD; }
          case 'Field': return reads.has(e) ? plain(Math.min(MOST, top)) : HELD;
          case 'Or': return value(e.l);
          case 'If': value(e.cond); return pick([() => tail(e.then), () => tail(e.else)]);
          case 'Block': return tail(e);
          case 'Try': return tail(e.body);
          case 'Call': {
            const xs = e.callee.name === 'len' ? [] : e.args.map(value);
            return !isInt(e) || e.callee.name.startsWith('wrap_') ? ANY : xs.length ? xs.reduce(join) : plain(2 ** 48);
          }
        }
        return ANY;
      };
      const tail = (b) => { if (b.kind !== 'Block') return value(b); const l = last(b); for (const n of b.stmts) { if (!now) return NONE; if (l && n.expr === l) return value(l); stmt(n); } return NONE; };
      const stmt = (n) => {
        switch (n.kind) {
          case 'Let': { const x = value(n.value); if (now) now.set(n.rec, n.rec.type.k === 'int' ? x : ANY); return; }
          case 'Assign': {
            const g = n.target, place = g.kind === 'Index'; if (place) value(g.idx); const x = value(n.value); if (!now || kind(g) !== 'int') return;
            const was = n.op === '=' ? null : value(g), y = n.op === '=' ? x : check(n, n.op === '*=' ? times(was, x) : plus(was, x));
            if (place) { if (checking && !(y.a <= MOST)) wrong = true; const at = spotOf.get(g); if (now.has(at)) now.set(at, y); return; }
            const m = of(g.rec); now.set(g.rec, m === null || (y.r === NO && y.a <= m) ? y : plain(m)); return;
          }
          case 'Continue': went = both(went, now); now = null; return;
          case 'ExprStmt': {
            const e = n.expr, all = (b) => { for (const x of b.stmts) if (now) stmt(x); }; if (e.kind === 'Block') { all(e); return; } if (e.kind === 'Try') { all(e.body); return; } if (e.kind !== 'If') { value(e); return; }
            value(e.cond); const side = (b) => () => { if (b) all(b.kind === 'Block' ? b : { stmts: [{ kind: 'ExprStmt', expr: b }] }); return NONE; };
            pick([side(e.then), side(e.else)]); return;
          }
        }
      };
      const round = (v) => {
        now = new Map([...running.map((r) => [r, r === v ? { r: 0, a: NO } : plain(total.has(r) ? total.get(r) : Infinity)]), ...redone.map((at) => [at, looked.has(at) ? plain(Math.min(MOST, top)) : HELD])]); went = null;
        for (const n of s.body.stmts) if (now) stmt(n); return both(now, went);
      };
      for (let more = true; more;) {
        more = false;
        for (const v of running) if (!total.has(v)) {
          const m = of(v); if (m !== null) { total.set(v, m); more = true; continue; }
          const x = round(v).get(v), begin = vars.has(v) ? Math.min(MOST, start) : MOST, t = Math.max(begin, x.a) + (x.r > 0 ? x.r * ROUNDS : 0); if (t < Infinity) { total.set(v, t); more = true; }
        }
      }
      checking = true; round(null); return !wrong;
    }
    const item = over !== 'range' && vars.has(s.rec); const look = reads.size > 0 || item; let best = null;
    for (const a of [61, 53, 45, 38, 32]) for (const c of [32, 24, 16]) {
      if (best && best.m >= 20) break;
      if (!holds(2 ** a, 2 ** c, look ? 2 ** 8 : 0)) continue;
      let lo = 8, hi = 61; while (look && hi - lo > 1) { const mid = (lo + hi) >> 1; if (holds(2 ** a, 2 ** c, 2 ** mid)) lo = mid; else hi = mid; }
      if (!best || lo > best.m || !look) best = { a, c, m: look ? lo : 99 };
    }
    if (!best || (first && ![...reads].every((e) => spotOf.has(e)))) return null;
    const plan = (start, far, top) => {
      if (o.web) { bounds.clear(); holds(start, far, top); } const asked = look && top < MOST;        // (nothing is larger than MOST)
      const limits = new Map([...terms].map((r) => [r, V.STRETCH_NEAR])); for (const r of vars) if (!sets.has(r) && r !== s.rec) limits.set(r, Math.min(limits.get(r) || Infinity, far));
      return { top: asked ? top : 0, reads: asked ? reads : new Set(), item: item && asked, first: first && asked, start, sums: running.filter((r) => vars.has(r) && of(r) === null), limits: [...limits], ends: over !== 'range' ? 0 : vars.has(s.rec) ? far : tested.size ? 2 ** 60 : 0,
        spots: [...spots.values()], spotOf, there, free, exact: new Set(sums.filter((n) => tested.has(n) || (n.kind === 'Bin' && right(n)))), apart: pairs, changes, own: [...own], kinds, bounds: new Map(bounds) };
    };
    const out = plan(2 ** best.a, 2 ** best.c, 2 ** best.m), narrow = [2 ** best.a, Math.min(2 ** best.c, 2 ** 31), 2 ** 31];
    if (o.web && look && best.m > 31) out.tighter = () => plan(...narrow); return out;
  };
  // Do the rounds need nothing of each other than to add up, or to find the smallest or the largest? Only then can several be done at once.
  // Returns what becomes of each variable (see `kinds`), or null.
  function apart(s, changes, writes) {
    const running = new Set(changes), kinds = new Map(); let left = 0; if (changes.some((r) => r.type.k === 'float') || !(changes.length || writes)) return null;
    const is = (e, r) => e.kind === 'Ident' && e.rec === r, one = (b) => (b && b.kind === 'Block' ? (b.stmts.length === 1 ? b.stmts[0] : null) : b && { kind: 'ExprStmt', expr: b }), said = (r, k) => kinds.set(r, !kinds.has(r) || JSON.stringify(kinds.get(r)) === JSON.stringify(k) ? k : 'odd');
    const reads = (n) => { let k = 0; walk(n, (x) => { if (x.kind === 'Ident' && running.has(x.rec)) k++; if (x.kind === 'Assign' && x.target.kind === 'Ident' && running.has(x.target.rec)) k--; }); return k; };
    const text = (e) => JSON.stringify(e, (k, v) => (['ty', 'line', 'col', 'scope', 'refs', 'sig', 'fn', 'stuck', 'module'].includes(k) ? undefined : k === 'rec' && v ? changes.indexOf(v) + ':' + v.name : v));
    // r and what's added to it, or the largest of r and something: what kind of thing that is
    const grows = (e, r) => {
      if (is(e, r)) return r.type.k === 'int' ? 'sum' : null; const k = (x, y) => (reads(y) ? null : grows(x, r));
      if (e.kind === 'Bin' && (e.op === '+' || e.op === '-')) return (k(e.l, e.r) === 'sum' || (e.op === '+' && k(e.r, e.l) === 'sum')) ? 'sum' : null;
      return e.kind === 'Call' && ['min', 'max'].includes(e.callee.name) && ((is(e.args[0], r) && !reads(e.args[1])) || (is(e.args[1], r) && !reads(e.args[0]))) ? e.callee.name : null;
    };
    left = reads(s.body); let fine = true; const seen = new Set();
    walk(s.body, (n) => {
      if (n.kind === 'Assign' && running.has(n.target.rec) && !seen.has(n)) {
        const r = n.target.rec, k = n.op === '=' && reads(n.value) ? grows(n.value, r) : null;
        if (n.op === '*=' || (n.op !== '=' && reads(n.value))) fine = false; else if (n.op !== '=') said(r, 'sum');
        else if (reads(n.value)) { if (k) { left--; said(r, k); } else fine = false; } else if (n.value.kind === 'Bool') said(r, { flag: !!n.value.value }); else said(r, 'odd');
      }
      if (n.kind === 'If' && !n.else && n.cond.kind === 'Bin' && ['<', '<=', '>', '>='].includes(n.cond.op)) {      // `if x > m { m = x }`
        const a = one(n.then), r = a && a.kind === 'Assign' && a.op === '=' && a.target.rec, c = n.cond, other = running.has(r) && (is(c.l, r) ? c.r : is(c.r, r) ? c.l : null);
        if (other && !reads(other) && !reads(a.value)) { left--; seen.add(a); said(r, text(other) !== text(a.value) ? 'odd' : (c.op[0] === '>') === (other === c.l) ? 'max' : 'min'); }
      }
    });
    return fine && left === 0 ? kinds : null;
  }
})(globalThis.Sprout = globalThis.Sprout || {});
