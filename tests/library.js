// rand, stats and matrix (std/checked) against independent answers: the generator's published first
// numbers and a BigInt copy of it, Python's statistics module, and exact fractions for the matrices.
//   node tests/library.js [rounds] [seed]
const S = require('../src/load.js'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1), bad = 0, done = 0;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const run = async (src) => { const L = []; const r = await S.run(src, { official: true, out: (x) => L.push(x) }); if (r.errors.length) throw new Error(r.errors.map((e) => e.message).join('; ')); return L.map((l) => JSON.parse(l)); };
const same = (what, got, want, tol = 0) => { done++; const g = [].concat(got), w = [].concat(want); if (g.length !== w.length || g.some((x, i) => !(x === w[i] || Math.abs(x - w[i]) <= tol * Math.max(1, Math.abs(w[i]))))) { if (bad++ < 5) console.log(`WRONG ${what}\n got  ${JSON.stringify(got)}\n want ${JSON.stringify(want)}`); } };
const M1 = 4294967087n, M2 = 4294944443n, mod = (a, m) => ((a % m) + m) % m;
function reference(s, n) { s = s.map(BigInt); const out = []; for (let i = 0; i < n; i++) { const x = mod(1403580n * s[1] - 810728n * s[0], M1), y = mod(527612n * s[5] - 1370589n * s[3], M2); s = [s[1], s[2], x, s[4], s[5], y]; out.push(x > y ? x - y : x - y + M1); } return out; }
// exact fractions
const g = (a, b) => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a; }, fr = (n, d) => { if (d < 0n) { n = -n; d = -d; } const k = g(n, d) || 1n; return [n / k, d / k]; };
const sub = (a, b) => fr(a[0] * b[1] - b[0] * a[1], a[1] * b[1]), mulF = (a, b) => fr(a[0] * b[0], a[1] * b[1]), div = (a, b) => fr(a[0] * b[1], a[1] * b[0]), toN = (a) => Number(a[0]) / Number(a[1]);
function exact(A, b) { const n = A.length, m = A.map((r, i) => [...r, b[i]].map((x) => [BigInt(x), 1n])); let d = [1n, 1n];
  for (let c = 0; c < n; c++) { const p = m.findIndex((r, i) => i >= c && r[c][0] !== 0n); if (p < 0) return null; if (p !== c) { [m[p], m[c]] = [m[c], m[p]]; d = fr(-d[0], d[1]); } d = mulF(d, m[c][c]);
    for (let r = 0; r < n; r++) if (r !== c) { const f = div(m[r][c], m[c][c]); for (let j = c; j <= n; j++) m[r][j] = sub(m[r][j], mulF(f, m[c][j])); } }
  return { x: m.map((r, i) => toN(div(r[n], r[i]))), det: toN(d) }; }
(async () => {
  // L'Ecuyer's published start: every seed 12345 gives 0.127011, 0.318528, 0.309186, 0.825847, 0.221630
  const first = await run('import rand\nlet r = [12345, 12345, 12345, 12345, 12345, 12345]\nfor i in 0..5 { print(floor(float(rand.draw(r) + 1) / 4294967088.0 * 1000000.0 + 0.5)) }');
  same('published numbers', first, [127011, 318528, 309186, 825847, 221630]);
  for (let k = 0; k < N; k++) {
    const st = Array.from({ length: 6 }, () => 1 + rnd(2147483000)), lo = rnd(2000) - 1000, span = 1 + rnd(rnd(2) ? 20 : 2000000000);
    const [draws] = await run(`import rand\nlet r = [${st}]\nvar o: [int] = []\nfor i in 0..200 { push(o, rand.draw(r)) }\nprint(o)`);
    same('draw', draws, reference(st, 200).map((x) => Number(x) - 1));
    const [bt] = await run(`import rand\nlet r = [${st}]\nvar o: [int] = []\nfor i in 0..100 { push(o, rand.between(r, ${lo}, ${lo + span})) }\nprint(o)`);
    const fair = M1 - M1 % BigInt(span); same('between', bt, reference(st, 400).map((x) => x - 1n).filter((x) => x < fair).slice(0, 100).map((x) => Number(x % BigInt(span)) + lo));
    const n = 1 + rnd(4), A = Array.from({ length: n }, () => Array.from({ length: n }, () => rnd(19) - 9)), b = A.map(() => rnd(19) - 9), e = exact(A, b), f = (x) => `${x}.0`;
    const [x, det, ok] = await run(`import matrix\nlet a = matrix.of([${A.map((r) => `[${r.map(f)}]`)}]) or matrix.identity(1)\nprint(matrix.solve(a, [${b.map(f)}]) or [])\nprint(matrix.det(a))\nvar worst = 0.0\nif let q = matrix.inverse(a) { let p = matrix.mul(a, q); for i in 0..${n} { for j in 0..${n} { let v = abs((matrix.at(p, i, j) or 9.0) - (if i == j { 1.0 } else { 0.0 })); if v > worst { worst = v } } } }\nprint(worst)`);
    if (e) { same('solve ' + JSON.stringify([A, b]), x, e.x, 1e-9); same('inverse', ok, 0, 1e-9); same('det ' + JSON.stringify(A), det, e.det, 1e-9); }
    else { same('det of a singular matrix', det, 0, 1e-9); }
  }
  const sets = Array.from({ length: N }, () => { const n = 2 + rnd(30), big = rnd(3) ? 0 : 1e9; return [Array.from({ length: n }, () => big + (rnd(20001) - 10000) / 8), Array.from({ length: n }, () => (rnd(2001) - 1000) / 16), rnd(101) / 100]; });
  const py = cp.spawnSync('python3', ['-I', '-c', `
import json,sys,statistics as s,math
from fractions import Fraction as F
out=[]
for xs,ys,q in json.load(sys.stdin):
    y=sorted(xs); at=F(q)*(len(y)-1); i=math.floor(at); a=F(y[i]); b=F(y[min(i+1,len(y)-1)])
    mx=sum(map(F,xs))/len(xs); my=sum(map(F,ys))/len(ys); xx=sum((F(x)-mx)**2 for x in xs); xy=sum((F(x)-mx)*(F(v)-my) for x,v in zip(xs,ys))
    sl=xy/xx if xx else None
    out.append([math.fsum(xs),s.mean(xs),s.variance(xs),s.stdev(xs),s.median(xs),float(a+(b-a)*(at-i)),min(xs),max(xs)]+([float(sl),float(my-sl*mx)] if xx else []))
print(json.dumps(out))`], { input: JSON.stringify(sets), encoding: 'utf8' });
  if (py.status) { console.log(py.stderr); process.exit(1); }
  const want = JSON.parse(py.stdout), lit = (a) => `[${a.map((v) => (Number.isInteger(v) ? v + '.0' : String(v)))}]`;
  for (let k = 0; k < N; k++) {
    const [xs, ys, q] = sets[k], [got] = await run(`import stats\nlet x = ${lit(xs)}\nlet y = ${lit(ys)}\nvar o = [stats.sum(x), stats.mean(x), stats.variance(x), stats.stdev(x), stats.median(x), stats.quantile(x, ${lit([q]).slice(1, -1)}), stats.lowest(x), stats.highest(x)]\nif let l = stats.fit(x, y) { push(o, l.slope); push(o, l.start) }\nprint(o)`);
    same('stats ' + JSON.stringify(xs).slice(0, 80), got.slice(0, 8), want[k].slice(0, 8), 1e-12); same('fit', got.slice(8), want[k].slice(8), 1e-7);
  }
  console.log(`library: ${done} answers checked, ${bad} wrong`); process.exit(bad ? 1 : 0);
})();
