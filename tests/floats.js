// Native float text against JavaScript's String(x): the same shortest digits, for random bit patterns,
// powers of two and ten and their neighbours, and everyday decimals. Needs clang.
//   node tests/floats.js [count] [seed]
const S = require('../src/load.js'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 300000); let seed = BigInt(process.argv[3] || 1);
const next = () => { seed = (seed + 0x9e3779b97f4a7c15n) & (2n ** 64n - 1n); let z = seed; z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & (2n ** 64n - 1n); z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & (2n ** 64n - 1n); return z ^ (z >> 31n); };
const list = [0, -0, 5e-324, 1.7976931348623157e308, 2.2250738585072014e-308, 2.225073858507201e-308, 0.1, 0.3, 1 / 3, 9007199254740993, 1e21, 1e-7, 123456789012345680000, 9.5, 4.35, NaN, Infinity, -Infinity];
const b = new BigUint64Array(1), f = new Float64Array(b.buffer), around = (x) => { f[0] = x; const m = b[0]; for (const d of [-2n, -1n, 0n, 1n, 2n]) { b[0] = m + d; list.push(f[0]); } };
for (let e = -1074; e < 1024; e++) around(2 ** e);
for (let e = -323; e < 309; e++) around(+`1e${e}`);
while (list.length < N) { const k = list.length % 4, r = next(); if (k < 2) { b[0] = r; list.push(f[0]); } else if (k === 2) list.push(Number(r % 10n ** (r >> 60n)) / 10 ** Number((r >> 55n) % 12n)); else list.push(Number(BigInt.asIntN(64, r) >> ((r >> 3n) % 64n))); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'floats-')), run = (c, a, o) => { const r = cp.spawnSync(c, a, { encoding: 'utf8', maxBuffer: 1 << 30, ...o }); if (r.status) { console.log(r.stderr.slice(0, 2000)); process.exit(1); } return r.stdout; };
fs.writeFileSync(path.join(dir, 'rt.c'), S.C_RUNTIME + `
int main(void){ double x; char b[64], c[64]; while (fread(&x, 8, 1, stdin) == 1) { fmt_js(b, sizeof b, x); fmt_f(c, sizeof c, x); printf("%s %s\\n", b, c); } return 0; }`);
run('clang', ['-O2', '-w', '-o', path.join(dir, 'p'), path.join(dir, 'rt.c'), '-lm', '-lpthread', '-ldl']);
const out = run(path.join(dir, 'p'), [], { input: Buffer.from(Float64Array.from(list).buffer) }).split('\n');
let bad = 0; list.forEach((x, i) => { const w = `${String(x)} ${Number.isInteger(x) ? x.toFixed(1) : String(x)}`; if (out[i] !== w && bad++ < 5) console.log(`js ${w}   native ${out[i]}`); });
fs.rmSync(dir, { recursive: true, force: true });
console.log(`floats: ${list.length} numbers, ${bad} printed differently from JavaScript`); process.exit(bad ? 1 : 0);
