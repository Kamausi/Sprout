// Loops that add to a whole row again and again, as when two matrices are multiplied: shared by the native and WebAssembly backends.
//   for i in 0..n { for k in 0..n { let x = a[i * n + k]; for j in 0..n { c[i * n + j] += x * b[k * n + j] } } }
// Every round of the loop over k reads the whole row of c and writes it again. Four rounds of it in one go read and write it once, and
// where the loop around it goes from row to row, four of those in one go use each number of b four times. Each place still gets the
// same numbers added in the same order, so the answer is the same to the last bit.
(function (V) {
  'use strict';
  const kind = (e) => e && e.ty && e.ty.k, isLen = (e) => e.kind === 'Call' && !!e.callee.builtin && e.callee.name === 'len' && e.args.length === 1 && e.args[0].kind === 'Ident' && kind(e.args[0]) === 'arr';
  const over = (n) => !!n && n.kind === 'For' && n.iter.kind === 'Range' && !n.edge && !(n.invariants || []).length;
  const same = (a, b) => a.kind === b.kind && (a.kind === 'Ident' ? !!a.rec && a.rec === b.rec : a.kind === 'Num' ? a.value === b.value && kind(a) === kind(b) : a.kind === 'Bin' ? a.op === b.op && same(a.l, b.l) && same(a.r, b.r) : a.kind === 'Unary' && a.op === b.op && same(a.e, b.e));
  // What a statement adds to the place it writes, one after the other: [{ e, minus }], or null if it does anything else. `c[p] = c[p] + x - y` is that too.
  function added(n) {
    if (n.op === '+=' || n.op === '-=') return [{ e: n.value, minus: n.op === '-=' }]; if (n.op !== '=' || kind(n.target) !== 'float') return null;
    const out = [], me = (e) => { e = V.bare(e); return e.kind === 'Index' && e.obj.kind === 'Ident' && !!e.obj.rec && e.obj.rec === n.target.obj.rec && same(e.idx, n.target.idx); };
    let e = n.value; while (!me(e)) {
      if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-') || kind(e) !== 'float') return null;
      if (e.op === '+' && me(e.r) && !me(e.l)) { out.unshift({ e: e.l, minus: false }); return out; }
      out.unshift({ e: e.r, minus: e.op === '-' }); e = e.l;
    }
    return out.length ? out : null;
  }
  // s: the loop. o says, about the loops as they're about to be written:
  //   sure(e)       the place e in a list is there in every round
  //   exact(e)      this sum, difference or product of ints can't overflow
  //   differ(a, b)  these two variables hold different lists
  // Nothing in the loops changes a list's length, leaves early or fails: whoever calls this has seen to that, or `sure` says no.
  // Returns null, or:
  //   loops   the loops to do four rounds of in one go, from the outside in: s, or s and the one inside it
  //   lets    what each of them works out first
  //   row     the loop along the row
  //   terms   for each of its statements, what it adds to a place in order: [{ e, minus }] (null for a `let`)
  //   adds    which of the loops adds to the same places every round (0 or 1). The other one goes from row to row
  //   apart   what has to hold for that: rows don't meet if |by| >= times * (how many rounds `row` has). by: { k, e }, for k * e (e: null for 1)
  //   own     the variables made in there: each of the rounds needs its own
  //   hangs   hangs(e): those of them that a value hangs on
  function planRows(s, o) {
    if (!over(s)) return null;
    const last = (n) => n.body.stmts[n.body.stmts.length - 1], all = [s]; while (over(last(all[all.length - 1]))) all.push(last(all[all.length - 1]));
    if (all.length < 2 || all.length > 3) return null;
    const row = all.pop(), loops = all, lets = loops.map((l) => l.body.stmts.slice(0, -1)), own = new Map(), written = new Set(), read = new Set(); let size = 0;     // own: a variable made in here -> its `let`, or its loop
    // worked out without failing, and without changing anything
    const pure = (e) => {
      if (++size > 200) return false;
      switch (e.kind) {
        case 'Num': return ['int', 'float'].includes(kind(e));
        case 'Ident': return !!e.constPI || !!e.constInt || (!!e.rec && !e.rec.kind && !e.rec.inout && !e.rec.byRef && !!e.rec.type && ['int', 'float'].includes(e.rec.type.k));
        case 'Unary': return e.op === '-' && (kind(e.e) === 'float' || e.e.kind === 'Num') && pure(e.e);
        case 'Or': return pure(e.l);
        case 'Index': if (e.obj.kind !== 'Ident' || kind(e.obj) !== 'arr' || !e.obj.rec || own.has(e.obj.rec) || !['int', 'float'].includes(kind(e)) || !o.sure(e) || !pure(e.idx)) return false; read.add(e.obj.rec); return true;
        case 'Bin': return (kind(e) === 'float' ? ['+', '-', '*', '/'].includes(e.op) : kind(e) === 'int' && ['+', '-', '*'].includes(e.op) && o.exact(e)) && pure(e.l) && pure(e.r);
        case 'Call': return isLen(e) || (!!e.callee.builtin && e.args.length === 1 && (e.callee.name === 'float' || (['sqrt', 'abs'].includes(e.callee.name) && kind(e.args[0]) === 'float')) && pure(e.args[0]));
      }
      return false;
    };
    const made = (n) => { const r = n.rec; if (n.kind !== 'Let' || !r || !r.type || r.global || !(r.type.k === kind(n.value) || (r.type.k === 'float' && kind(n.value) === 'int')) || !pure(n.value)) return false; own.set(r, n); return true; };
    // The variables made in here that a value hangs on. (The others stay the same: nothing in here changes one.)
    const from = (e, out = new Set()) => {
      if (Array.isArray(e)) { for (const x of e) from(x, out); return out; } if (e.kind === 'Ident') { if (own.has(e.rec) && !out.has(e.rec)) { out.add(e.rec); const l = own.get(e.rec); if (l.kind === 'Let') from(l.value, out); } return out; }
      for (const k of ['l', 'r', 'e', 'obj', 'idx', 'args']) if (e[k]) from(e[k], out); return out;
    };
    // The same in every round, and can be worked out before it's known whether there are any: then no place in a list may be looked up
    const looks = (e) => e.kind === 'Index' || ['l', 'r', 'e'].some((k) => !!e[k] && looks(e[k])), still = (e) => !looks(e) && pure(e) && !from(e).size, ends = (l) => still(l.iter.lo) && still(l.iter.hi);
    for (const [i, l] of loops.entries()) { if (!ends(l)) return null; own.set(l.rec, l); if (!lets[i].every(made)) return null; }
    if (!ends(row)) return null; own.set(row.rec, row);
    // How far a place moves when `rec` goes up by one: { k, e } for k * e (e: null for 1), 0 if it stays, null if that's not known
    const move = (e, rec) => {
      if (!from(e).has(rec)) return 0;
      if (e.kind === 'Ident') return e.rec === rec ? { k: 1, e: null } : own.get(e.rec).kind === 'Let' ? move(own.get(e.rec).value, rec) : null;
      if (e.kind !== 'Bin') return null; const a = move(e.l, rec), b = move(e.r, rec); if (a === null || b === null) return null;
      if (e.op === '+' || e.op === '-') { const m = e.op === '-' ? -1 : 1; if (!b) return a; if (!a) return { k: m * b.k, e: b.e }; return !a.e && !b.e && a.k + m * b.k ? { k: a.k + m * b.k, e: null } : null; }
      if (e.op !== '*') return null; const x = a || b, y = a ? e.r : e.l;
      return y.kind === 'Num' ? { k: x.k * Number(y.value), e: x.e } : x.e || !still(y) ? null : { k: x.k, e: y };
    };
    const adds = [], terms = [], fine = (x) => !!x && Number.isSafeInteger(x.k) && x.k !== 0 && Math.abs(x.k) <= 1000;
    for (const n of row.body.stmts) {
      if (n.kind === 'Let') { if (!made(n)) return null; terms.push(null); continue; }
      const g = n.kind === 'Assign' ? n.target : null; if (!g || g.kind !== 'Index' || g.obj.kind !== 'Ident' || !g.obj.rec || kind(g.obj) !== 'arr' || kind(g) !== 'float') return null;
      const ts = added(n); if (!ts || own.has(g.obj.rec) || written.has(g.obj.rec) || !o.sure(g) || !pure(g.idx) || !ts.every((t) => kind(t.e) === 'float' && pure(t.e))) return null; terms.push(ts);
      const along = move(g.idx, row.rec); if (!fine(along) || along.e) return null;       // each round of `row` has a place of its own
      written.add(g.obj.rec); adds.push({ along: Math.abs(along.k), moves: loops.map((l) => move(g.idx, l.rec)) });
    }
    if (!adds.length) return null; for (const w of written) for (const x of [...read, ...written]) if (x !== w ? !o.differ(w, x) : read.has(x)) return null;
    // One of the loops adds to the same places every round. With two of them, the other goes from row to row
    const at = loops.findIndex((l, i) => adds.every((a) => a.moves[i] === 0)); if (at < 0) return null;
    const apart = []; if (loops.length === 2) for (const a of adds) { const m = a.moves[1 - at]; if (!fine(m)) return null; apart.push({ by: m, times: a.along }); }
    return { loops, lets, row, terms, adds: at, apart, own: [...own.keys()], hangs: (e) => from(e) };
  }
  // In WebAssembly: the fewest places in a row that it's worth it for, and how many are looked at in one go before V8 may go over to its quick version
  Object.assign(V, { planRows, ROWS_LEAST: 8, ROWS_ROUNDS: 1 << 15 });
})(globalThis.Sprout = globalThis.Sprout || {});
