// Which array indexes in a loop nest can be checked once, before it starts: shared by the native and WebAssembly backends.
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
  const NESTED = new Set(['Try', 'Lambda', 'Match', 'Arena', 'Unsafe', 'Sync', 'Race', 'Spawn', 'Ref', 'Fn']);

  // Work out the smallest and largest value every array index in a loop nest can take, from values
  // that don't change while it runs. One test before the loop then picks an unchecked copy or the
  // loop as written. Anything the analysis isn't sure of keeps its checks in both copies.
  // Nothing in a planned nest can change an array's length, or enter or leave a failure context that
  // has something to undo. The caller says what its backend can take:
  //   plain(type)  an element of this type can be written without anything else to do (no reference counts)
  //   flat         structs are plain values: literals and `a[i].x = ...` are fine
  //   fixed(rec)   this variable's value can be read before the loop (default: yes)
  // Returns null, or:
  //   known    [{ n: index node, lo(w), hi(w) }]: functions that work out the ends with the emitter w
  //   arrays   every array indexed by name that is the same array throughout; writes: which arrays are written
  //   covers   every write goes to an element of one of `writes`, so recording those arrays can undo the nest
  //   rounds   the range loops that every round goes through, one inside the other: [{ lo, hi }] as above
  //            (at most this many rounds; null when it isn't known, or something could leave early)
  //   finish(w)  what the counting loops need tested; returns the ones that always move
  //   nsw      (filled in as the ends are worked out) operations that can't overflow in the unchecked copy
  // w has: start(rec), the variable's value now; len(rec); op(o, a, b), exact or the test fails;
  // atLeast0(v), atLeast1(v). Values are whatever the backend uses, except that constants are strings.
  function planFast(s, o) {
    const NO = {}, assigned = new Set(), sets = new Map(), whiles = [], counters = new Map(), loops = new Map(), lets = new Map(), acc = [], writes = new Set();
    let size = 0, logs = true;
    const scan = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(scan); return; }
      if (n.kind) size++;
      switch (n.kind) {
        case 'Call': {
          const c = n.callee, b = c && c.kind === 'Ident' && c.builtin && Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name] : null;
          if (!b || !((b[2] || []).includes('pure') || c.name === 'print')) throw NO;   // could change an array's length
          scan(n.args); return;
        }
        case 'StructLit': case 'EnumLit': if (!o.flat) throw NO; break;
        case 'Or': if (!readOnly(n.l)) throw NO; break;
        case 'If': if (!readOnly(n.cond)) throw NO; if (n.bind) assigned.add(n.rec); break;   // `if let x`: a new x each time
        case 'Let': if (!n.rec) throw NO; lets.set(n.rec, n.value); break;
        case 'For': if (n.byRef) throw NO; if (n.iter.kind === 'Range') loops.set(n.rec, n.iter); else assigned.add(n.rec); break;
        case 'Assign': {
          let g = n.target; if (o.flat) while (g.kind === 'Field') g = g.obj;
          if (g.kind === 'Ident') { assigned.add(g.rec); if (!sets.has(g.rec)) sets.set(g.rec, []); sets.get(g.rec).push(n); }
          else if (g.kind === 'Index' && g.obj.ty && g.obj.ty.k === 'arr' && o.plain(g.obj.ty.of)) { if (g.obj.kind === 'Ident') writes.add(g.obj.rec); else logs = false; }
          else throw NO;
          break;
        }
        case 'Index': if (n.obj.kind === 'Ident' && n.obj.ty && n.obj.ty.k === 'arr') acc.push(n); break;
        case 'While': whiles.push(n); break;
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
    // Range analysis: build the smallest / largest value of an int expression as arithmetic on values
    // that don't change in the loop. Returns {lo, hi}: functions that emit it. Null: not known.
    const memo = new Map(), nsw = new Set();
    // an operation can't overflow only if both ends of its range were worked out (exactly) in the test
    const ends = new Map(), tested = (e, bit) => { const b = (ends.get(e) || 0) | bit; ends.set(e, b); if (b === 3) nsw.add(e); };
    const once = (f) => { let v = null; return (w) => (v === null ? (v = f(w)) : v); };
    function range(e) {
      if (memo.has(e)) return memo.get(e);
      memo.set(e, null); const r = rangeOf(e); memo.set(e, r); return r;
    }
    const startOf = (rec) => { const v = once((w) => w.start(rec)); return { lo: v, hi: v }; };   // its value as the nest is entered
    const recRange = (rec, at) => {
      const k = counters.get(rec);
      if (k) {
        if (!k.inside.has(at)) return null;
        if (k.range === undefined) {
          k.range = null;                                     // (while it's being worked out)
          const from = lets.has(rec) ? range(lets.get(rec)) : !o.fixed || o.fixed(rec) ? startOf(rec) : null, b = range(k.bound), step = range(k.last.value);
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
      if (assigned.has(rec)) return null;
      if (loops.has(rec)) { const it = loops.get(rec), a = range(it.lo), b = range(it.hi); return a && b && { lo: a.lo, hi: once((w) => w.op('-', b.hi(w), '1')) }; }
      if (lets.has(rec)) return rec.type && rec.type.k === 'int' ? range(lets.get(rec)) : null;
      return null;
    };
    function rangeOf(e) {
      if (!e) return null;
      if (e.kind === 'Num') { if (e.isFloat || !Number.isSafeInteger(Number(e.value))) return null; const c = String(e.value); return { lo: () => c, hi: () => c }; }
      if (e.kind === 'Ident') {
        if (!e.rec || !e.rec.type || e.rec.type.k !== 'int') return null;
        return steady(e.rec) ? startOf(e.rec) : recRange(e.rec, e);
      }
      if (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident' && e.args[0].ty && e.args[0].ty.k === 'arr' && steady(e.args[0].rec)) {
        const v = once((w) => w.len(e.args[0].rec)); return { lo: v, hi: v };
      }
      if (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && e.ty && e.ty.k === 'int') {
        const a = range(e.l), b = range(e.r); if (!a || !b) return null;
        const lo = once((w) => { tested(e, 1); if (e.op === '*') { w.atLeast0(a.lo(w)); w.atLeast0(b.lo(w)); } return w.op(e.op, a.lo(w), e.op === '-' ? b.hi(w) : b.lo(w)); });
        const hi = once((w) => { tested(e, 2); if (e.op === '*') { w.atLeast0(a.lo(w)); w.atLeast0(b.lo(w)); } return w.op(e.op, a.hi(w), e.op === '-' ? b.lo(w) : b.hi(w)); });
        return { lo, hi };
      }
      return null;
    }
    const known = acc.map((n) => ({ n, r: steady(n.obj.rec) ? range(n.idx) : null })).filter((x) => x.r).map(({ n, r }) => ({ n, lo: r.lo, hi: r.hi }));
    let rounds = [], leaves = false;
    walk(s, (n) => { if (['Break', 'Continue', 'Return', 'Fail'].includes(n.kind)) leaves = true; });
    for (let at = s; at && rounds;) {
      const a = at.iter && at.iter.kind === 'Range' ? range(at.iter.lo) : null, b = a && range(at.iter.hi);
      if (b) rounds.push({ lo: a.lo, hi: b.hi }); else rounds = null;
      at = at.body.stmts.find((x) => x.kind === 'For' || x.kind === 'While');
    }
    return {
      covers: logs && [...writes].every(steady), rounds: leaves ? null : rounds,
      known, nsw, logs, steady, writes: [...writes].filter(steady), wrote: writes.size > 0 || !logs, arrays: [...new Set(acc.map((n) => n.obj.rec).filter(steady))],
      finish(w) {
        const moving = new Set();
        for (const k of counters.values()) if (k.steps) { k.steps(w); nsw.add(k.last); if (!k.skips) moving.add(k.w); }   // a continue can skip the step: then it may stand still
        return moving;
      },
    };
  }
  Object.assign(V, { planFast, readOnly, PURE_KINDS });
})(globalThis.Sprout = globalThis.Sprout || {});
