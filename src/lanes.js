// Which loops can run several rounds side by side: shared by the native and WebAssembly backends.
(function (V) {
  'use strict';
  const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck', 'callee']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, f)); return; } if (n.kind) f(n); for (const k in n) if (!SKIP.has(k)) walk(n[k], f); };
  // ---- several rounds side by side ----
  // `for px in 0..n { ...float math with its own inner loop...; rest }`: compilers only vectorize the
  // innermost loop, and here each of its rounds needs the last one. But when the start of the outer
  // body just computes numbers, rounds of the *outer* loop don't affect each other: run LANES of them
  // at once, one per vector lane, with a mask saying which lanes are still going. Then run the rest of
  // the body one round at a time, in order. Every lane does the same IEEE operations, so results are
  // the same to the last bit. If any lane overflows an int, nothing has happened yet that can be seen:
  // the ordinary loop takes over from that round and reports it.
  // whole (natively): loops that only work with whole numbers too, if how long the inner one goes on hangs on what it works out (`while n != 1`):
  // LLVM can't do anything about those. And functions called in there that only work something out are part of it: whole.fn is the one the loop is in.
  function planLanes(s, whole) {
    if (s.iter.kind !== 'Range' || s.byRef || (s.invariants || []).length) return null;
    const NO = {}, own = new Set([s.rec]), outer = new Set(); let loops = 0, floats = 0, inLoop = 0, chains = 0;
    const k = (e) => e.ty && e.ty.k, num = (e) => ['int', 'float', 'bool'].includes(k(e));
    const val = (e) => {
      if (!e || !num(e)) throw NO;
      switch (e.kind) {
        case 'Num': case 'Bool': return;
        case 'Ident': if (e.constPI || e.constInt) return; if (!e.rec || e.rec.kind || !e.rec.type || e.rec.type.k !== k(e)) throw NO; if (!own.has(e.rec)) { if (e.rec.inout || e.rec.byRef) throw NO; outer.add(e.rec); } return;
        case 'Unary': if (e.op === '-' ? k(e.e) !== 'float' && e.e.kind !== 'Num' : e.op !== '!') throw NO; val(e.e); return;
        case 'Bin': {
          val(e.l); val(e.r); const f = k(e.l) === 'float' || k(e.r) === 'float';
          if (['&&', '||', '==', '!=', '<', '<=', '>', '>='].includes(e.op)) return;
          if (f ? !['+', '-', '*', '/'].includes(e.op) || e.idiv || e.dyndiv : !['+', '-'].includes(e.op) && !(e.op === '*' && (!inLoop || whole)) && !(whole && (BITS.has(e.op) || (['/', '%'].includes(e.op) && (shifts(e.r) || (!inLoop && fixed(e.r))))))) throw NO;
          if (f && inLoop) floats++;
          return;
        }
        case 'Call': { const c = e.callee; if (whole && c.builtin && (c.name === 'min' || c.name === 'max') && k(e) === 'int' && e.args.every((x) => k(x) === 'int')) { e.args.forEach(val); return; } if (!c.builtin || e.args.length !== 1 || !(c.name === 'float' || ((c.name === 'sqrt' || c.name === 'abs') && k(e.args[0]) === 'float'))) throw NO; val(e.args[0]); return; }
        case 'If': if (e.bind || e.condFails || !e.else) throw NO; val(e.cond); val(only(e.then)); val(e.else.kind === 'If' ? e.else : only(e.else)); return;
      }
      throw NO;
    };
    const only = (b) => { if (b.stmts.length !== 1 || b.stmts[0].kind !== 'ExprStmt') throw NO; return b.stmts[0].expr; };
    const block = (b) => b.stmts.forEach(st);
    const st = (n) => {
      switch (n.kind) {
        case 'Let': if (!n.rec || !n.rec.type || !['int', 'float', 'bool'].includes(n.rec.type.k) || (k(n.value) !== n.rec.type.k && !(n.rec.type.k === 'float' && k(n.value) === 'int'))) throw NO; val(n.value); own.add(n.rec); return;
        case 'Assign': {
          const r = n.target.kind === 'Ident' && n.target.rec; if (!r || !own.has(r) || r === s.rec || r.loopVar || !['=', '+=', '-=', '*='].includes(n.op)) throw NO;
          if (r.type.k !== k(n.value) && !(r.type.k === 'float' && k(n.value) === 'int')) throw NO;
          if (r.type.k === 'int' && n.op === '*=' && !whole) throw NO;
          if (n.op !== '=' && r.type.k === 'float' && inLoop) floats++;
          val(n.value); return;
        }
        case 'ExprStmt': { const e = n.expr; if (e.kind !== 'If' || e.bind || e.condFails) throw NO; val(e.cond); block(e.then); if (e.else) { if (e.else.kind === 'If') st({ kind: 'ExprStmt', expr: e.else }); else block(e.else); } return; }
        case 'Break': if (!inLoop) throw NO; return;
        case 'While': {
          if ((n.invariants || []).some((c) => !c.proven) || (n.decreases || []).some((c) => !c.proven)) throw NO;
          loops++; inLoop++; val(n.cond); block(n.body); inLoop--; if (whole && chain(n)) chains++; return;
        }
        case 'For': if (n.iter.kind !== 'Range' || n.byRef || (n.invariants || []).some((c) => !c.proven)) throw NO;
          if (planLanes(n, whole)) throw NO;          // the inner loop is the better one to widen
          val(n.iter.lo); val(n.iter.hi); own.add(n.rec); loops++; inLoop++; block(n.body); inLoop--; if (whole && laneBreaks(n.body.stmts)) chains++; return;
      }
      throw NO;
    };
    let n = 0, size = 0; const start = [];
    for (const x of s.body.stmts) {          // the longest start of the body that only computes
      const o = [...outer], w = [...own], l = loops, f = floats, c = chains, xs = whole ? opened([x], [whole.fn]) : [x];
      try { if (!xs) throw NO; xs.forEach(st); } catch (e) { if (e !== NO) throw e; outer.clear(); o.forEach((r) => outer.add(r)); own.clear(); w.forEach((r) => own.add(r)); loops = l; floats = f; chains = c; inLoop = 0; break; }
      n++; start.push(...xs);
    }
    if (!loops || !(floats || chains)) return null;
    const rest = s.body.stmts.slice(n), used = new Set(); let calls = false, ok = true;
    walk(start, () => { size++; }); walk(rest, () => { size++; });
    walk(rest, (x) => {
      if (x.kind === 'Ident' && own.has(x.rec) && x.rec !== s.rec) used.add(x.rec);
      if (x.kind === 'Assign' && x.target.kind === 'Ident' && (outer.has(x.target.rec) || x.target.rec === s.rec)) ok = false;   // the next round's start would see it
      if (x.kind === 'Call' && !x.callee.builtin) calls = true;
      if (['Lambda', 'Fn', 'Ref', 'Sync', 'Race', 'Spawn', 'Unsafe'].includes(x.kind)) ok = false;
    });
    const same = (e) => { let eq = true; walk(e, (x) => { if (x.kind === 'Ident' && own.has(x.rec)) eq = false; }); return eq; };   // equal in every lane
    if (!ok || size > 1500 || (calls && [...outer].some((r) => r.global))) return null;
    const sets = (r) => { let c = 0; walk(start, (x) => { if (x.kind === 'Assign' && x.target.rec === r) c++; }); return c; };     // how many places set it
    return { start, rest, own, used, same, sets, wants: laneWants(start, used) };
  }
  const BITS = new Set(['&', '|', '^', '<<', '>>', '>>>']), fixed = (e) => e.kind === 'Num' && Number(e.value) >= 1 && Number(e.value) <= 2 ** 30, shifts = (e) => fixed(e) && Number.isInteger(Math.log2(Number(e.value)));      // (dividing by those is only shifting)
  // Does it hang on what the loop works out how long it goes on? Not if it's a counter alone: then LLVM knows as well as anybody how many rounds there are.
  function chain(n) {
    if (laneBreaks(n.body.stmts)) return true; const moved = new Set();
    walk(n.body, (x) => { if (x.kind === 'Assign' && x.target.kind === 'Ident' && !(['+=', '-='].includes(x.op) && x.value.kind === 'Num')) moved.add(x.target.rec); });
    let is = false; walk(n.cond, (x) => { if (x.kind === 'Ident' && moved.has(x.rec)) is = true; }); return is;
  }
  // The same statements, with the code of a function in place of its call wherever such a call is worked out in any case: its parameters get what it's
  // given, then comes what it does, and what it gives back has a name. `within`: the functions that this is in already. Null: there's one that's too much for that.
  // The variables are the function's own: whoever writes these statements keeps them apart from what it does when it's called.
  function opened(stmts, within) {
    const NO = {}, SCALAR = ['int', 'float', 'bool'], out = [];
    const has = (e) => { let is = false; walk(e, (x) => { if (x.kind === 'Call' && !x.callee.builtin) is = true; }); return is; };
    const hoist = (e, pre) => {
      if (!has(e)) return e;
      switch (e.kind) {
        case 'Unary': return { ...e, e: hoist(e.e, pre) };
        case 'Bin': if (e.op === '&&' || e.op === '||') { if (has(e.r)) throw NO; return { ...e, l: hoist(e.l, pre) }; } { const l = hoist(e.l, pre); return { ...e, l, r: hoist(e.r, pre) }; }
        case 'Call': {
          const args = e.args.map((x) => hoist(x, pre)); if (e.callee.builtin) return { ...e, args };
          const r = e.callee.kind === 'Ident' ? e.callee.rec : e.callee.modRec, f = r && r.kind === 'fn' && r.fn, body = f && f.body && f.body.stmts, last = body && body[body.length - 1], v = last && (last.kind === 'Return' ? last.value : last.kind === 'ExprStmt' ? last.expr : null);
          if (!v || within.includes(f) || within.length > 4 || f.body.voidTail || (f.effects || []).some((x) => x !== 'pure') || !SCALAR.includes(f.sig.ret.k) || f.params.some((p) => p.inout || !p.rec || p.rec.inout || p.rec.byRef || !SCALAR.includes(p.type.k)) || [...(f.requires || []), ...(f.ensures || []), ...(f.decreases || [])].some((c) => !c.proven)) throw NO;
          f.params.forEach((p, i) => pre.push({ kind: 'Let', name: p.name, mut: false, value: args[i], rec: p.rec, line: e.line, col: e.col }));
          const own = opened([...body.slice(0, -1), { kind: 'Let', name: f.name, mut: false, value: v, rec: { name: f.name, type: f.sig.ret }, line: e.line, col: e.col }], [...within, f]); if (!own) throw NO;
          pre.push(...own); return { kind: 'Ident', name: f.name, rec: own[own.length - 1].rec, ty: f.sig.ret, line: e.line, col: e.col };
        }
      }
      throw NO;
    };
    const block = (b) => { const l = opened(b.stmts, within); if (!l) throw NO; return { ...b, stmts: l }; }, branch = (e, cond) => ({ ...e, cond, then: block(e.then), else: !e.else ? e.else : e.else.kind === 'If' ? (has(e.else.cond) ? (() => { throw NO; })() : branch(e.else, e.else.cond)) : block(e.else) });
    try {
      for (const n of stmts) {
        const pre = []; if (!has(n)) { out.push(n); continue; }
        if (n.kind === 'Let' || n.kind === 'Assign') { const value = hoist(n.value, pre); out.push(...pre, { ...n, value }); } else if (n.kind === 'ExprStmt' && n.expr.kind === 'If') { const e = branch(n.expr, hoist(n.expr.cond, pre)); out.push(...pre, { ...n, expr: e }); } else if (n.kind === 'While' && !has(n.cond)) out.push({ ...n, body: block(n.body) }); else if (n.kind === 'For' && !has(n.iter)) out.push({ ...n, body: block(n.body) }); else throw NO;
      }
    } catch (e) { if (e !== NO) throw e; return null; }
    return out;
  }
  // Rounds that run side by side take part in a block or not: they've left the loop it's in, or they're in the other half
  // of an `if`. For each block inside `start`: the variables whose values matter where the ones that don't take part go on.
  // Only those must be kept from changing; the others may be worked out for all, which is quicker than choosing.
  function laneWants(start, used) {
    const wants = new Map(), add = (to, from) => { from.forEach((r) => to.add(r)); return to; };
    const reads = (e, to) => { walk(e, (x) => { if (x.kind === 'Ident' && x.rec) to.add(x.rec); }); return to; };
    const keep = (b, set) => { wants.set(b, add(wants.get(b) || new Set(), set)); };
    // What matters before these statements, when `after` does after them, and `out` where a `break` goes.
    const block = (stmts, after, out) => { let w = new Set(after); for (let i = stmts.length - 1; i >= 0; i--) w = one(stmts[i], w, out); return w; };
    const branch = (e, after, out) => {
      const other = !e.else ? after : e.else.kind === 'If' ? branch(e.else, after, out) : block(e.else.stmts, after, out);
      keep(e.then, add(new Set(other), after)); if (e.else && e.else.kind !== 'If') keep(e.else, after);
      return reads(e.cond, add(block(e.then.stmts, after, out), other));
    };
    const one = (n, w, out) => {
      switch (n.kind) {
        case 'Let': w.delete(n.rec); return reads(n.value, w);
        case 'Assign': if (n.op === '=') w.delete(n.target.rec); else w.add(n.target.rec); return reads(n.value, w);
        case 'Break': return new Set(out);
        case 'ExprStmt': return branch(n.expr, w, out);
      }
      const isFor = n.kind === 'For', head = isFor ? new Set(w) : reads(n.cond, new Set(w));      // While, For: until nothing more turns out to matter
      for (let size = -1; head.size !== size;) { size = head.size; const b = block(n.body.stmts, head, w); if (isFor) b.delete(n.rec); add(head, b); }
      keep(n.body, w); return isFor ? reads(n.iter, head) : head;
    };
    block(start, used, new Set()); return wants;
  }
  // Does this statement hold a `break` of the loop around it?
  function laneBreaks(n) {
    if (!n || typeof n !== 'object') return false; if (Array.isArray(n)) return n.some(laneBreaks);
    if (n.kind === 'Break') return true; if (n.kind === 'While' || n.kind === 'For') return false;
    for (const k in n) if (!SKIP.has(k) && laneBreaks(n[k])) return true;
    return false;
  }
  // `while k < b ... { ...; k += 1 }`: that step, if it's the only thing that changes k. It can't overflow: k was below b.
  function laneFreeStep(w) {
    const lt = (c) => (c.kind !== 'Bin' ? null : c.op === '&&' ? lt(c.l) || lt(c.r) : c.op === '<' && c.l.kind === 'Ident' && c.l.ty.k === 'int' && c.r.ty.k === 'int' ? c.l.rec : null), rec = lt(w.cond);
    if (!rec) return null;
    const sets = []; walk(w.body, (x) => { if (x.kind === 'Assign' && x.target.kind === 'Ident' && x.target.rec === rec) sets.push(x); });
    const x = sets[0]; return sets.length === 1 && x.op === '+=' && x.value.kind === 'Num' && Number(x.value.value) === 1 && w.body.stmts.includes(x) ? x : null;
  }
  // ---- looking for a place in a list ----
  // `while a[i] < p { i += 1 }`: where such a loop stops is often a coin toss, and a processor that guesses
  // wrong loses about 20 cycles, more than the loop's own work. So test SCAN places at once, without a branch
  // for each, and count how many hold before the first that doesn't. That reads places the loop as written
  // may never reach, so it's only done while all of them are inside the list; the loop as written does the rest.
  // The condition is one comparison of an element with something that stays the same, and any limits on the
  // counter (`i < n &&`). None of it can fail for those places, change anything or overflow.
  // When the searches keep stopping at the same place, close by, the processor guesses right and the loop as
  // written is quicker: see SCAN_MIXED.
  // Returns null, or { rec: what counts, up, read: the Index node, at: c in a[i + c], op, by: what the element is
  // compared with (null: it's a bool itself), flip: the test is the other way round, not: it must not hold,
  // limits: [{ e, last }]: the counter stays below e (above, when counting down), or may reach it (last) }.
  const SCAN = 4;
  // `i`, `i + 2`, `2 + i` or `i - 2`: how far that is from i (at most 1000). Anything else: null.
  function nearBy(x, rec) {
    const me = (y) => y.kind === 'Ident' && y.rec === rec, near = (y) => y.kind === 'Num' && !!y.ty && y.ty.k === 'int' && Number(y.value) <= 1000;
    if (me(x)) return 0; if (x.kind !== 'Bin') return null;
    if (x.op === '+') return me(x.l) && near(x.r) ? Number(x.r.value) : me(x.r) && near(x.l) ? Number(x.l.value) : null;
    return x.op === '-' && me(x.l) && near(x.r) ? -Number(x.r.value) : null;
  }
  function planScan(s) {
    if ((s.invariants || []).some((c) => !c.proven) || (s.decreases || []).some((c) => !c.proven) || s.body.stmts.length !== 1) return null;
    const a = s.body.stmts[0], k = (e) => e.ty && e.ty.k, one = (e) => e.kind === 'Num' && k(e) === 'int' && Number(e.value) === 1;
    if (a.kind !== 'Assign' || !['+=', '-='].includes(a.op) || !one(a.value) || a.target.kind !== 'Ident') return null;
    const rec = a.target.rec; if (!rec || !rec.type || rec.type.k !== 'int' || rec.global || rec.inout || rec.byRef) return null;
    const NO = {}, up = a.op === '+=', KINDS = ['int', 'float', 'bool'], limits = [], me = (y) => y.kind === 'Ident' && y.rec === rec; let found = null;
    const steady = (e) => KINDS.includes(k(e)) && (e.kind === 'Num' || e.kind === 'Bool' || (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num') || (e.kind === 'Ident' && !!e.rec && e.rec !== rec && !!e.rec.type && e.rec.type.k === k(e)));
    const list = (e) => e.kind === 'Ident' && !!e.rec && k(e) === 'arr';
    // the element, whatever it falls back to: that's only for places outside the list
    const read = (e) => {
      if (e.kind === 'Or') { if (e.l.kind !== 'Index' || !steady(e.r) || k(e.r) !== k(e) || k(e.l) !== k(e)) return null; e = e.l; }
      if (e.kind !== 'Index' || !list(e.obj) || !KINDS.includes(e.obj.ty.of && e.obj.ty.of.k) || e.obj.ty.of.k !== k(e)) return null;
      const at = nearBy(e.idx, rec); return at === null ? null : { read: e, at };
    };
    const TURN = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
    const test = (e) => {
      if (k(e) !== 'bool') throw NO;
      if (e.kind === 'Bin' && e.op === '&&') { test(e.l); test(e.r); return; }
      if (e.kind === 'Bin' && TURN[e.op] && k(e.l) === 'int' && k(e.r) === 'int' && (me(e.l) || me(e.r))) {
        const x = me(e.l) ? e.r : e.l, o = me(e.l) ? e.op : TURN[e.op]; if (me(x) || !(steady(x) || isLen(x)) || o[0] !== (up ? '<' : '>')) throw NO;
        limits.push({ e: x, last: o.length === 2 }); return;
      }
      if (found) throw NO;
      let not = false; while (e.kind === 'Unary' && e.op === '!') { not = !not; e = e.e; }
      const alone = k(e) === 'bool' && read(e); if (alone) { found = { ...alone, op: null, by: null, flip: false, not }; return; }
      if (e.kind !== 'Bin' || !['<', '<=', '>', '>=', '==', '!='].includes(e.op) || k(e.l) !== k(e.r) || (k(e.l) === 'bool' && TURN[e.op])) throw NO;
      const l = read(e.l), r = read(e.r); if (!l === !r) throw NO;
      const by = l ? e.r : e.l; if (!steady(by)) throw NO;
      found = { ...(l || r), op: e.op, by, flip: !l, not };
    };
    try { test(s.cond); } catch (e) { if (e !== NO) throw e; return null; }
    return found && limits.length <= 3 ? { rec, up, ...found, limits } : null;
  }
  // A backend keeps where the last eight searches stopped, two bits each, in 16 bits. All the same (turning the
  // bits round by two changes nothing): the loop as written runs. A search that goes further than SCAN places
  // leaves this in their place, in which no two that follow each other are the same.
  const SCAN_MIXED = 0x1b1b;
  // ---- sharing a list out around a value ----
  // The loop inside quicksort: `i` climbs past the small ones, `j` comes down past the big ones, the two they stop
  // at change places, and so on until they meet. Where each search stops is a coin toss, so most of the time goes
  // to the processor's wrong guesses. So first look at 64 places at each end, without a branch for any: one bit for
  // each place that would stop its search. The first bit on the left goes with the first on the right, the second
  // with the second: those are the swaps the loop as written makes, in the same order. What's left at the end is
  // where both searches would stop, and the loop as written goes on from there.
  // That looks at every place between i and j, so all of them must be inside the list. A limit may stop i at the
  // last of them, though: if j is still there, i's search has found nothing at all, which leaves the loop as written
  // to do it, and if j has gone on, then what's there now stops i anyway.
  //   while i <= j { while a[i] < p { i += 1 }; while a[j] > p { j -= 1 }; if i <= j { swap a[i], a[j]; i += 1; j -= 1 } }
  // or `while true` with a way out once they have met, or with both steps before the searches (Hoare's own way).
  // Returns null, or { i, j, obj: the list, left, right: the comparison that lets i, or j, go on, by: what the
  // elements are compared with, early: both steps come first, limits: [{ e, last, up }]: i (up) or j stays on
  // this side of e, or may reach it (last) }.
  const SPLIT_LEAST = 8;
  function planSplit(s) {
    if (s.kind !== 'While' || (s.invariants || []).some((c) => !c.proven) || (s.decreases || []).some((c) => !c.proven)) return null;
    const TURN = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' }, st = s.body.stmts, is = (e, r) => !!e && e.kind === 'Ident' && !!e.rec && e.rec === r;
    // the two searches, and any steps before them
    const scans = [], steps = []; let at = 0;
    for (; at < st.length && scans.length < 2; at++) {
      if (st[at].kind === 'While') { const p = planScan(st[at]); if (!p || p.at || p.not || !TURN[p.op] || !p.by) return null; scans.push(p); } else steps.push(st[at]);
    }
    if (scans.length < 2 || scans[0].up === scans[1].up) return null;
    const l = scans.find((p) => p.up), r = scans.find((p) => !p.up), i = l.rec, j = r.rec, op = (p) => (p.flip ? TURN[p.op] : p.op), left = op(l), right = op(r);
    if (i === j || l.read.obj.rec !== r.read.obj.rec || left[0] === right[0] || (left.length === 2 && right.length === 2)) return null;      // nothing lets both go on
    const same = (a, b) => (a.kind === 'Unary' && b.kind === 'Unary' && same(a.e, b.e)) || (a.kind === 'Num' && b.kind === 'Num' && a.value === b.value) || (a.kind === 'Ident' && is(b, a.rec) && a.rec !== i && a.rec !== j);
    if (!same(l.by, r.by) || !['int', 'float'].includes(l.read.ty.k)) return null;
    const alias = (e) => e.kind === 'Ident' && !!(e.rec.inout || e.rec.byRef); if ([l.by, ...l.limits.map((x) => x.e), ...r.limits.map((x) => x.e)].some(alias)) return null;      // it could be an element that a swap changes
    // `i <= j`, however it's written: { o, a, b } with i on the left
    const meet = (c) => { if (c.kind !== 'Bin' || !TURN[c.op]) return null; return is(c.l, i) && is(c.r, j) ? c.op : is(c.l, j) && is(c.r, i) ? TURN[c.op] : null; };
    const always = s.cond.kind === 'Bool' && s.cond.value === true; if (!always && meet(s.cond) !== '<=') return null;
    const one = (x, rec, o) => x.kind === 'Assign' && x.op === o && is(x.target, rec) && x.value.kind === 'Num' && x.value.ty.k === 'int' && Number(x.value.value) === 1;
    const both = (xs) => xs.length === 2 && ((one(xs[0], i, '+=') && one(xs[1], j, '-=')) || (one(xs[1], i, '+=') && one(xs[0], j, '-=')));
    // each step comes before its own search, and nothing else does
    const early = steps.length > 0; if (early && !(always && both(steps) && st.indexOf(steps.find((x) => one(x, i, '+='))) < st.findIndex((x) => x.kind === 'While' && planScan(x).up) && st.indexOf(steps.find((x) => one(x, j, '-='))) < st.findIndex((x) => x.kind === 'While' && !planScan(x).up))) return null;
    // `let t = a[x]; a[x] = a[y]; a[y] = t`, where x and y are the two counters, or a call of a function that does just that
    const swaps = (xs, list, x, y) => {
      const el = (e) => { if (e.kind === 'Or') e = e.l; return e.kind === 'Index' && is(e.obj, list) ? (is(e.idx, x) ? x : is(e.idx, y) ? y : null) : null; };
      if (xs.length === 1 && xs[0].kind === 'ExprStmt' && xs[0].expr.kind === 'Call' && list === l.read.obj.rec) {
        const c = xs[0].expr, f = c.callee.kind === 'Ident' && !c.callee.builtin && c.callee.rec && c.callee.rec.kind === 'fn' && c.callee.rec.fn; if (!f || f.params.length !== 3 || c.args.length !== 3 || f.params.some((p) => p.inout) || (f.requires || []).some((q) => !q.proven) || (f.ensures || []).some((q) => !q.proven)) return false;
        const as = (e) => c.args.findIndex((a) => is(a, e)), a = as(list), b = as(x), d = as(y); if (a < 0 || b < 0 || d < 0) return false;
        const ps = f.params.map((p) => p.rec); return swaps(f.body.stmts, ps[a], ps[b], ps[d]);
      }
      const [k, u, v] = xs; if (xs.length !== 3 || k.kind !== 'Let' || !k.rec || !k.rec.type || k.rec.type.k !== l.read.ty.k || k.rec.global) return false;
      const from = el(k.value); if (!from) return false; const to = from === x ? y : x, set = (z, w) => z.kind === 'Assign' && z.op === '=' && z.target.kind === 'Index' && el(z.target) === w;
      return set(u, from) && el(u.value) === to && set(v, to) && is(v.value, k.rec);
    };
    // the rest of a round in which i is still below j
    const rest = (xs) => { const n = early ? 0 : 2; return (early || both(xs.slice(-2))) && swaps(n ? xs.slice(0, -2) : xs, l.read.obj.rec, i, j); };
    const f = st[at] && st[at].kind === 'ExprStmt' && st[at].expr.kind === 'If' ? st[at].expr : null; if (!f || f.bind || f.condFails) return null;
    const o = meet(f.cond), after = st.slice(at + 1);
    if (o === '<=' || (o === '<' && always)) { if (after.length || (f.else && !always) || !rest(f.then.stmts)) return null; }
    else if ((o === '>=' || o === '>') && always) { if (f.else || !rest(after)) return null; }
    else return null;
    const limits = [];
    for (const p of [l, r]) for (const { e, last } of p.limits) { if (is(e, p.up ? j : i)) { if (!last) return null; } else limits.push({ e, last, up: p.up }); }
    return { i, j, obj: l.read.obj, ty: l.read.ty, left, right, by: l.by, early, limits };
  }
  // ---- passing over what's switched off ----
  // `for i in a..b { if on[i] { ...something big... } }`, or the same with a while that counts up by 1: where
  // `on` is a list of bools, eight of them are one 8-byte number, so one test passes over eight rounds that would
  // do nothing. Only when what's inside has a loop or a call in it: LLVM does the simple ones better its own way.
  // (In a packed list, see below, 64 flags are one number, and the simple ones gain too.)
  // Returns null, or { rec: what counts, read: the Index node, not, limit: { e, last } } (see planScan).
  function planSkip(s, packed) {
    const c = counting(s), k = (e) => e.ty && e.ty.k; if (!c || c.st.length !== 1) return null;
    const f = c.st[0].kind === 'ExprStmt' ? c.st[0].expr : c.st[0]; if (f.kind !== 'If' || f.bind || f.else) return null;
    let e = first(f.cond), not = false; while (e.kind === 'Unary' && e.op === '!') { not = !not; e = e.e; }
    if (e.kind !== 'Index' || e.obj.kind !== 'Ident' || !e.obj.rec || k(e.obj) !== 'arr' || k(e) !== 'bool' || e.idx.kind !== 'Ident' || e.idx.rec !== c.rec) return null;
    return packed || e.obj.rec.packed || busy(f.then) ? { rec: c.rec, read: e, not, limit: c.limit } : null;
  }
  // A loop that counts up by one: `for i in a..b { ... }`, or `while i < b { ...; i += 1 }`. Returns null, or
  // { rec: what counts, limit: { e, last } (it stays below e, or may reach it), st: what each round does, step: the `i += 1` }.
  function counting(s) {
    if ((s.invariants || []).some((c) => !c.proven) || (s.decreases || []).some((c) => !c.proven) || s.byRef) return null;
    const st = s.body.stmts, k = (e) => e.ty && e.ty.k;
    if (s.kind === 'For') return s.iter.kind === 'Range' ? { rec: s.rec, limit: { e: s.iter.hi, last: false }, st, step: null } : null;
    const a = st[st.length - 1], c = s.cond; if (!a || a.kind !== 'Assign' || a.op !== '+=' || a.target.kind !== 'Ident' || a.value.kind !== 'Num' || k(a.value) !== 'int' || Number(a.value.value) !== 1) return null;
    const rec = a.target.rec; if (!rec || !rec.type || rec.type.k !== 'int' || rec.global || rec.inout || rec.byRef) return null;
    if (c.kind !== 'Bin' || !['<', '<='].includes(c.op) || c.l.kind !== 'Ident' || c.l.rec !== rec || k(c.r) !== 'int' || !(c.r.kind === 'Num' || (c.r.kind === 'Ident' && c.r.rec && c.r.rec !== rec) || isLen(c.r))) return null;
    return { rec, limit: { e: c.r, last: c.op === '<=' }, st: st.slice(0, -1), step: a };
  }
  const isLen = (e) => e.kind === 'Call' && !!e.callee.builtin && e.callee.name === 'len' && e.args.length === 1 && e.args[0].kind === 'Ident' && !!e.args[0].rec && !!e.args[0].ty && e.args[0].ty.k === 'arr';
  const first = (e) => { while (e.kind === 'Bin' && e.op === '&&') e = e.l; return e; };      // what's looked at first, and alone if it's false
  const busy = (b) => { let big = false; walk(b, (n) => { if (n.kind === 'For' || n.kind === 'While' || n.kind === 'Call') big = true; }); return big; };
  // ---- every so-manieth round ----
  // `for i in a..b { if i % 1000 == 0 { ... } }`, or the same with a while that counts up by 1: one round in a thousand does
  // something, and all the others do is work out a remainder. So go from each one that does something straight to the next.
  // `i % 1000 == 7` never holds below 0 (there % gives a number below 0 or 0), and `i & 7 == 5` goes on below it as above.
  // Returns null, or { rec: what counts, by: 1000, at: the remainder, up: only numbers from 0 up will do, body: what's left
  // to do in a round that counts, limit: { e, last }, step } (see `counting`).
  const EVERY_MOST = 2 ** 31;
  function planEvery(s) {
    const c = counting(s), k = (e) => e.ty && e.ty.k, int = (e) => (e.kind === 'Num' && k(e) === 'int' ? Number(e.value) : NaN), me = (e) => e.kind === 'Ident' && e.rec === c.rec;
    if (!c || c.st.length !== 1) return null;
    const f = c.st[0].kind === 'ExprStmt' ? c.st[0].expr : c.st[0]; if (f.kind !== 'If' || f.bind || f.else) return null;
    const e = first(f.cond); if (e.kind !== 'Bin' || !['==', '!='].includes(e.op) || k(e.l) !== 'int' || k(e.r) !== 'int') return null;
    const m = e.l.kind === 'Bin' ? e.l : e.r; let at = int(m === e.l ? e.r : e.l), by = NaN; if (m.kind !== 'Bin') return null;
    if (m.op === '%' && me(m.l)) by = int(m.r); else if (m.op === '&' && (me(m.l) || me(m.r))) by = int(me(m.l) ? m.r : m.l) + 1;
    if (!(by >= 2 && by <= EVERY_MOST && at >= 0 && at < by) || (m.op === '&' && !twos(by))) return null;
    if (e.op === '!=') { if (by !== 2 || at !== 0) return null; at = 1; }      // odd, below 0 too
    const up = m.op === '%' && at > 0 && e.op === '==';
    // the condition without its first part: that holds in every round that counts
    const rest = (x) => (x === e ? null : (() => { const l = rest(x.l); return l ? { ...x, l } : x.r; })()), left = rest(f.cond);
    return { ...c, by, at, up, body: left ? { ...f.then, stmts: [{ kind: 'ExprStmt', line: f.line, expr: { ...f, cond: left } }] } : f.then };
  }
  const twos = (n) => Number.isInteger(Math.log2(n)) && 2 ** Math.log2(n) === n;
  // Where the first round that counts is, from v up (0 or more): a BigInt, in and out.
  const everyFrom = ({ by, at }, v) => { const b = BigInt(by); return v + (((BigInt(at) - v) % b) + b) % b; };
  // ---- asking for one thing, and leaving ----
  // `for i in 1..n { if a[i - 1] > a[i] { return false } }`, `for x in xs { if x == y { return true } }`: a loop that does nothing
  // but ask the same about every place, and leaves at the first that says yes. Is it in order, is it in there, are these two
  // the same? Several places can be asked at once, as long as all of them are inside the lists: asking changes
  // nothing, so the lists and where the loop ends stay as they are until it leaves (and no `continue` brings it back after
  // that). The loop as written does the first FIND_AFTER rounds (often that's all of it), then all that are left are
  // asked together if there are at least FIND_LEAST, and it goes on from the first that says yes.
  // Returns null, or { rec: what counts (null in `for x in xs`), limit: { e, last }, lists, same, ask, bits }:
  //   lists  { node: the list (null: the one that the loop goes over), low, high: how far from the counter it's read }
  //   same   { e, t }: what stays the same while the loop runs, to be used as an 'int', a 'float' or a 'bool'
  //   ask    the question. Values: ['el', list, how far from its low], ['same', n], and worked out from those, floats only,
  //          ['+', a, b], ['-', ..], ['*', ..], ['/', ..], ['neg', a], ['abs', a], ['sqrt', a]. Questions: ['<', 'int' or 'float', a, b]
  //          and the other comparisons, ['bit', list, how far], ['flag', n], ['!', q], ['&&', p, q], ['||', p, q], ['^', p, q]
  //   bits   the lists are of bools, a byte each; otherwise of ints or floats, 8 bytes each
  const FIND_AFTER = 8, FIND_LEAST = 24;
  const goesOn = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(goesOn) : n.kind === 'Continue' || (n.kind !== 'While' && n.kind !== 'For' && Object.keys(n).some((key) => !SKIP.has(key) && goesOn(n[key]))));
  function planFind(s) {
    const over = s.kind === 'For' && s.iter.kind !== 'Range', k = (e) => e.ty && e.ty.k, KINDS = ['int', 'float', 'bool'];
    if (over && (s.byRef || (s.invariants || []).some((c) => !c.proven) || k(s.iter) !== 'arr' || !s.rec.type || (s.iter.kind === 'Ident' && s.iter.rec && s.iter.rec.packed))) return null;
    const c = over ? { rec: null, limit: null, st: s.body.stmts } : counting(s); if (!c || !c.st.length) return null;
    const NO = {}, lists = [], same = []; let size = 0, bits = null;
    const list = (rec, node, of, at) => {
      if (!KINDS.includes(of) || (bits !== null && bits !== (of === 'bool'))) throw NO; bits = of === 'bool';
      let n = lists.findIndex((l) => l.rec === rec); if (n < 0) n = lists.push({ rec, node, low: at, high: at }) - 1;
      lists[n].low = Math.min(lists[n].low, at); lists[n].high = Math.max(lists[n].high, at); return n;
    };
    // a place near the counter: [list, how far], or null. (What it falls back to is only for places outside the list.)
    const place = (e) => {
      if (over && e.kind === 'Ident' && e.rec === s.rec) return [list(null, null, k(e), 0), 0];
      if (e.kind === 'Or' && e.l.kind === 'Index' && k(e.l) === k(e)) e = e.l;
      if (over || e.kind !== 'Index' || e.obj.kind !== 'Ident' || !e.obj.rec || k(e.obj) !== 'arr' || !e.obj.ty.of || e.obj.ty.of.k !== k(e) || e.obj.rec.packed) return null;
      const at = nearBy(e.idx, c.rec); return at === null ? null : [list(e.obj.rec, e.obj, k(e), at), at];
    };
    const steady = (e, t) => {
      const v = e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num' ? e.e : e, mine = e.kind === 'Ident' && !!e.rec && !e.rec.kind && e.rec !== c.rec && e.rec !== s.rec && !!e.rec.type && e.rec.type.k === k(e);
      if (!KINDS.includes(k(e)) || (k(e) !== t && !(t === 'float' && k(e) === 'int')) || !(v.kind === 'Num' || e.kind === 'Bool' || e.constPI || mine || isLen(e))) throw NO;
      const key = mine ? e.rec : e; let n = same.findIndex((x) => x.key === key && x.t === t); if (n < 0) n = same.push({ e, t, key }) - 1; return n;
    };
    const value = (e, t) => {
      if (++size > 24) throw NO;
      const p = place(e); if (p) { if (k(e) !== t) throw NO; return ['el', ...p]; }
      if (k(e) === 'float' && e.kind === 'Unary' && e.op === '-' && e.e.kind !== 'Num') return ['neg', value(e.e, t)];
      if (k(e) === 'float' && e.kind === 'Bin' && ['+', '-', '*', '/'].includes(e.op) && !e.idiv && !e.dyndiv) return [e.op, value(e.l, t), value(e.r, t)];
      if (e.kind === 'Call' && e.callee.builtin && ['abs', 'sqrt'].includes(e.callee.name) && e.args.length === 1 && k(e.args[0]) === 'float') return [e.callee.name, value(e.args[0], t)];
      return ['same', steady(e, t)];
    };
    const ask = (e) => {
      if (k(e) !== 'bool' || ++size > 24) throw NO;
      if (e.kind === 'Unary' && e.op === '!') return ['!', ask(e.e)];
      if (e.kind === 'Bin' && (e.op === '&&' || e.op === '||')) return [e.op, ask(e.l), ask(e.r)];
      if (e.kind === 'Bin' && ['==', '!='].includes(e.op) && k(e.l) === 'bool' && k(e.r) === 'bool') { const x = ['^', ask(e.l), ask(e.r)]; return e.op === '!=' ? x : ['!', x]; }
      if (e.kind === 'Bin' && ['==', '!=', '<', '<=', '>', '>='].includes(e.op)) {
        const t = [k(e.l), k(e.r)].includes('float') ? 'float' : 'int'; return [e.op, t, value(e.l, t), value(e.r, t)];
      }
      const p = place(e); return p ? ['bit', ...p] : ['flag', steady(e, 'bool')];
    };
    const whole = (x) => {          // an `if` that leaves, perhaps inside another
      const f = x.kind === 'ExprStmt' ? x.expr : x; if (f.kind !== 'If' || f.bind || f.else || !f.then.stmts.length || goesOn(f.then)) throw NO;
      const q = ask(f.cond), last = f.then.stmts[f.then.stmts.length - 1]; if (['Return', 'Fail', 'Break'].includes(last.kind)) return q;
      if (f.then.stmts.length !== 1) throw NO; return ['&&', q, whole(last)];
    };
    let q; try { q = c.st.map(whole).reduce((a, b) => ['||', a, b]); } catch (e) { if (e !== NO) throw e; return null; }
    if (!lists.length || lists.length > 4 || same.length > 8) return null;
    const near = (x) => (!Array.isArray(x) ? x : x[0] === 'el' || x[0] === 'bit' ? [x[0], x[1], x[2] - lists[x[1]].low] : x.map(near));
    return { rec: c.rec, limit: c.limit, lists, same, ask: near(q), bits };
  }
  // ---- flags kept as bits ----
  // A sieve: a list of bools that one function makes and nobody else ever sees, where an inner loop switches every
  // so-manieth one. Such a list is "packed": 64 flags to a word instead of one to a byte. It takes an eighth of the
  // memory, so that a long one fits the processor's cache; a word of flags that are off is passed over with one
  // test (planSkip); and every 2nd, 3rd, ... flag is switched a word at a time (planFill).
  // `while j < n { on[j] = false; j += step }`. Returns null, or { rec: j, obj: the list, on: true or false, step, limit: { e, last } }.
  const FILL_LEAST = 16;        // steps that have to fit, or the loop as written does it all
  function planFill(s) {
    if (s.kind !== 'While' || s.body.stmts.length !== 2 || (s.invariants || []).some((c) => !c.proven) || (s.decreases || []).some((c) => !c.proven)) return null;
    const [a, b] = s.body.stmts, c = s.cond, k = (e) => e.ty && e.ty.k;
    if (a.kind !== 'Assign' || a.op !== '=' || a.target.kind !== 'Index' || a.target.obj.kind !== 'Ident' || !a.target.obj.rec || k(a.target.obj) !== 'arr' || a.target.obj.ty.of.k !== 'bool' || a.value.kind !== 'Bool' || a.target.idx.kind !== 'Ident') return null;
    const rec = a.target.idx.rec, me = (e) => e.kind === 'Ident' && e.rec === rec; if (!rec || !rec.type || rec.type.k !== 'int' || rec.global || rec.inout || rec.byRef) return null;
    // stays the same while the loop runs, and can do nothing but overflow
    const steady = (e) => k(e) === 'int' && (e.kind === 'Num' || (e.kind === 'Ident' && !!e.rec && !me(e) && !!e.rec.type) || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && steady(e.l) && steady(e.r)) || (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident' && k(e.args[0]) === 'arr'));
    if (b.kind !== 'Assign' || b.op !== '+=' || !me(b.target) || !steady(b.value) || c.kind !== 'Bin' || !['<', '<='].includes(c.op) || !me(c.l) || !steady(c.r)) return null;
    return { rec, obj: a.target.obj, on: a.value.value === true, step: b.value, limit: { e: c.r, last: c.op === '<=' } };
  }
  // `for x in on { if x { ... } }`: only the rounds where x is on do something (or off, with `not`).
  function planOver(s) {
    if (s.byRef || s.iter.kind !== 'Ident' || s.body.stmts.length !== 1 || (s.invariants || []).some((c) => !c.proven)) return null;
    const st = s.body.stmts[0], f = st.kind === 'ExprStmt' ? st.expr : st; if (f.kind !== 'If' || f.bind || f.else) return null;
    let e = first(f.cond), not = false; while (e.kind === 'Unary' && e.op === '!') { not = !not; e = e.e; }
    return e.kind === 'Ident' && e.rec === s.rec ? { not } : null;
  }
  // Marks a function's packed lists (rec.packed), once. A backend then keeps such a list as one of ints, and its
  // length in a variable of its own. What it takes:
  //   - it's made by `let on = array(n, true)`, and every other mention is `on[i]`, `on[i] = v`, `len(on)` or `for x in on`,
  //     none of them in a contract or in a function inside this one. Or it's what the function returns, in the end:
  //     then the flags are written out into an ordinary list there (such a mention gets `opened`);
  //   - no write is in a failure context opened after it was made, so nothing about it ever has to be undone;
  //   - some loop inside another one is a planFill; and any loop that only goes over it place by place is one of the
  //     kinds that are quick with bits, because with a byte each those run many at a time.
  function planPacked(f) {
    if (f.packedDone) return; Object.defineProperty(f, 'packedDone', { value: true, enumerable: false });
    const lists = new Map(), drop = (rec) => { const l = lists.get(rec); if (l) l.no = true; }, k = (e) => e.ty && e.ty.k;
    const mine = (e) => e.kind === 'Ident' && !!e.rec && lists.has(e.rec) && !e.rec.global;
    const isBuiltin = (e, name) => e.kind === 'Call' && e.callee.kind === 'Ident' && !!e.callee.builtin && e.callee.name === name;
    const end = f.body.stmts[f.body.stmts.length - 1], outs = new Set(end && end.kind === 'ExprStmt' ? [end.expr] : []);
    // at: { fn, ctx: the innermost failure context, loop: the innermost loop, bare: this isn't worth reading, only a reason to drop }
    const go = (n, at) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) go(x, at); return; }
      const use = (rec, node, write, loop = at.loop) => { const l = lists.get(rec); if (at.bare || l.fn !== at.fn || (write && l.ctx !== at.ctx)) l.no = true; else l.uses.push({ node, write, loop }); };
      const rest = (o, at2, ...not) => { for (const key in o) if (!SKIP.has(key) && !not.includes(key)) go(o[key], at2); }, inner = { ...at, ctx: n };
      switch (n.kind) {
        case 'Let':
          if (n.rec && !n.rec.global && n.rec.type && n.rec.type.k === 'arr' && n.rec.type.of.k === 'bool' && isBuiltin(n.value, 'array') && k(n.value) === 'arr' && n.value.ty.of.k === 'bool') { go(n.value.args, at); lists.set(n.rec, { fn: at.fn, ctx: at.ctx, uses: [], opens: [], fill: false, no: at.bare }); return; }
          break;
        case 'Ident': if (mine(n)) { if (outs.has(n) && !at.bare && lists.get(n.rec).fn === at.fn && at.fn === f) lists.get(n.rec).opens.push(n); else drop(n.rec); } return;
        case 'Return': if (n.value) { outs.add(n.value); go(n.value, at); } return;
        case 'Index': if (mine(n.obj)) { use(n.obj.rec, n, false); go(n.idx, at); return; } break;
        case 'Assign': if (n.target.kind === 'Index' && mine(n.target.obj)) { if (n.op !== '=') drop(n.target.obj.rec); use(n.target.obj.rec, n.target, true); go(n.target.idx, at); go(n.value, at); return; } break;
        case 'Call': if (isBuiltin(n, 'len') && mine(n.args[0])) { if (at.bare || lists.get(n.args[0].rec).fn !== at.fn) drop(n.args[0].rec); return; } break;
        case 'While': case 'For': {
          for (const c of [...(n.invariants || []), ...(n.decreases || [])]) if (!c.proven) go(c.expr, { ...at, bare: true });
          const p = planFill(n), l = p && lists.get(p.obj.rec); if (l && at.loop && p.step.kind !== 'Num') l.fill = true;
          if (n.kind === 'For') { if (mine(n.iter) && !n.byRef) use(n.iter.rec, n.iter, false, n); else go(n.iter, at); } go(n.kind === 'While' ? [n.cond, n.body] : n.body, { ...at, loop: n }); return;
        }
        case 'Assert': if (!n.clause.proven) go(n.clause.expr, { ...at, bare: true }); return;
        case 'Or': go(n.l, inner); go(n.r, at); return;
        case 'If': go(n.cond, n.bind || n.condFails ? inner : at); go(n.then, at); go(n.else, at); return;
        case 'Try': rest(n, inner); return;
        case 'Fn': case 'Lambda': case 'Spawn': case 'Race': case 'Sync': rest(n, { fn: n, ctx: n, loop: null, bare: at.bare }); return;
      }
      rest(n, at);
    };
    go(f.body, { fn: f, ctx: null, loop: null, bare: false });
    // how far an index moves when `v` goes up by one: 0, 1, -1, or something else (2)
    const moves = (e, v) => {
      if (e.kind === 'Ident') return e.rec === v ? 1 : 0;
      if (e.kind === 'Bin' && (e.op === '+' || e.op === '-')) { const a = moves(e.l, v), b = moves(e.r, v); return Math.abs(a) === 2 || Math.abs(b) === 2 ? 2 : e.op === '+' ? a + b : a - b; }
      let has = false; walk(e, (x) => { if (x.kind === 'Ident' && x.rec === v) has = true; }); return has ? 2 : 0;
    };
    const LIGHT = ['len', 'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'int', 'float'], one = (e) => e.kind === 'Num' && Number(e.value) === 1;
    const quick = (rec, { node, write, loop }) => {
      if (!loop) return true;
      let big = false; const by1 = loop.kind === 'For' && loop.iter.kind === 'Range' ? [loop.rec] : [];
      walk(loop.body, (x) => {
        if (x.kind === 'For' || x.kind === 'While' || (x.kind === 'Call' && !LIGHT.some((b) => isBuiltin(x, b)))) big = true;
        if (x.kind === 'Assign' && x.target.kind === 'Ident' && (x.op === '=' ? x.value.kind === 'Bin' && (one(x.value.l) || one(x.value.r)) : one(x.value))) by1.push(x.target.rec);
      });
      if (big || (node.kind === 'Index' && !by1.some((v) => Math.abs(moves(node.idx, v)) === 1))) return true;
      if (node.kind === 'Ident') return !!planOver(loop);
      const a = planSkip(loop, true); if (a && a.read.obj.rec === rec) return true;       // (nothing else in there runs while it's off)
      if (write) return !!planFill(loop);
      const b = loop.kind === 'While' && planScan(loop); return !!(b && b.read === node && b.up && !b.at && !b.by);
    };
    for (const [rec, l] of lists) if (!l.no && l.fill && l.uses.every((u) => quick(rec, u))) { rec.packed = true; for (const n of l.opens) n.opened = true; }
  }
  // ---- two rounds at once in a float loop over lists ----
  // `for j in a..b { ...; v[j] = v[j] + dx * m[i]; v[i] = v[i] - dx * m[j] }`: an innermost loop that does float
  // arithmetic on places that move along with the counter. Two of its rounds go into one vector. What stays the
  // same is read once, and a place or variable that every round adds something to (or takes something from) is
  // kept at hand and still added to one round after the other, so that the answer is the same to the last bit.
  //   ok(rec)  this variable's value is at hand and nothing else can change it
  //   exact(e) this sum of whole numbers can't overflow
  // Returns null, or:
  //   body     the statements: { let, value }, { place, value } (a list's place that moves), { sum, terms }, { index } (a `let` with a whole
  //            number: with `still`, one that has to be worked out before the rounds; the others are only part of places)
  //   places   every place read or written, by key: { rec, node, terms: [{ e, minus }], moves, sum }
  //   apart    pairs of variables whose lists must not be the same one
  //   clear    pairs of places, [stays, moves], which must never be the same place while the loop runs
  //   least    getting ready pays off from this many rounds
  //   still(e), key(e)  a value that's the same in every round, and a name for it; place(e)  the place an index stands for
  const bare = (e) => (e.kind === 'Or' && e.l.kind === 'Index' ? e.l : e);       // `xs[i] or 0.0`, where the place is there: whoever uses this has seen to that
  function planPairs(s, ok, exact = () => false) {
    if (s.kind !== 'For' || s.iter.kind !== 'Range' || s.byRef || (s.invariants || []).length || s.body.stmts.length > 40) return null;
    const NO = {}, k = (e) => e.ty && e.ty.k, own = new Set(), firm = new Set(), moving = new Map(), changed = new Set(), ids = new Map(), places = new Map(), seen = new Map(), out = [];
    let work = 0, heavy = 0, stores = 0;
    const id = (r) => { if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); };
    walk(s.body, (n) => { if (n.kind === 'Assign' && n.target.kind === 'Ident') changed.add(n.target.rec); });
    const constant = (e) => e.kind === 'Num' || (e.kind === 'Ident' && !!(e.constPI || e.constInt));
    const fixed = (e) => e.kind === 'Ident' && !!e.rec && e.rec !== s.rec && !own.has(e.rec) && !changed.has(e.rec) && !!e.rec.type && e.rec.type.k === k(e) && ok(e.rec);
    const stillInt = (e) => k(e) === 'int' && (constant(e) || fixed(e) || (e.kind === 'Ident' && firm.has(e.rec)) || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && stillInt(e.l) && stillInt(e.r)));
    const key = (e) => {
      e = bare(e); switch (e.kind) {
        case 'Num': return k(e)[0] + e.value; case 'Ident': return e.rec ? 'v' + id(e.rec) : 'c:' + e.name; case 'Unary': return `(${e.op}${key(e.e)})`; case 'Bin': return `(${key(e.l)}${e.op}${key(e.r)})`;
        case 'Call': return `${e.callee.name}(${key(e.args[0])})`; case 'Index': return `${key(e.obj)}[${key(e.idx)}]`;
      }
      throw NO;
    };
    // the counter plus or minus things that stay the same
    const along = (e) => {
      if (e.kind === 'Ident') return e.rec === s.rec ? [] : moving.has(e.rec) ? along(moving.get(e.rec)) : null;
      if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-')) return null;
      const l = along(e.l); if (l) return stillInt(e.r) ? [...l, { e: e.r, minus: e.op === '-' }] : null;
      const r = e.op === '+' && along(e.r); return r && stillInt(e.l) ? [...r, { e: e.l, minus: false }] : null;
    };
    const place = (e) => {
      if (seen.has(e)) return seen.get(e);
      if (e.obj.kind !== 'Ident' || !e.obj.rec || k(e.obj) !== 'arr' || k(e) !== 'float' || !e.obj.ty.of || e.obj.ty.of.k !== 'float' || changed.has(e.obj.rec) || !ok(e.obj.rec)) throw NO;
      const steps = along(e.idx); if (!steps && !stillInt(e.idx)) throw NO;
      const name = `${id(e.obj.rec)}${steps ? '~' + steps.map((x) => (x.minus ? '-' : '+') + key(x.e)).join('') : '=' + key(e.idx)}`;
      if (!places.has(name)) places.set(name, { rec: e.obj.rec, node: e, terms: steps || [], moves: !!steps, reads: 0, written: false, sum: false, nodes: [] });
      const p = places.get(name); p.nodes.push(e); seen.set(e, p); return p;
    };
    const still = (e) => {
      e = bare(e); if (constant(e) || fixed(e) || stillInt(e)) return true;
      if (k(e) !== 'float') return false;
      if (e.kind === 'Unary') return e.op === '-' && still(e.e);
      if (e.kind === 'Bin') return ['+', '-', '*', '/'].includes(e.op) && !e.idiv && !e.dyndiv && still(e.l) && still(e.r);
      if (e.kind === 'Call') return e.callee.builtin && ['sqrt', 'abs', 'float'].includes(e.callee.name) && still(e.args[0]);
      return e.kind === 'Index' && !place(e).moves;
    };
    const val = (e) => {
      e = bare(e); if (k(e) === 'int') { if (!(e.kind === 'Ident' && e.rec === s.rec) && !stillInt(e)) throw NO; return; }   // the counter itself, as a float
      if (k(e) !== 'float') throw NO;
      if (constant(e) || fixed(e)) return;
      switch (e.kind) {
        case 'Ident': if (!own.has(e.rec)) throw NO; return;
        case 'Unary': if (e.op !== '-') throw NO; val(e.e); return;
        case 'Bin': if (!['+', '-', '*', '/'].includes(e.op) || e.idiv || e.dyndiv) throw NO; val(e.l); val(e.r); if (!still(e)) { work++; if (e.op === '/') heavy++; } return;
        case 'Call': if (!e.callee.builtin || e.args.length !== 1 || !(e.callee.name === 'float' || (['sqrt', 'abs'].includes(e.callee.name) && k(e.args[0]) === 'float'))) throw NO; val(e.args[0]); if (e.callee.name === 'sqrt' && !still(e)) heavy++; return;
        case 'Index': place(e).reads++; return;
      }
      throw NO;
    };
    // `x = x + a - b`: what's added and taken away, in order; null if it isn't that
    const added = (e, me) => {
      const terms = []; while (!me(e = bare(e))) { if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-') || k(e) !== 'float') return null; terms.unshift({ e: e.r, minus: e.op === '-' }); e = e.l; }
      return terms.length ? terms : null;
    };
    const sums = new Set(), uses = new Map(); walk(s.body, (n) => { if (n.kind === 'Ident') uses.set(n.rec, (uses.get(n.rec) || 0) + 1); });
    const sums2 = (e) => e.kind !== 'Bin' || (exact(e) && sums2(e.l) && sums2(e.r));
    const st = (n) => {
      if (n.kind === 'Let' && n.rec && n.rec.type && n.rec.type.k === 'int' && !n.rec.global && !changed.has(n.rec)) {      // part of a place
        const calm = stillInt(n.value); if (calm) firm.add(n.rec); else if (along(n.value) && sums2(n.value)) moving.set(n.rec, n.value); else throw NO;
        own.add(n.rec); out.push({ index: n, still: calm }); return;
      }
      if (n.kind === 'Let') { if (!n.rec || !n.rec.type || n.rec.type.k !== 'float' || n.rec.global) throw NO; val(n.value); own.add(n.rec); out.push({ let: n.rec, value: n.value }); return; }
      if (n.kind !== 'Assign' || !['=', '+=', '-=', '*=', '/='].includes(n.op)) throw NO;
      const g = n.target, op = n.op === '=' ? null : n.op[0];
      if (g.kind === 'Ident') {
        if (own.has(g.rec)) { val(n.value); if (op) work++; if (op === '/') heavy++; out.push({ let: g.rec, op, value: n.value }); return; }
        const terms = op === '+' || op === '-' ? [{ e: n.value, minus: op === '-' }] : op ? null : added(n.value, (e) => e.kind === 'Ident' && e.rec === g.rec);
        if (!terms || !g.rec || !g.rec.type || g.rec.type.k !== 'float' || g.rec.global || !ok(g.rec) || sums.has(g.rec) || uses.get(g.rec) !== (op ? 1 : 2)) throw NO;
        sums.add(g.rec); terms.forEach((t) => val(t.e)); work += terms.length; out.push({ sum: g.rec, terms }); return;
      }
      if (g.kind !== 'Index') throw NO;
      const p = place(g);
      if (p.moves) { val(n.value); if (op) { work++; p.reads++; } p.written = true; stores++; out.push({ place: p, op, value: n.value }); return; }
      const terms = op === '+' || op === '-' ? [{ e: n.value, minus: op === '-' }] : op ? null : added(n.value, (e) => e.kind === 'Index' && e.obj.kind === 'Ident' && !!e.obj.rec && k(e) === 'float' && place(e) === p);
      if (!terms || p.sum) throw NO;
      p.sum = p.written = true; terms.forEach((t) => val(t.e)); work += terms.length; out.push({ sum: p, terms });
    };
    try { s.body.stmts.forEach(st); } catch (e) { if (e !== NO) throw e; return null; }
    if (!stores && !heavy && work < 5) return null;           // too little to do for it to be worth it
    const all = [...places.values()], apart = new Map(), clear = [];
    for (const p of all) if (p.written) {
      if (p.sum && p.reads) return null;                      // someone wants to know what it is halfway
      for (const q of all) {
        if (q === p) continue;
        if (q.rec !== p.rec) { const [a, b] = [p.rec, q.rec].sort((x, y) => id(x) - id(y)); apart.set(`${id(a)} ${id(b)}`, [a, b]); }
        else if (p.moves === q.moves) return null;            // two names for what may be one place
        else if (!(q.written && q.moves)) clear.push(p.moves ? [q, p] : [p, q]);
      }
    }
    return { body: out, places: all, apart: [...apart.values()], clear, least: heavy ? 2 : 5, still, key, place };
  }
  Object.assign(V, { planPairs, bare, planSkip, planEvery, everyFrom, planFind, FIND_AFTER, FIND_LEAST, planOver, planFill, planPacked, FILL_LEAST, planLanes, laneBreaks, laneFreeStep, laneWalk: walk, planScan, planSplit, SPLIT_LEAST, SCAN, SCAN_MIXED });
})(globalThis.Sprout = globalThis.Sprout || {});
