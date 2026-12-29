// Sine and cosine (src/sines.js): how far they are from the true ones, worked out here with 1300 bits, and whether all backends give the
// same bits, also where several are worked out at once.
// node tests/sines.js [numbers] [seed] (NATIVE=0 leaves out native code, SPROUT=folder tests the compiler in another folder)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const root = path.resolve(process.env.SPROUT || path.join(__dirname, '..')), S = require(path.join(root, 'src/load.js')), native = process.env.NATIVE !== '0';
const count = Number(process.argv[2] ?? 40000), FAR = S.SINES.FAR; let seed = Number(process.argv[3] ?? 1) >>> 0 || 1, wrong = 0;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 2 ** 32; }, bad = (what) => { if (wrong++ < 20) console.log('WRONG: ' + what); };
const F = new Float64Array(1), B = new BigUint64Array(F.buffer), bits = (x) => { F[0] = x === x ? x : 0; return x === x ? B[0] : 0x7ff8000000000000n; }, next = (x, up) => { if (x === 0) return up ? 5e-324 : -5e-324; B[0] = bits(x) + ((x > 0) === up ? 1n : -1n); return F[0]; };

// ---- the true ones, as whole numbers of 2^-1300 ----
const P = 1300n, ONE = 1n << P;
const atanOf = (n) => { let t = ONE / n, s = t, k = 1n; const q = n * n; while (t) { t /= q; k += 2n; s += (k & 2n ? -1n : 1n) * (t / k); } return s; };      // arctan(1/n)
const HALF_PI = 2n * (4n * atanOf(5n) - atanOf(239n));      // (Machin's formula for a quarter of it)
const exact = (x) => { const b = bits(x), e = Number(b >> 52n & 0x7ffn), m = e ? b & 0xfffffffffffffn | 1n << 52n : b & 0xfffffffffffffn, up = P + BigInt((e || 1) - 1075), v = up >= 0n ? m << up : m >> -up; return b >> 63n ? -v : v; };
function truth(x) {
  const v = exact(x); let n = (2n * v + HALF_PI) / (2n * HALF_PI); if (2n * v + HALF_PI < 0n) n -= 1n; const r = v - n * HALF_PI, z = r * r >> P;
  let s = r, c = ONE, t = r, u = ONE; for (let k = 1n; t || u; k += 2n) { u = -(u * z >> P) / (k * (k + 1n)); if (u === -1n) u = 0n; c += u; t = -(t * z >> P) / ((k + 1n) * (k + 2n)); if (t === -1n) t = 0n; s += t; }
  const q = Number((n % 4n + 4n) % 4n); return [[s, c, -s, -c][q], [c, -s, -c, s][q]];
}
const off = (got, want) => { const a = Math.abs(got), step = exact(a >= 2 ** -900 ? next(a, true) : 2 ** -900) - exact(a); const d = exact(got) - want; return Number((d < 0n ? -d : d) * 10000n / step) / 10000; };      // in steps between numbers

const xs = [0, -0, 0.5, 1, -1, 1e-9, 2 ** -26, 2 ** -27, 5e-324, -5e-324, 1e-300, 1e10, 1e300, -1e300, 2 ** 1023, Infinity, -Infinity, NaN, FAR, -FAR, next(FAR, false), next(FAR, true), -next(FAR, false), 3, 100, 1000, 0.1, 0.7853981633974483, 0.7853981633974484];
for (let k = 1; k < 2 ** 20; k = k < 2000 ? k + 1 : k + 1 + Math.floor(rnd() * 900)) { const x = k * (Math.PI / 2); if (x < FAR) xs.push(x, next(x, true), -next(x, false)); }      // (close to quarter turns the answers are small, and every bit of what's left matters)
for (let i = 0; i < count; i++) { const k = i % 8, u = rnd() + rnd() / 2 ** 32 - 0.5; xs.push(k < 3 ? u * 200 : k < 4 ? u * 2 * FAR : k < 5 ? u * 2 ** -Math.floor(rnd() * 60) : k < 6 ? Math.floor(rnd() * 1e6) / 1000 : k < 7 ? (Math.floor(rnd() * 2 ** 20) * Math.PI / 4) * (1 + u * 1e-9) : u * 1.6); if (i % 9 === 0) xs.push(u * 2 ** Math.floor(rnd() * 1024)); }
xs.push(5.319372648326541e255, -5.319372648326541e255, 6381956970095103 * 2 ** 797, 2 ** 53 - 1, 2 ** 53 + 2, 1e22);      // (the one closest to a quarter turn of all)
let worst = 0; const at = [0, 0];
for (const x of xs) {
  const s = S.sine(x), c = S.cosine(x); if (x - x !== 0) { if (s === s || c === c) bad(`at ${x}: ${s}, ${c}`); continue; }
  if (Math.abs(s) > 1 || Math.abs(c) > 1) bad(`beyond 1 at ${x}: ${s}, ${c}`); if (Object.is(x, -0) ? !Object.is(s, -0) : x === 0 && !Object.is(s, 0)) bad(`sin(${Object.is(x, -0) ? '-0.0' : '0.0'}) is ${s}`);
  if (Math.abs(x) < 1e-80) { if (s !== x || c !== 1) bad(`at ${x}: ${s}, ${c}`); continue; }
  const [ts, tc] = truth(x), a = off(s, ts), b = off(c, tc); if (a > worst) { worst = a; at[0] = x; at[1] = 'sin'; } if (b > worst) { worst = b; at[0] = x; at[1] = 'cos'; }
  if (a > 0.8) bad(`sin(${x}) is ${s}, ${a} steps off`); if (b > 0.8) bad(`cos(${x}) is ${c}, ${b} steps off`);
}

// ---- the same bits everywhere ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-sines-')), src = `
fn mix(h: int, x: float) -> int { let b = f64_bytes(x); var r = h; for k in 0..8 { r = wrap_mul(wrap_add(r, b[k] or 0), 1099511628211) }; r }
fn one(xs: [float], from: int, to: int) -> int <fails> { var h = 7; for i in from..to { let x = xs[i]; h = mix(mix(h, sin(x)), cos(x)) }; h }
fn all(xs: [float], s: [float], c: [float]) -> int { try { for i in 0..len(xs) { let x = xs[i]; s[i] = sin(x); c[i] = cos(x) }; 0 } else { 1 } }
fn sum(xs: [float]) -> float { var t = 0.0; for x in xs { t = t * 0.75 + sin(x) - cos(x) * 0.5 }; t }
let raw = read_file("numbers") or new_bytes(0)
let xs: [float] = []
for i in 0..len(raw) / 8 { push(xs, read_f64(raw, i * 8) or 0.0) }
let s = array(len(xs), 0.0)
let c = array(len(xs), 0.0)
if all(xs, s, c) != 0 { print("no") }
var from = 0
while from < len(xs) { let to = min(from + 500, len(xs)); var h = 7; for i in from..to { h = mix(mix(h, s[i] or 0.0), c[i] or 0.0) }; print(from, one(xs, from, to) or 0, h); from = to }
var odd: [float] = []
for x in xs { if x == x && abs(x) < 1.0e300 { push(odd, x) } }
print(sum(odd))
`, want = [];
{
  const M = (1n << 64n) - 1n, mix = (h, x) => { let b = bits(x); for (let k = 0; k < 8; k++) { h = (h + (b & 255n)) * 1099511628211n & M; b >>= 8n; } return h; };
  for (let i = 0; i < xs.length; i += 500) { let h = 7n; for (const x of xs.slice(i, i + 500)) h = mix(mix(h, S.sine(x)), S.cosine(x)); const v = BigInt.asIntN(64, h); want.push(`${i} ${v} ${v}`); }
  let t = 0; for (const x of xs) if (Math.abs(x) < 1e300) t = t * 0.75 + S.sine(x) - S.cosine(x) * 0.5; want.push(String(t));
}
fs.writeFileSync(path.join(dir, 'numbers'), Buffer.from(Float64Array.from(xs).buffer)); fs.writeFileSync(path.join(dir, 'p.spr'), src);
const says = (name, cmd, args) => {
  let got; try { got = execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }).trim().split('\n'); } catch (e) { bad(`${name}: ${String(e.stderr || e.message).split('\n').slice(0, 4).join('\n')}`); return; }
  const i = want.findIndex((l, k) => l !== got[k]); if (i >= 0 || got.length !== want.length) bad(`${name}, from number ${want[i]} on: ${got[i]}${i >= 0 && i < want.length - 1 ? ` (from ${xs[i * 500]} to ${xs[Math.min(i * 500 + 499, xs.length - 1)]})` : ''}`);
};
const bin = path.join(root, 'bin/sprout'), report = S.compile(src); for (const f of ['mix', 'one', 'all', 'sum']) if (report.wasm && !report.wasm.fns.includes(f)) bad(`${f} doesn't run in WebAssembly`);
says('JavaScript', 'node', [bin, 'run', 'p.spr', '--js']); says('WebAssembly', 'node', [bin, 'run', 'p.spr']);
if (native) { try { execFileSync('node', [bin, 'build', 'p.spr', '-o', 'p'], { cwd: dir, stdio: 'pipe' }); says('native', './p', []); } catch (e) { bad('native: ' + String(e.stderr || e.message).slice(0, 500)); } }
fs.rmSync(dir, { recursive: true });
console.log(`${xs.length} numbers: at most ${worst} steps off (${at[1]} of ${at[0]}). ${wrong} wrong`); process.exitCode = wrong ? 1 : 0;
