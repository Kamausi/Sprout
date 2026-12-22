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
  function planLanes(s) {
    if (s.iter.kind !== 'Range' || s.byRef || (s.invariants || []).length) return null;
    const NO = {}, own = new Set([s.rec]), outer = new Set(); let loops = 0, floats = 0, inLoop = 0;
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
          if (f ? !['+', '-', '*', '/'].includes(e.op) || e.idiv || e.dyndiv : !['+', '-'].includes(e.op) && !(e.op === '*' && !inLoop)) throw NO;
          if (f && inLoop) floats++;
          return;
        }
        case 'Call': { const c = e.callee; if (!c.builtin || e.args.length !== 1 || !(c.name === 'float' || ((c.name === 'sqrt' || c.name === 'abs') && k(e.args[0]) === 'float'))) throw NO; val(e.args[0]); return; }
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
          if (r.type.k === 'int' && n.op === '*=') throw NO;
          if (n.op !== '=' && r.type.k === 'float' && inLoop) floats++;
          val(n.value); return;
        }
        case 'ExprStmt': { const e = n.expr; if (e.kind !== 'If' || e.bind || e.condFails) throw NO; val(e.cond); block(e.then); if (e.else) { if (e.else.kind === 'If') st({ kind: 'ExprStmt', expr: e.else }); else block(e.else); } return; }
        case 'Break': if (!inLoop) throw NO; return;
        case 'While': {
          if ((n.invariants || []).some((c) => !c.proven) || (n.decreases || []).some((c) => !c.proven)) throw NO;
          // it must be plain that every round moves something: some counter stepped by a constant, always
          const step = n.body.stmts.find((x) => x.kind === 'Assign' && ['+=', '-='].includes(x.op) && x.target.kind === 'Ident' && x.value.kind === 'Num' && k(x.value) === 'int' && Number(x.value.value) !== 0);
          if (!step) throw NO; let sets = 0; walk(n.body, (x) => { if (x.kind === 'Assign' && x.target.kind === 'Ident' && x.target.rec === step.target.rec) sets++; }); if (sets !== 1) throw NO;
          loops++; inLoop++; val(n.cond); block(n.body); inLoop--; return;
        }
        case 'For': if (n.iter.kind !== 'Range' || n.byRef || (n.invariants || []).some((c) => !c.proven)) throw NO;
          if (planLanes(n)) throw NO;                 // the inner loop is the better one to widen
          val(n.iter.lo); val(n.iter.hi); own.add(n.rec); loops++; inLoop++; block(n.body); inLoop--; return;
      }
      throw NO;
    };
    let n = 0, size = 0;
    for (const x of s.body.stmts) {          // the longest start of the body that only computes
      const o = [...outer], w = [...own], l = loops, f = floats;
      try { st(x); } catch (e) { if (e !== NO) throw e; outer.clear(); o.forEach((r) => outer.add(r)); own.clear(); w.forEach((r) => own.add(r)); loops = l; floats = f; inLoop = 0; break; }
      n++;
    }
    if (!loops || !floats) return null;
    const rest = s.body.stmts.slice(n), used = new Set(); let calls = false, ok = true;
    walk(s.body, () => { size++; });
    walk(rest, (x) => {
      if (x.kind === 'Ident' && own.has(x.rec) && x.rec !== s.rec) used.add(x.rec);
      if (x.kind === 'Assign' && x.target.kind === 'Ident' && (outer.has(x.target.rec) || x.target.rec === s.rec)) ok = false;   // the next round's start would see it
      if (x.kind === 'Call' && !x.callee.builtin) calls = true;
      if (['Lambda', 'Fn', 'Ref', 'Sync', 'Race', 'Spawn', 'Unsafe'].includes(x.kind)) ok = false;
    });
    const same = (e) => { let eq = true; walk(e, (x) => { if (x.kind === 'Ident' && own.has(x.rec)) eq = false; }); return eq; };   // equal in every lane
    if (!ok || size > 1500 || (calls && [...outer].some((r) => r.global))) return null;
    return { start: s.body.stmts.slice(0, n), rest, own, used, same };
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
  Object.assign(V, { planLanes, laneBreaks, laneFreeStep, laneWalk: walk });
})(globalThis.Sprout = globalThis.Sprout || {});
