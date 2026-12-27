// Sine and cosine, worked out by Sprout itself: the same steps, and so the same bits, in JavaScript, in WebAssembly and natively, also
// where several are worked out at once. Only plus, minus and times, one after the other, in the order written here.
//
// First how many quarter turns n there are in x, and what's left of it, as the sum of two numbers, y and `more`. (A quarter turn is given
// in four pieces, so short that n times each of the first three is exact.) Then the sine and the cosine of what's left, by the formulas of
// Sun's fdlibm (its `k_sin.c` and `k_cos.c`). Which of them it is, and with which sign, hangs on the last two bits of n.
// The answer is less than one step away from the true one. Beyond a million quarter turns those pieces are too short, and what's left is
// worked out with whole numbers of any size: `far`, in JavaScript and in C.
(function (V) {
  'use strict';
  const FAR = 1647099;      // 2^20 quarter turns
  const parse = (s) => s.trim().split(/\s+/).map((x) => { const [, to, a, op, b] = /^(\w+)=(-?[\w.]+?(?:e-?\d+)?)([-+*])(-?[\w.]+(?:e-?\d+)?)$/.exec(x); return { to, op, a, b }; });
  // (t is made as large as that so that its last bits count the quarter turns)
  const FIRST = parse(`t=x*0.6366197723675814 t=t+6755399441055744 n=t-6755399441055744
    a=n*1.5707963267341256 a=x-a b=n*6.077100506303966e-11 r=a-b e=a-r e=e-b c=n*2.0222662487111665e-21 s=r-c g=r-s g=g-c g=e+g d=n*8.4784276603689e-32 g=d-g y=s-g more=s-y more=more-g`);
  const SINE = parse(`z=y*y w=z*z p=z*2.7557313707070068e-6 p=p+-0.0001984126982985795 p=z*p p=p+0.00833333333332249 q=z*1.58969099521155e-10 q=q+-2.5050760253406863e-8 o=z*w q=o*q p=p+q
    v=z*y h=0.5*more p=v*p p=h-p p=z*p p=p-more q=v*-0.16666666666666632 p=p-q sin=y-p`);
  const COSINE = parse(`z=y*y w=z*z k=z*0.00002480158728947673 k=k+-0.001388888888887411 k=z*k k=k+0.0416666666666666 k=z*k l=z*-1.1359647557788195e-11 l=l+2.087572321298175e-9 l=z*l l=l+-2.7557314351390663e-7 i=w*w l=i*l k=k+l
    f=0.5*z u=1-f j=1-u j=j-f k=z*k m=y*more k=k-m j=j+k cos=u+j`);
  // Goes through the steps. known: what each name stands for so far; number(x): a fixed number; work(op, a, b): one sum.
  const follow = (steps, known, number, work) => { const of = (s) => (/^-?\d/.test(s) ? number(Number(s)) : known[s]); for (const { to, op, a, b } of steps) known[to] = work(op, of(a), of(b)); return known; };

  // Far out: x is m * 2^e. How many quarter turns that is, as a whole number of 2^-192ths of one: m times those digits of 2 / pi that matter
  // (what's left out in front of them is a multiple of four quarter turns). Rounded, that's n, and what's left times a quarter turn is y + more.
  const [TURNS, QUARTER] = (() => {      // 2 / pi with 1216 bits behind the point, and pi / 2 with 127
    const ONE = 1n << 1400n, atan = (n) => { let t = ONE / n, s = t, k = 1n; while (t) { t /= n * n; k += 2n; s += (k & 2n ? -1n : 1n) * (t / k); } return s; }, half = 2n * (4n * atan(5n) - atan(239n));
    return [(ONE * ONE / half) >> 184n, half >> 1273n];
  })();
  const farJS = (name) => `const ${name} = (x) => {
  const f = new Float64Array([Math.abs(x)]), bits = new BigUint64Array(f.buffer), two = (k) => { bits[0] = BigInt(k + 1023) << 52n; return f[0]; }, b = bits[0], e = Number(b >> 52n) - 1075, v = BigInt.asUintN(194, (b & 0xfffffffffffffn | 0x10000000000000n) * (0x${TURNS.toString(16)}n >> BigInt(1024 - e)));
  let n = v + (1n << 191n) >> 192n, l = v - (n << 192n), neg = x < 0; if (l < 0n) { l = -l; neg = !neg; } if (x < 0) n = -n;
  const size = l.toString(2).length, u = (l >> BigInt(size - 128)) * 0x${QUARTER.toString(16)}n >> 128n, long = u.toString(2).length, y = Number(u >> BigInt(long - 53)) * two(size + long - 372), more = Number(u >> BigInt(long - 106) & 0x1fffffffffffffn) * two(size + long - 425);
  return [Number(n), neg ? -y : y, neg ? -more : more];
};`;
  const words = (x, n) => Array.from({ length: n }, (_, i) => `0x${(x >> BigInt(64 * (n - 1 - i)) & 0xffffffffffffffffn).toString(16)}ull`).join(', ');
  const farC = () => {
    const steps = (l, seen) => l.map(({ to, op, a, b }) => { const s = `${seen.has(to) ? '' : 'double '}${to} = ${a} ${op} ${/^-/.test(b) ? `(${b})` : b};`; seen.add(to); return s; }).join(' ');
    return `static double sprout_turned(double x, int64_t cosine){
  #pragma STDC FP_CONTRACT OFF
  static const uint64_t T[20] = { ${words(TURNS << 64n, 20)} }; typedef unsigned __int128 wide;
  if (x - x != 0) return x - x;
  double a = fabs(x); uint64_t b, W[4], v[4]; memcpy(&b, &a, 8); int64_t n; _Bool neg = x < 0; int e = (int)(b >> 52) - 1075, at = e - 64; uint64_t m = (b & 0xfffffffffffffull) | 1ull << 52;
  /* the 256 of T's digits that end 192 places behind the point, once it has moved e places */
  for (int i = 0; i < 4; i++) { int p = at + 64 * i, k = p >> 6, s = p & 63; uint64_t hi = k < 0 ? 0 : T[k], lo = k + 1 < 0 ? 0 : T[k + 1]; W[i] = s ? hi << s | lo >> (64 - s) : hi; }
  wide c = 0; for (int i = 3; i >= 0; i--) { c += (wide)m * W[i]; v[i] = (uint64_t)c; c >>= 64; }
  v[0] &= 3; n = (int64_t)(v[0] + (v[1] >> 63)); if (v[1] >> 63) { neg = !neg; c = 1; for (int i = 3; i > 0; i--) { c += (wide)~v[i]; v[i] = (uint64_t)c; c >>= 64; } } if (x < 0) n = -n;
  int size = 192; while (!(v[1] >> 63)) { v[1] = v[1] << 1 | v[2] >> 63; v[2] = v[2] << 1 | v[3] >> 63; v[3] <<= 1; size--; }
  const uint64_t Q[2] = { ${words(QUARTER, 2)} }; wide low = (wide)v[2] * Q[1], mid = (wide)v[1] * Q[1] + (uint64_t)(low >> 64), cross = (wide)v[2] * Q[0] + (uint64_t)mid, u = (wide)v[1] * Q[0] + (uint64_t)(mid >> 64) + (uint64_t)(cross >> 64);
  int len = u >> 127 ? 128 : 127; double y = ldexp((double)(uint64_t)(u >> (len - 53)), size + len - 372), more = ldexp((double)(uint64_t)(u >> (len - 106) & 0x1fffffffffffffull), size + len - 425); if (neg) { y = -y; more = -more; }
  if ((n + cosine) & 1) { ${steps(COSINE, new Set())} return n & 2 ? -cos : cos; }
  { ${steps(SINE, new Set())} return (n + cosine) & 2 ? -sin : sin; }
}
double sprout_far_sin(double x){ return sprout_turned(x, 0); }
double sprout_far_cos(double x){ return sprout_turned(x, 1); }`;
  };

  // The text of a function in JavaScript...
  function js(name, cos, far) {
    const names = [], known = { x: 'x' }, fixed = (x) => (x < 0 ? `(${x})` : `${x}`);
    const run = (steps) => { const out = []; for (const s of steps) { follow([s], known, fixed, (op, a, b) => out.push(`${s.to} = ${a} ${op} ${b}`)); known[s.to] = s.to; if (!names.includes(s.to)) names.push(s.to); } return `${out.join('; ')};`; };
    const first = run(FIRST), part = (steps, turn) => `${run(steps)} return ${turn} & 2 ? -${steps[steps.length - 1].to} : ${steps[steps.length - 1].to};`, c = part(COSINE, 'n'), s = part(SINE, cos ? '(n + 1)' : 'n');
    return `const ${name} = (x) => {\n  let ${names.join(', ')};\n  if (Math.abs(x) < ${FAR}) { ${first} }\n  else if (x - x !== 0) return NaN;\n  else [n, y, more] = ${far}(x);\n  if (${cos ? '!(n & 1)' : 'n & 1'}) { ${c} }\n  ${s}\n};`;
  }
  // ...and for LLVM. (hex: any number, to the last bit)
  const hex = (x) => '0x' + new BigUint64Array(new Float64Array([x]).buffer)[0].toString(16).padStart(16, '0').toUpperCase(), LL = { '+': 'fadd', '-': 'fsub', '*': 'fmul' };
  function llvm(name, cos) {
    let n = 0; const out = [], ins = (x) => { const r = `%v${n++}`; out.push(`  ${r} = ${x}`); return r; }, known = { x: '%x' }, run = (steps) => follow(steps, known, hex, (op, a, b) => ins(`${LL[op]} double ${a}, ${b}`));
    const give = (v, turn) => { const sign = ins(`shl i64 ${ins(`and i64 ${turn}, 2`)}, 62`); out.push(`  ret double ${ins(`bitcast i64 ${ins(`xor i64 ${ins(`bitcast double ${v} to i64`)}, ${sign}`)} to double`)}`); };
    out.push(`define internal double ${name}(double %x) nounwind inlinehint {`); const near = ins(`fcmp olt double ${ins('call double @llvm.fabs.f64(double %x)')}, ${hex(FAR)}`);
    out.push(`  br i1 ${near}, label %near, label %far, !prof !912`, 'far:'); out.push(`  ret double ${ins(`call double @sprout_far_${cos ? 'cos' : 'sin'}(double %x)`)}`, 'near:'); run(FIRST);
    const turn = ins(`bitcast double ${known.t} to i64`), odd = ins(`trunc i64 ${turn} to i1`); out.push(`  br i1 ${odd}, label %${cos ? 'sine' : 'cosine'}, label %${cos ? 'cosine' : 'sine'}`, 'cosine:');
    run(COSINE); give(known.cos, turn); out.push('sine:'); run(SINE); give(known.sin, cos ? ins(`add i64 ${turn}, 1`) : turn); out.push('}');
    return out.join('\n');
  }
  V.SINES = { FAR, FIRST, SINE, COSINE, follow, js, farJS, farC, llvm, hex };
  [V.sine, V.cosine] = (0, eval)(`(() => { ${farJS('far')}\n${js('sine', false, 'far')}\n${js('cosine', true, 'far')}\nreturn [sine, cosine]; })()`);
})(globalThis.Sprout = globalThis.Sprout || {});
