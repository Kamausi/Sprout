// For `NAMED=1 node tests/stress.js TESTER`: a program that says the same, with a name for every number that stands in a function: `xs[3 * i] * 0.5` becomes
// `xs[K0_ * i] * K1_`, and `let K0_ = 3; let K1_ = 0.5;` stands before everything else. So every tester also tests what `V.withNumbers` in src/llvm.js
// makes of such names, and complains where a loop isn't as fast any more. Not what a division divides by: that could fail then.
'use strict';
const PROMISES = /contracts_fuzz/.test(process.argv.join(' '));     // (its cases know how what's promised is written)
const SHARED = new Set(['ty', 'type', 'sig', 'fn', 'scope', 'module', 'modRec', 'refs', 'rec', 'recs', 'stuck']);
module.exports = (src, V, check, count) => {
  const r = check(src); if (!r.ast || r.errors.length) return src; const lines = src.split('\n'), names = new Map(), edits = [], left = new Set();
  const walk = (n, inside) => {
    if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, inside); return; }
    if (n.kind === 'Bin' && (n.op === '/' || n.op === '%')) left.add(n.r); if (n.kind === 'Fn' || n.kind === 'Lambda') inside = true;
    if (n.kind === 'Num' && inside && !left.has(n) && n.raw !== undefined && lines[n.line - 1] && lines[n.line - 1].startsWith(n.raw, n.col - 1)) edits.push(n);
    for (const k in n) if (!SHARED.has(k) && !(PROMISES && /^(requires|ensures|invariants|decreases|clause)$/.test(k))) walk(n[k], inside);
  };
  walk(r.ast.body, false); const seen = new Set();
  for (const n of edits.sort((a, b) => b.line - a.line || b.col - a.col)) {
    const at = `${n.line}:${n.col}`; if (seen.has(at)) continue; seen.add(at); const key = `${n.raw}${n.isFloat && !/[.eE]/.test(n.raw) ? '.0' : ''}`; if (!names.has(key)) names.set(key, `K${names.size}_`);
    const l = lines[n.line - 1]; lines[n.line - 1] = l.slice(0, n.col - 1) + names.get(key) + l.slice(n.col - 1 + n.raw.length);
  }
  if (!names.size) return src; const out = [...names].map(([k, v]) => `let ${v} = ${k}; `).join('') + lines.join('\n'), c = check(out);
  if (c.errors.length) { count.left++; if (process.env.SHOW_LEFT) console.log(`not named: ${c.errors[0].message} (line ${c.errors[0].line})`); return src; } count.named++; return out;
};
