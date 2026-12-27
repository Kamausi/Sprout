// Which places in lists and bytes a loop nest can look at once, before it starts: shared by the native and WebAssembly backends.
(function (V) {
  'use strict';
  const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, f)); return; } if (n.kind) f(n); for (const k in n) if (!SKIP.has(k)) walk(n[k], f); };
  // Code that can't write anything: a failure in it has nothing to undo.
  const PURE_KINDS = new Set(['Ident', 'Num', 'Bool', 'Str', 'Null', 'Bin', 'Unary', 'Index', 'Field', 'Or', 'Range', 'Array', 'Fail']);
  function readOnly(n) {
    if (!n || typeof n !== 'object') return true;
    if (Array.isArray(n)) return n.every(readOnly);
    if (n.kind === 'Call') {
      const c = n.callee; if (!c || c.kind !== 'Ident') return false;
      let pure = false;
      if (c.builtin) { const b = V.BUILTINS[c.name]; pure = !!(b && b[2] && b[2].includes('pure')); }
      else if (c.rec && c.rec.kind === 'fn' && c.rec.type && c.rec.type.k === 'fn') {
        const sg = c.rec.type; pure = (sg.effects || []).includes('pure') && !(sg.inout || []).some(Boolean);
      }
      return pure && n.args.every(readOnly);
    }
    if (!PURE_KINDS.has(n.kind)) return false;
    for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee'].includes(k) && n[k] && typeof n[k] === 'object' && !readOnly(n[k])) return false;
    return true;
  }
  const CONTRACT = new Set(['invariants', 'decreases', 'clause']);   // these only read, and a forall in one has a variable of its own
  const NESTED = new Set(['Lambda', 'Match', 'Arena', 'Unsafe', 'Sync', 'Race', 'Spawn', 'Ref', 'Fn']);

  // Work out the smallest and largest value every index into a list or bytes in a loop nest can take, from
  // values that don't change while it runs. One test before the loop then picks an unchecked copy or the
  // loop as written. (Reading or writing a number in bytes looks up several places at once: V.looksUp.) Anything the analysis isn't sure of keeps its checks in both copies.
  // Nothing in a planned nest can change an array's length, or enter or leave a failure context that
  // has something to undo. The caller says what its backend can take:
  //   plain(type)  an element of this type can be written without anything else to do (no reference counts)
  //   flat(type)   a struct of this type is plain values: literals and `a[i].x = ...` are fine
  //   fixed(rec)   this variable's value can be read before the loop (default: yes)
  //   within(p, steady)   ends for the place p that can't be worked out here (places.js)
  //   climbs       also use how far a variable can go up that only ever goes up in the nest (`out[k] = x; k += 1`). The list may well be shorter than that, and long
  //                enough all the same, so that's for a copy with a test of its own. Then there's only a plan if there's such a place
  //   risks(owner, node, sure)   what a failure in node has to put back (undo.js); sure(e): e can't fail. Without this, no `try`
  //                may be in the nest. With it, the unchecked copy leaves out every `try` that can't fail once its indexes are tested
  // Returns null, or:
  //   known    [{ n: what looks it up, rec: the list or bytes, lo(w), hi(w) }]: functions that work out the ends with the emitter w
  //   arrays   every list or bytes looked into by name that is the same throughout; writes: which of them are written
  //   covers   every write goes to an element of one of `writes`, so recording those arrays can undo the nest
  //   rounds   the range loops that every round goes through, one inside the other: [{ lo, hi }] as above
  //            (at most this many rounds; null when it isn't known, or something could leave early)
  //   s        the nest for the unchecked copy
  //   finish(w)  what the counting loops need tested; returns the ones that always move
  //   nsw      (filled in as the ends are worked out) operations that can't overflow in the unchecked copy
  // w has: start(rec), the variable's value now; len(rec); op(o, a, b), exact or the test fails, where
  // o is + - * or 'min' or 'max';
  // atLeast0(v), atLeast1(v). Values are whatever the backend uses, except that constants are strings.
  const isList = (type) => !!type && (type.k === 'arr' || type.k === 'bytes');
  // The places that n looks up in lists and bytes with names of their own: null if there are none, or if one of them is in another
  const placesOf = (n) => { const l = n.kind === 'Index' || n.kind === 'Call' ? V.looksUp(n) : []; return l.length && l.every((p) => p.obj.kind === 'Ident' && isList(p.obj.ty)) ? l : null; };
  // The loops directly inside s, and the variables made between the two.
  function directly(s) {
    const loops = [], recs = new Set(), add = (r) => { if (r) recs.add(r); };
    (function look(n) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(look); return; }
      if (n.kind === 'For' || n.kind === 'While') { if (n !== s) { loops.push(n); return; } }
      if (n.kind === 'For' || n.kind === 'Let' || n.bind) add(n.rec);
      if (n.kind === 'Match') n.arms.forEach((a) => (a.pat.recs || []).forEach(add));
      for (const k in n) if (!SKIP.has(k) && !CONTRACT.has(k)) look(n[k]);
    })(s);
    return { loops, recs };
  }
  // A loop that gives its lists other names every round (`let t = prev; prev = cur; cur = t`) can promise nothing about them,
  // but the loops inside it can. Where those know more of their own indexes, there's no plan for the loop around them. An index worked out
  // from numbers as they are when the loop starts (`exact`) counts for more than one that's only known to lie between certain bounds
  // (`within`): those can be far apart, and then the test before the loop says no each time, though all places are there.
  function planFast(s, o) { return choose(s, o).plan; }
  function choose(s, o) {
    const p = bare(s, o), { loops, recs } = directly(s), sum = (known) => known.reduce((n, k) => n + (k.exact ? 1000 : 1), 0), count = p ? sum(p.known) : 0; if (!loops.length) return { plan: p, count };
    const o2 = { ...o, fixed: (rec) => recs.has(rec) || !o.fixed || o.fixed(rec) }, inside = new Set();
    let theirs = 0; for (const t of loops) { theirs += choose(t, o2).count; walk(t, (n) => inside.add(n)); }
    return !p || sum(p.known.filter((k) => inside.has(k.n))) < theirs ? { plan: null, count: theirs } : { plan: p, count };
  }
  function bare(s, o) {
    const p = plan(s, o); if (!p || !p.tries) return p;
    const known = new Set(p.known.map((k) => k.n)), sure = (e) => known.has(e), t = V.withoutTries(s, (body) => o.risks(null, body, sure).fails), q = t === s ? p : plan(t, o); if (!q) return null;
    const still = new Set(q.known.map((k) => k.n)); for (const n of known) if (!still.has(n)) return null;
    let undoes = false; walk(q.s, (n) => { if (n.kind === 'Try') { const r = o.risks(n, n.body, sure); if (r.mem || r.maps) undoes = true; } });
    return undoes ? null : q;
  }
  function plan(s, o) {
    let tries = 0; const NO = {}, assigned = new Set(), sets = new Map(), whiles = [], counters = new Map(), loops = new Map(), lets = new Map(), acc = [], writes = new Set();
    let size = 0, logs = true;
    const into = (list) => { if (list.kind === 'Ident') writes.add(list.rec); else logs = false; }, look = (n) => { const places = placesOf(n); if (places) acc.push({ n, places }); };
    const scan = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(scan); return; }
      if (n.kind) size++;
      switch (n.kind) {
        case 'Call': {
          const c = n.callee, b = c && c.kind === 'Ident' && c.builtin && Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name] : null;
          if (!b || !((b[2] || []).includes('pure') || c.name === 'print' || V.INTO_BYTES.has(c.name))) throw NO;   // could change a list's length
          if (V.INTO_BYTES.has(c.name)) into(n.args[0]);
          look(n); scan(n.args); return;
        }
        case 'StructLit': case 'EnumLit': if (!o.flat || !o.flat(n.ty)) throw NO; break;
        case 'Or': if (!readOnly(n.l)) throw NO; break;
        case 'If': if (!readOnly(n.cond)) throw NO; if (n.bind) assigned.add(n.rec); break;   // `if let x`: a new x each time
        case 'Let': if (!n.rec) throw NO; lets.set(n.rec, n.value); break;
        case 'For': if (n.byRef) throw NO; if (n.iter.kind === 'Range') loops.set(n.rec, n.iter.says || n.iter); else assigned.add(n.rec); break;
        case 'Assign': {
          let g = n.target; while (g.kind === 'Field' && o.flat && o.flat(g.obj.ty)) g = g.obj;
          if (g.kind === 'Ident') { assigned.add(g.rec); if (!sets.has(g.rec)) sets.set(g.rec, []); sets.get(g.rec).push(n); }
          else if (g.kind === 'Index' && isList(g.obj.ty) && (g.obj.ty.k === 'bytes' || o.plain(g.obj.ty.of))) into(g.obj);
          else throw NO;
          break;
        }
        case 'Index': look(n); break;
        case 'While': whiles.push(n); break;
        case 'Try': if (!o.risks) throw NO; tries++; break;
        default: if (NESTED.has(n.kind)) throw NO;
      }
      for (const k in n) if (!SKIP.has(k) && !CONTRACT.has(k)) scan(n[k]);
    };
    try { scan(s); } catch (e) { if (e !== NO) throw e; return null; }
    if (size > 1500) return null;
    // A while loop that counts: `while v < b { ...; v += step }` (or down, with > and -=), where that
    // last statement is the only thing in the nest that changes v. Inside the body v lies between
    // where it started and b. Uses of v anywhere else have no known range.
    for (const w of whiles) {
      const last = w.body.stmts[w.body.stmts.length - 1];
      if (!last || last.kind !== 'Assign' || last.target.kind !== 'Ident' || !['+=', '-='].includes(last.op)) continue;
      const rec = last.target.rec, up = last.op === '+=';
      if (!rec || !rec.type || rec.type.k !== 'int' || rec.inout || sets.get(rec).length !== 1) continue;
      const find = (c) => (c.kind !== 'Bin' ? null : c.op === '&&' ? find(c.l) || find(c.r)
        : (up ? ['<', '<='] : ['>', '>=']).includes(c.op) && c.l.kind === 'Ident' && c.l.rec === rec && c.r.ty && c.r.ty.k === 'int' ? c : null);
      const c = find(w.cond); if (!c) continue;
      const inside = new Set(); let skips = false;
      walk(w.body.stmts.slice(0, -1), (n) => { if (n.kind === 'Ident' && n.rec === rec) inside.add(n); if (n.kind === 'Continue') skips = true; });
      counters.set(rec, { w, last, up, bound: c.r, open: c.op.length === 1, inside, skips });
    }
    const steady = (rec) => !assigned.has(rec) && !loops.has(rec) && !lets.has(rec) && (!o.fixed || o.fixed(rec));
    // A variable that only ever goes up, by a fixed number each time (`if near { who[k] = i; k += 1 }`): it's at least what it was when the nest began, and at
    // most as much more as there are rounds that it can have gone up in. Where it's read before it goes up, the round that's under way doesn't count.
    const climbs = new Map(), spot = new Map(), climbed = new Set();
    if (o.climbs) for (const [rec, l] of sets) if (rec.type && rec.type.k === 'int' && !rec.inout && !rec.byRef && !counters.has(rec) && !lets.has(rec) && !loops.has(rec) && (!o.fixed || o.fixed(rec)) && l.every((n) => n.op === '+=' && n.value.kind === 'Num' && Number(n.value.value) >= 0)) climbs.set(rec, l);
    if (climbs.size) (function stand(n, around) {      // node -> how far down it stands, and the loops around it
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) stand(x, around); return; } if (n.kind) spot.set(n, { at: spot.size, around });
      for (const k in n) if (!SKIP.has(k) && !CONTRACT.has(k)) stand(n[k], (n.kind === 'For' && k === 'body') || (n.kind === 'While' && k !== 'kind') ? [...around, n] : around);
    })(s, []);
    const turns = (l) => {           // at most so many rounds
      if (l.kind !== 'For') return null; if (l.iter.kind !== 'Range') return l.iter.kind === 'Ident' && isList(l.iter.ty) && steady(l.iter.rec) ? (w) => w.len(l.iter.rec) : null;
      for (const it of [l.iter, l.iter.says]) { const a = it && range(it.lo, null), b = a && range(it.hi, null); if (b) return (w) => w.op('max', w.op('-', b.hi(w), a.lo(w)), '0'); } return null;
    };
    const climb = (rec, node) => {      // (without a node: what it can be when the nest has ended)
      const here = node && spot.get(node), parts = []; if (node && !here) return null;
      for (const n of climbs.get(rec)) {
        const it = spot.get(n), each = it.around.map(turns); if (!each.every(Boolean)) return null; let c = 0; while (here && c < it.around.length && it.around[c] === here.around[c]) c++;
        parts.push({ by: String(Number(n.value.value)), both: each.slice(0, c), inner: each.slice(c), before: !!here && here.at < it.at });
      }
      const all = (w, l) => l.reduce((x, f) => (x === '1' ? f(w) : w.op('*', x, f(w))), '1'), start = startOf(rec).lo;
      return { lo: start, hi: once((w) => { climbed.add(rec); return parts.reduce((sum, { by, both, inner, before }) => { let x = all(w, both); if (before) x = w.op('-', x, '1'); if (inner.length) x = x === '1' ? all(w, inner) : w.op('*', x, all(w, inner)); return w.op('+', sum, by === '1' ? x : w.op('*', x, by)); }, start(w)); }) };
    };
    // What the conditions around a piece of code say about ints: `if x > 0 { g[i - 1] }` only reads when
    // x is at least 1. A chain, innermost first: {up, rec, at: where the condition names it, lo, hi}, of
    // functions that give a bound from w, or null. Only of variables that keep their value for a whole
    // round (rangeIn checks), so what a condition said is still true wherever the chain applies.
    const around = new Map();        // node -> its chain
    const isInt = (e) => e.ty && e.ty.k === 'int', FLIP = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '==': '==' }, NOT = { '<': '>=', '>': '<=', '<=': '>', '>=': '<', '!=': '==' };
    const learn = (c, yes, up) => {
      if (c.kind === 'Unary' && c.op === '!') return learn(c.e, !yes, up);
      if (c.kind !== 'Bin') return up;
      if (c.op === (yes ? '&&' : '||')) return learn(c.r, yes, learn(c.l, yes, up));
      const o = yes ? c.op : NOT[c.op]; if (!FLIP[o] || !isInt(c.l) || !isInt(c.r)) return up;
      return about(c.r, FLIP[o], c.l, up, about(c.l, o, c.r, up, up));
    };
    // `a o b`, where a is v, v + k or v - k: then v o b - k, or v o b + k
    const about = (a, o, b, known, up) => {
      let v = a, k = null, sign = '-';
      if (a.kind === 'Bin' && (a.op === '+' || a.op === '-')) { if (a.l.kind === 'Ident') { v = a.l; k = a.r; } else if (a.op === '+' && a.r.kind === 'Ident') { v = a.r; k = a.l; } if (a.op === '-') sign = '+'; }
      if (v.kind !== 'Ident' || !v.rec) return up;
      const bound = (low) => {
        const x = range(b, known), y = k && range(k, known); if (!x || (k && !y)) return null;
        return once((w) => {
          let e = low ? x.lo(w) : x.hi(w);
          if (y) e = w.op(sign, e, low === (sign === '+') ? y.lo(w) : y.hi(w));
          return o === '>' ? w.op('+', e, '1') : o === '<' ? w.op('-', e, '1') : e;
        });
      };
      return { up, rec: v.rec, at: v, lo: o === '<' || o === '<=' ? null : () => bound(true), hi: o === '>' || o === '>=' ? null : () => bound(false) };
    };
    (function place(n, chain) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) place(x, chain); return; }
      if (n.kind) around.set(n, chain);
      if (n.kind === 'If' && !n.bind) { place(n.cond, chain); place(n.then, learn(n.cond, true, chain)); place(n.else, n.condFails ? chain : learn(n.cond, false, chain)); return; }   // a condition that fails takes the else too, whatever it would have said
      if (n.kind === 'Bin' && (n.op === '&&' || n.op === '||')) { place(n.l, chain); place(n.r, learn(n.l, n.op === '&&', chain)); return; }
      for (const k in n) if (!SKIP.has(k) && !CONTRACT.has(k)) place(n[k], chain);
    })(s, null);
    // The variables a value is worked out from, so that conditions about others don't matter to it.
    const from = new Map();
    const madeOf = (e) => {
      if (from.has(e)) return from.get(e);
      const out = new Set(); from.set(e, out);
      walk(e, (n) => {
        if (n.kind !== 'Ident' || !n.rec || out.has(n.rec)) return;
        out.add(n.rec); const k = counters.get(n.rec), it = loops.get(n.rec);
        for (const x of [lets.get(n.rec), it && it.lo, it && it.hi, k && k.bound, k && k.last.value]) if (x) for (const r of madeOf(x)) out.add(r);
      });
      return out;
    };
    // Range analysis: build the smallest / largest value of an int expression as arithmetic on values
    // that don't change in the loop. Returns {lo, hi}: functions that emit it. Null: not known.
    const memo = new Map(), nsw = new Set();
    // an operation can't overflow only if both ends of its range were worked out (exactly) in the test
    // (and only from conditions that hold wherever it's worked out: an index's own `if` says nothing about a `let` outside it)
    const holds = (e, chain) => { let c = around.get(e) || null; while (c && c !== chain) c = c.up; return c === chain; };
    const ends = new Map(), tested = (e, bit, chain) => { if (!holds(e, chain)) return; const b = (ends.get(e) || 0) | bit; ends.set(e, b); if (b === 3) nsw.add(e); };
    const once = (f) => { let v = null; return (w) => (v === null ? (v = f(w)) : v); };
    function range(e, chain) {
      if (!e) return null;
      while (chain && !madeOf(e).has(chain.rec)) chain = chain.up;
      let m = memo.get(e); if (!m) memo.set(e, m = new Map());
      if (m.has(chain)) return m.get(chain);
      m.set(chain, null); const r = rangeOf(e, chain); m.set(chain, r); return r;
    }
    // a variable's range, narrowed by what the conditions say about it
    const rangeIn = (rec, at, chain) => {
      const base = steady(rec) ? startOf(rec) : recRange(rec, at, chain), k = counters.get(rec);
      if (assigned.has(rec) && !k) return base;
      let lo = base && base.lo, hi = base && base.hi;
      for (let c = chain; c; c = c.up) if (c.rec === rec && (!k || k.inside.has(c.at))) {
        const a = c.lo && c.lo(), b = c.hi && c.hi(), was = lo, had = hi;
        if (a) lo = was ? once((w) => w.op('max', was(w), a(w))) : a;
        if (b) hi = had ? once((w) => w.op('min', had(w), b(w))) : b;
      }
      return lo && hi ? { lo, hi } : null;
    };
    const starts = new Map(), startOf = (rec) => { if (!starts.has(rec)) { const v = once((w) => w.start(rec)); starts.set(rec, { lo: v, hi: v }); } return starts.get(rec); };   // its value as the nest is entered
    const recRange = (rec, at, chain) => {
      const k = counters.get(rec);
      if (k) {
        if (!k.inside.has(at)) return null;
        if (k.range === undefined) {
          k.range = null;                                     // (while it's being worked out)
          const from = lets.has(rec) ? range(lets.get(rec), null) : !o.fixed || o.fixed(rec) ? startOf(rec) : null, b = range(k.bound, null), step = range(k.last.value, null);
          if (from && b && step) {
            const moves = (w) => w.atLeast1(step.lo(w));      // always the same way, by at least 1
            const end = once((w) => { moves(w); const x = k.up ? b.hi(w) : b.lo(w); return k.open ? w.op(k.up ? '-' : '+', x, '1') : x; });
            const begin = once((w) => { moves(w); return k.up ? from.lo(w) : from.hi(w); });
            k.range = k.up ? { lo: begin, hi: end } : { lo: end, hi: begin };
            // the last step past the bound must fit too: then stepping needs no overflow check
            k.steps = (w) => { moves(w); w.op(k.up ? '+' : '-', end(w), step.hi(w)); };
          }
        }
        return k.range;
      }
      if (assigned.has(rec)) return climbs.has(rec) ? climb(rec, at) : null;
      if (loops.has(rec)) { const it = loops.get(rec), a = range(it.lo, chain), b = range(it.hi, chain); return a && b && { lo: a.lo, hi: once((w) => w.op('-', b.hi(w), '1')) }; }
      if (lets.has(rec)) return rec.type && rec.type.k === 'int' ? range(lets.get(rec), chain) : null;
      return null;
    };
    function rangeOf(e, chain) {
      if (e.kind === 'Num') { if (e.isFloat || !Number.isSafeInteger(Number(e.value))) return null; const c = String(e.value); return { lo: () => c, hi: () => c }; }
      if (e.kind === 'Ident') {
        if (!e.rec || !e.rec.type || e.rec.type.k !== 'int') return null;
        return rangeIn(e.rec, e, chain);
      }
      if (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident' && isList(e.args[0].ty) && steady(e.args[0].rec)) {
        const v = once((w) => w.len(e.args[0].rec)); return { lo: v, hi: v };
      }
      if (e.kind === 'Unary' && e.op === '-' && e.ty && e.ty.k === 'int') { const a = range(e.e, chain); return a && { lo: once((w) => w.op('-', '0', a.hi(w))), hi: once((w) => w.op('-', '0', a.lo(w))) }; }
      if (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && e.ty && e.ty.k === 'int') {
        const a = range(e.l, chain), b = range(e.r, chain); if (!a || !b) return null;
        const lo = once((w) => { tested(e, 1, chain); if (e.op === '*') { w.atLeast0(a.lo(w)); w.atLeast0(b.lo(w)); } return w.op(e.op, a.lo(w), e.op === '-' ? b.hi(w) : b.lo(w)); });
        const hi = once((w) => { tested(e, 2, chain); if (e.op === '*') { w.atLeast0(a.lo(w)); w.atLeast0(b.lo(w)); } return w.op(e.op, a.hi(w), e.op === '-' ? b.lo(w) : b.hi(w)); });
        return { lo, hi };
      }
      return null;
    }
    const firm = (rec, len) => steady(rec) && !!rec.type && (len ? isList(rec.type) : rec.type.k === 'int');
    // (always: what's tested holds for every round, whatever the conditions around the place say)
    const plainly = (e, chain) => { while (chain && !madeOf(e).has(chain.rec)) chain = chain.up; return !chain; };
    const endsOf = (p, c) => {      // of one place, or of several in a row
      if (!steady(p.obj.rec)) return null; const r = range(p.idx, c), many = typeof p.wide === 'object' ? range(p.wide, c) : null, near = () => { const q = o.within && o.within(p, firm); return q ? { ...q, exact: false, always: false } : null; };
      if (!r || (typeof p.wide === 'object' && !many)) return near();
      const hi = many ? (w) => { w.atLeast0(many.lo(w)); return w.op('-', w.op('+', r.hi(w), many.hi(w)), '1'); } : p.wide > 1 ? (w) => w.op('+', r.hi(w), String(p.wide - 1)) : r.hi;
      return { lo: r.lo, hi, exact: true, always: plainly(p.idx, c) && (!many || plainly(p.wide, c)) };
    };
    const known = acc.flatMap(({ n, places }) => { const c = around.get(n) || null, l = places.map((p) => endsOf(p, c)); return l.every(Boolean) ? l.map((r, i) => ({ n, rec: places[i].obj.rec, lo: once(r.lo), hi: once(r.hi), exact: r.exact, always: r.always })) : []; });
    if (o.climbs && !acc.some(({ n, places }) => known.some((k) => k.n === n) && places.some((p) => [p.idx, p.wide].some((e) => typeof e === 'object' && [...madeOf(e)].some((r) => climbs.has(r)))))) return null;
    let rounds = [], leaves = false;
    walk(s, (n) => { if (['Break', 'Continue', 'Return', 'Fail'].includes(n.kind)) leaves = true; });
    for (let at = s; at && rounds;) {
      const it = at.iter && at.iter.kind === 'Range' ? at.iter.says || at.iter : null, a = it && range(it.lo, null), b = a && range(it.hi, null);
      if (b) rounds.push({ lo: a.lo, hi: b.hi }); else rounds = null;
      at = at.body.stmts.find((x) => (x.kind === 'For' || x.kind === 'While') && !x.edge);
    }
    return {
      s, tries, covers: logs && [...writes].every(steady), rounds: leaves ? null : rounds,
      known, nsw, logs, steady, writes: [...writes].filter(steady), wrote: writes.size > 0 || !logs, arrays: [...new Set(acc.flatMap(({ places }) => places.map((p) => p.obj.rec)).filter(steady))],
      finish(w) {
        const moving = new Set();
        for (const rec of [...climbed]) { climb(rec).hi(w); for (const n of climbs.get(rec)) nsw.add(n); }      // (what it comes to in the end fits, and it's never more on the way)
        for (const k of counters.values()) if (k.steps) { k.steps(w); nsw.add(k.last); if (!k.skips) moving.add(k.w); }   // a continue can skip the step: then it may stand still
        return moving;
      },
    };
  }
  // The places in here that a test beforehand can vouch for: [{ n, rec, lo(w), hi(w) }], as for a loop
  function askBefore(body, o, steady, owner) {
    const once = (f) => { let v = null; return (w) => (v === null ? (v = f(w)) : v); }, known = [];
    walk(body, (n) => {
      const places = placesOf(n); if (!places || o.sure(n) || !places.every((p) => steady(p.obj.rec, true))) return;
      const l = places.map((p) => o.within(p, steady, owner)); if (l.every(Boolean)) l.forEach((r, i) => known.push({ n, rec: places[i].obj.rec, lo: once(r.lo), hi: once(r.hi) }));
    });
    return known;
  }
  // A `try` that has to undo what it wrote only because places in lists may not be there. If a test just before it shows that they are,
  // nothing in it can fail after it wrote something: a copy of it then needs no undo log. What the caller gives is as for planFast:
  // risks, within (for `owner` too), fixed; and sure(e): e can't fail anyway. Returns null, or { known } as planFast does.
  function planTry(e, o) {
    const was = o.risks(e, e.body); if (!was.mem && !was.maps) return null;
    let size = 0; walk(e.body, () => { size++; }); if (size > 800 || V.resizes(e.body)) return null;
    const given = V.givenByCalls(e.body), changed = new Set(), root = (x) => { while (x.kind === 'Field') x = x.obj; return x.kind === 'Ident' ? x.rec : null; }; if (!given) return null;
    walk(e.body, (n) => {
      if (n.kind === 'Assign') changed.add(root(n.target)); if (n.kind === 'Ref') changed.add(root(n.e));
      if (n.kind === 'Let' || n.kind === 'For' || n.bind) changed.add(n.rec); if (n.kind === 'Match') n.arms.forEach((a) => ((a.pat && a.pat.recs) || []).forEach((r) => changed.add(r)));
    });
    const steady = (rec, len, before) => !!rec.type && (len ? isList(rec.type) : rec.type.k === 'int') && (!o.fixed || o.fixed(rec)) && (before || (!changed.has(rec) && !given.has(rec)));
    const known = askBefore(e.body, o, steady, e);
    if (!known.length || known.length > 40) return null;
    const all = new Set(known.map((k) => k.n)), now = o.risks(e, e.body, (n) => all.has(n)); return now.mem || now.maps ? null : { known };
  }
  // A function that calls itself, and can only fail because a place isn't in one of the lists it was handed. A test at its start says that all of
  // them are there, and then a copy of it runs that can't fail, so there's nothing to undo either. That copy calls itself without another test: every
  // such call hands on the same lists and the same numbers, as far as the test looks at them, and nothing in there makes a list longer or shorter.
  // o: risks(there, calls), for the function's body, if these places are there and these calls can't fail; sure(n); within(p, steady, owner)
  // Returns { known: what the test is about, as for planTry, calls: its calls to the copy }, or null.
  function planFirm(f, o) {
    const self = (f.effects || []).includes('fails') ? V.selfCalls(f) : null; if (!self || V.resizes(f.body)) return null;
    let size = 0; const calls = new Set(), to = (c) => (c.callee.kind === 'Field' ? c.callee.modRec : c.callee.rec);
    for (const b of [f.body, self.first]) walk(b, (n) => { size++; if (n.kind === 'Call' && !n.callee.builtin && to(n) === f.rec) calls.add(n); }); if (size > 1000) return null;
    const same = new Set(f.params.filter((p, i) => !p.inout && [...calls].every((c) => c.args[i].kind === 'Ident' && c.args[i].rec === p.rec)).map((p) => p.rec));
    const steady = (rec, len, before) => !before && same.has(rec) && (len ? isList(rec.type) : rec.type.k === 'int'), known = askBefore(f.body, o, steady, null);
    if (!known.length || known.length > 40) return null;
    const there = new Set(known.map((k) => k.n)); return o.risks((n) => there.has(n), calls).fails ? null : { known, calls };
  }
  Object.assign(V, { planFast, planTry, planFirm, readOnly, PURE_KINDS });
})(globalThis.Sprout = globalThis.Sprout || {});
