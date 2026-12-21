#!/usr/bin/env node
// The standard library's proofs, cross-checked by running it: every std function runs on random
// arrays with all of its contracts checked at runtime (none skipped), and its results are compared
// with plain JavaScript. A broken contract here would mean the prover accepted something false.
const S = require('../src/load.js');
let seed = 12345; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const arr = () => { const n = rnd(8); return Array.from({ length: n }, () => rnd(11) - 5); };
const sorted = () => arr().sort((a, b) => a - b);
const lit = (xs) => '[' + xs.join(', ') + ']';
const cases = [];
for (let k = 0; k < 400; k++) {
  const xs = arr(), ys = sorted(), x = rnd(11) - 5;
  const prog = [];
  const want = [];
  const add = (expr, js) => { prog.push(`print(${expr})`); want.push(js); };
  prog.push(`import arrays`, `var xs: [int] = ${lit(xs)}`, `var ys: [int] = ${lit(ys)}`);
  if (xs.length) { add('arrays.largest(xs)', String(Math.max(...xs))); add('arrays.smallest(xs)', String(Math.min(...xs))); }
  add(`arrays.index_of(xs, ${x})`, String(xs.indexOf(x)));
  add(`arrays.contains(xs, ${x})`, String(xs.includes(x)));
  add(`arrays.count(xs, ${x})`, String(xs.filter((v) => v === x).length));
  add('arrays.sum(xs)', String(xs.reduce((a, b) => a + b, 0)));
  add('arrays.is_sorted(xs)', String(xs.every((v, i) => i === 0 || xs[i - 1] <= v)));
  { const i = S && ys.indexOf(x); add(`arrays.binary_search(ys, ${x}) >= 0`, String(i >= 0)); }
  add('arrays.copy(xs)', lit(xs));
  add('arrays.reversed(xs)', lit(xs.slice().reverse()));
  if (xs.length >= 2) { const i = rnd(xs.length), j = rnd(xs.length); const z = xs.slice(); [z[i], z[j]] = [z[j], z[i]];
    prog.push(`var zs = arrays.copy(xs)`, `arrays.swap(zs, ${i}, ${j})`); add('zs', lit(z)); }
  prog.push(`arrays.fill(xs, 3)`); add('xs', lit(xs.map(() => 3)));
  cases.push({ src: prog.join('\n'), want: want.join('\n') });
}
(async () => {
  let ok = 0, bad = 0;
  for (const c of cases) {
    const out = [];
    let err = '';
    try {
      // checkStd: compile the library with every contract live, as if nothing were proven
      const r = await S.run(c.src, { out: (s) => out.push(s), official: true, checkStd: true });
      if (r.errors && r.errors.length) err = r.errors.map((e) => e.message).join(' | ');
    } catch (e) { err = String(e.message || e); }
    if (!err && out.join('\n') === c.want) ok++;
    else { bad++; if (bad <= 3) console.log('FAIL\n' + c.src + '\n--- want\n' + c.want + '\n--- got\n' + out.join('\n') + '\n' + err); }
  }
  console.log(`std property test: ${ok} of ${cases.length} programs matched, all contracts checked at runtime${bad ? `, ${bad} FAILED` : ''}`);
  process.exit(bad ? 1 : 0);
})();
