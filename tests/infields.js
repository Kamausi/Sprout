// For `FIELDS=1 node tests/stress.js TESTER`: a program that says the same, with whatever lists and numbers its functions are handed put in a struct
// first. `fn f(xs: [int], n: int) { ... xs[i] * n ... }` becomes `fn f(xs: [int], n: int) { let in_ = In0_ { xs: xs, n: n }; ... in_.xs[i] * in_.n ... }`.
// So every tester of loops also tests what src/fields.js makes of them, and complains where a loop isn't as fast any more. Only functions with a loop or
// a `try` that don't call themselves; and not those that other functions call with nothing but numbers: a struct made in every round of a loop is
// something else. FIELDS=2: `var in_`, a struct that could change.
'use strict';
const SHARED = new Set(['ty', 'type', 'sig', 'fn', 'scope', 'module', 'modRec', 'refs', 'rec', 'recs', 'stuck']), KEPT = new Set(['arr', 'bytes', 'int', 'float', 'bool']);
const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind) f(n); for (const k in n) if (!SHARED.has(k)) walk(n[k], f); };
module.exports = (src, r, V, count) => {      // r: the program as written, checked
  if (!r.ast || r.errors.length) return src; const lines = src.split('\n'), edits = [], structs = [];
  const holds = (at, s) => lines[at.line - 1] !== undefined && lines[at.line - 1].startsWith(s, at.col - 1), typed = (t) => KEPT.has(t.k) && !/any|\$/.test(V.showType(t)), called = new Set();
  for (const f of r.ast.body) if (f.kind === 'Fn') walk(f.body, (n) => { if (n.kind === 'Call' && n.callee.rec) called.add(n.callee.rec); });
  for (const f of r.ast.body) {
    if (f.kind !== 'Fn' || !f.body || !holds(f.body, '{')) continue; const ps = f.params.filter((p) => !p.inout && p.rec && typed(p.type)), uses = []; let busy = false, fine = ps.some((p) => !called.has(f.rec) || p.type.k === 'arr' || p.type.k === 'bytes');
    walk(f.body, (n) => {
      if (['For', 'While', 'Try'].includes(n.kind)) busy = true; if (n.kind === 'Call' && n.callee.rec === f.rec) fine = false; if (n.kind !== 'Ident') return;
      const p = ps.find((x) => x.rec === n.rec); if (p) { if (holds(n, p.name)) uses.push([n, `in_.${p.name}`, p.name.length]); else fine = false; } if (n.name === 'in_') fine = false;
    });
    if (!busy || !fine || !uses.length) continue; const own = ps.filter((p) => uses.some((u) => u[1] === `in_.${p.name}`)), name = `In${structs.length}_`; count.fns++;
    structs.push(`struct ${name} { ${own.map((p) => `${p.name}: ${V.showType(p.type)}`).join(', ')} }`);
    edits.push([f.body, `{ ${process.env.FIELDS === '2' ? 'var' : 'let'} in_ = ${name} { ${own.map((p) => `${p.name}: ${p.name}`).join(', ')} };`, 1], ...uses);
  }
  const seen = new Set();
  for (const [at, to, length] of edits.sort((a, b) => b[0].line - a[0].line || b[0].col - a[0].col)) { const k = `${at.line}:${at.col}`; if (seen.has(k)) continue; seen.add(k); const l = lines[at.line - 1]; lines[at.line - 1] = l.slice(0, at.col - 1) + to + l.slice(at.col - 1 + length); }
  return structs.length ? `${lines.join('\n')}\n${structs.join('\n')}\n` : src;
};
