// Sprout: variables of which only the lowest 32 bits ever count, however large they get, as in every hash:
//
//   let n = wrap_mul(x, 1274126177)
//   n ^ (n >>> 16)
//
// A product like that can have 64 bits. A number in JavaScript holds 53 of them, so WebAssembly would have to hand the call over to JavaScript each time (or,
// for a program whose data stays in WebAssembly's memory, to stop). But nobody looks at more than 32 bits of n. So while the backends are at work, such a
// variable is given `wrap_mul(x, 1274126177) | 0`, and everything that's known about small numbers does the rest. JavaScript, the prover and the editor see
// the program as written.
//   V.withBits(prog, f)   f(), while those variables hold their lowest 32 bits alone
(function (V) {
  'use strict';
  const SHARED = new Set(['ty', 'type', 'sig', 'fn', 'scope', 'module', 'modRec', 'refs', 'rec', 'recs', 'stuck', 'later']), BITS = new Set(['&', '|', '^', '<<', '>>', '>>>']), WRAPS = new Set(['wrap_add', 'wrap_sub', 'wrap_mul']);
  const wraps = (e) => !!e && e.kind === 'Call' && !!e.callee.builtin && WRAPS.has(e.callee.name), isInt = (e) => !!e && !!e.ty && e.ty.k === 'int';
  // [node, its value as written, what it's given instead]
  function plan(prog) {
    const given = [], mine = new Set(), bodies = [prog.body], used = new Map();      // given: every `let` and `=` with a sum that wraps round. mine: the variables in question
    const each = (n, go) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) each(x, go); return; } if (n.kind) go(n); for (const k in n) if (!SHARED.has(k)) each(n[k], go); };
    for (const body of bodies) each(body, (n) => {
      if (n.kind === 'Import' && n.module && !bodies.includes(n.module.body)) bodies.push(n.module.body);
      const r = n.kind === 'Let' ? n.rec : n.kind === 'Assign' && n.op === '=' && n.target.kind === 'Ident' ? n.target.rec : null; if (!r || r.kind || r.global || !r.type || r.type.k !== 'int') return;
      if (n.kind === 'Let') mine.add(r); if (wraps(n.value)) given.push([n, r]);
    });
    if (!given.length) return [];
    // Everything that's ever looked at of each variable. Is there a place that wants all 64 bits, then it's none of ours; and then what's put into it counts in full, too
    let again = true; const full = (r) => { if (mine.delete(r)) again = true; };
    const see = (e, low) => {
      if (!e || typeof e !== 'object') return; if (Array.isArray(e)) { for (const x of e) see(x, false); return; }
      switch (e.kind) {
        case 'Ident': if (!low && e.rec) full(e.rec); return;
        case 'Bin': if (BITS.has(e.op) && isInt(e.l) && isInt(e.r)) { see(e.l, true); see(e.r, true); return; } break;
        case 'Call': if (low && wraps(e)) { see(e.args[0], true); see(e.args[1], true); return; } break;
        case 'Let': see(e.value, mine.has(e.rec)); return;
        case 'Assign': if (e.target.kind === 'Ident') { const r = e.target.rec; if (e.op !== '=' && r) full(r); see(e.value, e.op === '=' && mine.has(r)); return; } break;
      }
      for (const k in e) if (!SHARED.has(k)) see(e[k], false);
    };
    while (again) { again = false; for (const body of bodies) see(body, false); }
    return given.filter(([, r]) => mine.has(r)).map(([n]) => [n, n.value, { kind: 'Bin', op: '|', l: n.value, r: { kind: 'Num', value: 0, raw: '0', isFloat: false, ty: n.value.ty, line: n.line, col: n.col }, ty: n.value.ty, line: n.value.line, col: n.value.col }]);
  }
  V.withBits = (prog, f) => {
    const steps = V.noBits ? [] : plan(prog); if (!steps.length) return f();
    for (const [n, , to] of steps) n.value = to; V.treeChanged(); try { return f(); } finally { for (const [n, was] of steps) n.value = was; V.treeChanged(); }
  };
})(globalThis.Sprout = globalThis.Sprout || {});
