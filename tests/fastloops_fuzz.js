// Random nested loops over arrays and bytes: native and WebAssembly against JavaScript. Both run loops as an
// unchecked copy when one test up front shows it's safe (fastloops.js); indexes here often go out of range, the same array is often
// passed under two names, and many calls fail and must be rolled back. Native needs clang; NATIVE=0 leaves it out.
//   node tests/fastloops_fuzz.js [programs] [seed]        (each program holds 30 functions)
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
let id = 0;
let rich = false;              // a rich function also works on an array of bools and one of structs, and one in two of those on numbers in bytes
let raw = false;
let tame = false;               // a tame function's indexes are nearly always in range
function ix(vars, d = 1) {
  if (tame && rnd(40)) return vars.length ? pick([pick(vars), pick(vars), `n - 1 - ${pick(vars)}`, String(rnd(5)), String(rnd(5))]) : String(rnd(3));
  const k = rnd(12), v = () => (vars.length ? pick(vars) : 'n - 1');
  if (k < 5) return v(); if (k === 5) return `${v()} + ${rnd(3)}`; if (k === 6) return `${v()} - ${rnd(3)}`;
  if (d && !rnd(14)) return `${pick(['a', 'b', 'c', 'd'])}[${ix(vars, 0)}]`;      // a place that what's at another place says
  if (d && !rnd(10)) { const x = ix(vars, 0), n = 1 + rnd(4); return pick([`(${x}) >> ${n}`, `(${x}) & ${2 ** n - 1 + rnd(2)}`, `(${x}) / ${n + 1}`, `(${x}) % ${n + 2}`, `((${x}) >> 1) & 3`]); }      // or a part of another number
  if (k === 7) return String(rnd(6)); if (k === 8) return `n - 1 - ${v()}`;
  if (k === 9 && d) return `${v()} * w + ${v()}`; if (k === 10) return `(${v()}) * ${1 + rnd(3)}`; return `k0 + ${v()}`;
}
const at = (vars) => `${pick(['a', 'b', 'c', 'd'])}[${ix(vars)}]`;
// numbers in bytes: 4 or 8 of them, somewhere near where they're there
const bx = (vars, wide) => (!rnd(9) ? at(vars) : rnd(3) ? `${wide} * (${ix(vars, 0)})${rnd(5) ? '' : ` + ${rnd(6)}`}` : ix(vars, 0));
const inBytes = (vars) => { const r = pick(['r', 'r', 'o']), v = () => val(vars); return pick([() => `write_i32(${r}, ${bx(vars, 4)}, ${v()})`, () => `write_f32(${r}, ${bx(vars, 4)}, float(${v()}) * 0.25)`, () => `write_f64(${r}, ${bx(vars, pick([4, 8]))}, float(${v()}))`, () => `${r}[${ix(vars)}] ${pick(['=', '+=', '='])} ${v()}`,
  () => `t = (t + ${r}[${ix(vars)}]) % 1000003`, () => `t = (t + read_i32(${r}, ${bx(vars, 4)})) % 1000003`, () => `if read_f32(${r}, ${bx(vars, 4)}) > 2.0 { t += 5 }`, () => `copy_bytes(${r}, ${bx(vars, 4)}, ${pick(['r', 'o', 'o'])}, ${bx(vars, 4)}, ${pick(['4', '4', '8', '3', '0', 'w', ...(vars.length ? [vars[0]] : [])])})`])(); };
const val = (vars) => pick([() => at(vars), () => `(${at(vars)} + ${rnd(9)})`, () => `(${at(vars)} or ${rnd(9)})`, () => `(${at(vars)} - ${at(vars)})`, () => String(rnd(50)), () => (vars.length ? pick(vars) : '1'), () => `(${at(vars)} * 3 % 1009)`])();
const bound = (vars) => tame && rnd(30) ? pick(['n', 'n', 'len(a)', ...vars]) : pick(['n', 'n', 'n', 'n - 1', 'n + 1', 'len(a)', 'len(b)', 'w', ...(vars.length ? [vars[0], `${vars[0]} + 1`] : [])]);
const start = (vars) => tame && rnd(20) ? pick(['0', '0', '1', ...vars]) : pick(['0', '0', '0', '1', 'k0', ...(vars.length ? [vars[vars.length - 1], `${vars[vars.length - 1]} + 1`] : [])]);
function stmts(vars, d) {
  return Array.from({ length: 1 + rnd(3) }, () => {
    if (!rnd(60)) return pick([`if len(a) + len(d) < 200 { push(${pick(['a', 'd'])}, ${rnd(9)}) }`, `d = ${pick(['a', 'b', 'c'])}`, `d = [${rnd(5)}, 2]`]);   // an array that moves or changes size
    if (!rnd(20)) { const l = 'l' + id++; return `var ${l} = ${rnd(3)}; ${pick([`${l} = ${val(vars)}`, `if t % 2 == 0 { ${l} = ${val(vars)} }`, `${l} += ${val(vars)}`])}; ${pick(['t += ', 'a[0] = ', 'b[1] += '])}${pick(['a', 'b', 'c', 'd'])}[${l}]`; }
    if (raw && !rnd(3)) return inBytes(vars);
    if (rich && !rnd(3)) return pick([() => `m[${ix(vars)}] = ${val(vars)} % 2 == 0`, () => `if m[${ix(vars)}] { t += 3 } else { m[${ix(vars)}] = f }`, () => `s[${ix(vars)}].x ${pick(['=', '+='])} ${val(vars)} % 977`, () => `s[${ix(vars)}].y ${pick(['=', '+=', '*='])} 0.5`,
      () => `t = (t + s[${ix(vars)}].x) % 1000003`, () => `s[${ix(vars)}] = P { x: ${val(vars)} % 31, y: 1.5 }`, () => `for q in a { t = (t + q) % 1000003; if q > 90000 { break } }`, () => `for q in s { t = (t + q.x) % 1000003 }`, () => `one.x = ${val(vars)} % 97; ${at(vars)} = one.x`])();
    const k = rnd(d > 0 ? 12 : 9);
    if (vars.length && !rnd(5)) {      // an index that only its own condition keeps in range (or nearly)
      const v = pick(vars), c = rnd(3), z = tame ? c : rnd(4), n = tame ? 'n' : pick(['n', 'n', 'len(b)', 'w']), arr = () => pick(['a', 'b', 'c', 'd']), use = (i) => (rnd(2) ? `t = (t + ${arr()}[${i}]) % 1000003` : `${arr()}[${i}] = ${val(vars)} % 777`), l = 'l' + id++;
      return pick([() => `if ${v} >= ${c} { ${use(`${v} - ${z}`)} }`, () => `if ${v} + ${c} < ${n} { ${use(`${v} + ${z}`)} } else { ${use(v)} }`, () => `if ${v} < ${n} - ${c} && ${v} > ${z} { ${use(`${v} + ${c}`)}; ${use(`${v} - ${z}`)} }`,
        () => `if ${v} < ${c} || ${arr()}[${v} - ${z}] > 3 { t += 1 } else { ${use(`${v} - ${c}`)} }`, () => `let ${l} = ${ix(vars)}; if ${l} >= 0 && ${n} > ${l} { ${use(l)} }`, () => `let ${l} = ${v} * w + ${pick(vars)}; if ${l} - ${v} >= 0 && !(${l} + ${v} >= ${n}) { ${use(`${l} + ${v}`)}; ${use(`${l} - ${v}`)} }`,
        () => `if ${v} == ${c} { ${use(`${v} + ${z}`)} } else { ${use(v)} }`])();
    }
    if (k < 4) return `${pick(['a', 'b', 'c', 'd'])}[${ix(vars)}] ${pick(['=', '=', '+='])} ${val(vars)} % 100003`;
    if (k === 4) return `t = (t + ${val(vars)}) % 1000003`;
    if (k === 5) return `if ${val(vars)} > ${rnd(20)} { ${pick(['a', 'b', 'c', 'd'])}[${ix(vars)}] = ${val(vars)} % 5003 } else { t += 1 }`;
    if (k === 6) { const l = 'l' + id++; return `let ${l} = ${ix(vars)}; ${pick(['a', 'b', 'c', 'd'])}[${l}] = ${val(vars)} % 777`; }
    if (k === 7) return `if ${rnd(3) ? `t % ${3 + rnd(40)} == 0` : at(vars) + ' == 3'} { ${pick(['continue', 'break', 'return t', 'f = !f'])} }`;
    if (k === 8) { const l = 'l' + id++, w = `${pick(['a', 'b', 'c', 'd'])}[${ix([...vars, l, l])}]`; return `if let ${l} = ${at(vars)} { ${rnd(2) ? `t = (t + ${w}) % 1000003` : `${w} = ${val([...vars, l])} % ${pick([7, 5003])}`} }${rnd(2) ? ` else { t += 2 }` : ''}`; }
    return loop(vars, d - 1);
  }).join('\n    ');
}
function loop(vars, d) {
  const v = 'i' + id++;
  if (rnd(5) < 2) {                // a counting while loop, up or down; sometimes something else moves v too
    const up = rnd(3) > 0, step = pick(['1', '1', '2', 'w', ...(vars.length ? [vars[0]] : [])]), odd = rnd(8) === 0 ? `; ${v} ${pick(['+=', '='])} ${rnd(3)}` : '';
    const from = up ? start(vars) : `${bound(vars)}${rnd(8) ? ' - 1' : ''}`, cond = up ? `${v} ${pick(['<', '<', '<='])} ${bound(vars)}${rnd(4) ? '' : ' - 1'}` : `${v} ${pick(['>=', '>=', '>'])} ${pick(['0', '0', '1'])}`;
    const body = stmts([...vars, v], d);   // capped, since a random step can be 0 or go the wrong way
    return `var ${v} = ${from}\n    var g${v} = 0\n    while ${cond}${rnd(3) ? '' : ' && t < 900000'} {\n    g${v} += 1; if g${v} > 40 { break }\n    ${body}${odd}\n    ${v} ${up ? '+=' : '-='} ${step}\n  }${rnd(5) ? '' : `; t = (t + a[${v}]) % 1000003`}`;
  } return `for ${v} in ${start(vars)}..${bound(vars)} {\n    ${stmts([...vars, v], d)}\n  }`; }
function program() {
  const out = ['struct P { x: int, y: float }', 'fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }'];
  for (let k = 0; k < 30; k++) {
    tame = rnd(3) > 0; rich = !rnd(3); raw = !rnd(3); const l = loop([], 2);
    const body = rnd(8) ? l : `try { ${l}\n  if t % 3 == 0 { fail } } else { t += 1000 }`;      // writes that may have to be undone
    out.push(`fn f${k}(a: [int], b: [int], c: [int], n: int, w: int, k0: int${rich ? ', m: [bool], s: [P]' : ''}${raw ? ', r: bytes, o: bytes' : ''}) -> int <fails> {\n  var t = 0\n  var f = true\n  var d = b\n  ${rich ? 'var one = P { x: 1, y: 2.0 }\n  ' : ''}${body}\n  t + (if f { 0 } else { 1 })\n}`);
    const A = ['p', 'q', 'r'], args = rnd(3) ? A : [pick(A), pick(A), pick(A)], n = tame ? pick([6, 6, 5, 1, 7]) : pick([0, 1, 5, 6, 6, 7]);
    const run = `f${k}(${args.join(', ')}, ${n}, ${rnd(12) ? 1 + rnd(3) : -rnd(2)}, ${pick([0, 0, 1, 2, -1, '9223372036854775807', '9007199254740991'])}${rich ? ', bs, ss' : ''}${raw ? `, ${pick(['u, v', 'u, v', 'v, u'])}` : ''})`, more = (raw ? `\n  let u = filled(${pick([24, 24, 32, 48, 48, 7, 200])})\n  let v = ${pick(['filled(24)', 'filled(48)', 'filled(32)', 'u', 'slice(u, len(u) / 3, len(u)) or u', 'slice(u, 0, len(u) / 2) or u'])}` : '') + (rich ? '\n  var bs = array(6, true)\n  var ss = [P { x: 1, y: 1.0 }, P { x: 2, y: 2.0 }, P { x: 3, y: 3.0 }, P { x: 4, y: 4.0 }, P { x: 5, y: 5.0 }, P { x: 6, y: 6.0 }]' : ''), show = `print(p, q, r${rich ? ', bs, ss' : ''}${raw ? ', u, v' : ''})`;
    if (rnd(2)) {     // arrays made inside the attempt need no undo log: loops that write them may run unchecked
      out.push(`fn go${k}() -> int <fails> {\n  var p = [1, 2, 3, 4, 5, 6]\n  var q = [9, 8, 7, 6, 5, 4]\n  var r = array(${tame ? pick([6, 6, 6, 20, 5]) : pick([6, 6, 20, 3])}, 2)${more}\n  let x = ${run}\n  print(${k}, x)\n  ${show}\n  x\n}\nprint(go${k}() or -77)`); continue;
    }
    out.push(`fn go${k}() {\n  var p = [1, 2, 3, 4, 5, 6]\n  var q = [9, 8, 7, 6, 5, 4]\n  var r = array(${tame ? pick([6, 6, 6, 20, 5]) : pick([6, 6, 20, 3])}, 2)${more}\n  ${rnd(2) ? `print(${k}, ${run} or -77)` : `try { let x = ${run}; print(${k}, x)${rnd(2) ? '; if x % 2 == 0 { fail }' : ''} } else { print(${k}, "undone") }`}\n  ${show}\n}\ngo${k}()`);
  }
  return out.join('\n');
}
// One small program for each thing that keeps the unchecked copy honest: without that condition, it gives a wrong answer.
const call = (f, a) => `fn go() -> int <fails> { ${a} }\nprint(go() or -77)`;
const CASES = {
  'a place that what is at another place says': `fn f(a: [int], b: [int]) -> int {\n  var t = 0\n  for i in 0..len(a) { try { t += b[a[i]] * 2 } else { t -= 7 } }\n  for x in a { t = t * 3 + (b[a[x]] or 5) }\n  t\n}\nprint(f([0, 2, 3, -1, 1, 9223372036854775807, 100000], [5, 6, 7]))`,
  'an index that wraps around to a good one': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for i in 1..n { t += a[i * k * k] }\n  t\n}\n${call('f', 'f([7, 8, 9], 3, 4294967296)')}`,
  'places worked out by shifts and masks': `fn f(a: [int], b: [int], from: int, n: int) -> int <fails> {\n  var t = 0\n  for i in from..n { b[i >> 2] += 1; b[i & 3] += 10; t = t * 3 % 10007 + a[(i >> 1) & 3] + a[(i + 1) >> 2] }\n  t\n}\nlet b = [0, 0, 0, 0, 0]\nfor z in [0, 1, -1, -2, 2147483640, 4294967296, -4294967296] { for k in 0..5 { print(f([5, 6, 7, 8], b, z, z + k * 5) or -77, b) } }`,
  'places worked out by dividing': `fn f(a: [int], b: [int], from: int, n: int) -> int <fails> {\n  var t = 0\n  for i in from..n { b[i / 4] += 1; b[i % 5] += 10; t = t * 3 % 10007 + a[i / 3 % 4] + a[(i + 1) / 5] }\n  t\n}\nlet b = [0, 0, 0, 0, 0]\nfor z in [0, 1, -1, -2, -3, 2147483640, 4294967296, -4294967296] { for k in 0..5 { print(f([5, 6, 7, 8], b, z, z + k * 5) or -77, b) } }`,
  'places worked out by a shift that is too far': `fn f(a: [int], k: int, n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { t += a[(i * k) >> 3] + 1 }\n  t\n}\nfor k in [1, 2, 8, 1073741824, 2147483648, 4294967296, 8589934592, 1099511627776, 4611686018427387904] { print(f([1, 2, 3, 4], k, 2) or -77, f([1, 2, 3, 4], k, 3) or -77, f([1, 2, 3, 4], k, 8) or -77) }`,
  // is copying a list for undoing worth it, for so many rounds? How many there are takes sums that ask something themselves
  'inner loops that end at a sum': `fn f(a: [float], c: [float], n: int, k: int) -> float <fails> {\n  var s = 0.1\n  for i in 0..3 { for j in k..n - k { let v: float = float(j) * 3.25 - c[0]; s += v }; a[i] = a[i] * 0.5 + s }\n  s\n}\nlet a = [1.0, 2.0, 3.0]\nfor n in [0, 3, 9, 40] { for k in [-2, 0, 1, 5] { print(f(a, [0.5], n, k) or -1.0, f(a, [], n, k) or -1.0, a) } }\nprint(f(a, [0.5], 4611686018427387000, 4611686018427387000 / 2 - 4) or -1.0, a)`,
  'inner loops between two sums': `fn f(a: [int], c: [int], n: int, m: int, k: int) -> int <fails> {\n  var t = 0\n  for i in 1..m + 1 { for j in k + 1..n * k - 1 { t = (t * 3 + c[j]) % 10007 }; for j in 0..min(n + k, m * 2) { t = (t + c[j]) % 10007 }; a[i] = a[i] + t }\n  t\n}\nlet a = [1, 2, 3, 4, 5]\nlet c = array(60, 3)\nfor n in [0, 3, 9] { for m in [1, 4] { for k in [-1, 0, 2, 6] { print(f(a, c, n, m, k) or -1, a) } } }`,
  // `xs[i] or 0` in a loop: natively, where the elements are is read once before the loop, unless the list can move or be another one in there
  'read with or, while it grows': `fn f(a: [int], n: int) -> int { var t = 0; for i in 0..n { push(a, i * 7); t = (t * 3 + (a[i * 2] or 5)) % 10007 }; t }\nprint(f([1, 2], 9), f([], 700))`,
  'read with or, while a function makes it longer': `fn more(x: [int], k: int) { if k % 3 == 0 { push(x, k); push(x, k) } }\nfn f(a: [int], b: [int], n: int) -> int { var t = 0; for i in 0..n { more(b, i); t = (t * 3 + (a[i] or 5)) % 10007 }; t }\nlet x = [4, 5]\nprint(f(x, x, 9), f(x, [1], 400), f(x, x, 400), len(x))`,
  'read with or, while it gets shorter': `fn f(a: [int], n: int) -> int { var t = 0; for i in 0..n { t = (t * 3 + (a[i] or 5) + (pop(a) or 100)) % 10007 }; t }\nprint(f([1, 2, 3, 4, 5], 9))`,
  'read with or, and then another list': `fn f(a: [int], b: [int], n: int) -> int { var x = a; var t = 0; for i in 0..n { t = (t * 3 + (x[i] or 5)) % 10007; if i % 4 == 2 { x = if i % 8 == 2 { b } else { [i, i, i, i, i, i, i] } } }; t }\nprint(f([1, 2, 3], [4, 5, 6, 7, 8, 9], 20))`,
  'read with or, and a function puts another there': `var g = [1, 2, 3]\nfn other(k: int) { for j in 0..1 { if k % 4 == 1 { g = [k, k + 1, k, k, k, k] } } }\nfn f(n: int) -> int { var t = 0; for i in 0..n { t = (t * 3 + (g[i] or 5)) % 10007; other(i) }; t }\nprint(f(30))\nvar t = 0\nfor i in 0..9 { t = t * 3 + (g[i] or 5); other(i) }\nprint(t)`,
  'read with or, and longer after the loop': `fn f(a: [int], n: int) -> int { var t = 0; for i in 0..n { t = (t * 3 + (a[i] or 5)) % 10007 }; for i in 0..n { push(a, i) }; t = t * 3 + (a[n + 2] or 5) + (a[1] or 7); if n > 3 { t = t * 3 + (pop(a) or 9) }; let k = 2 * n - 1; t * 7 + (a[k] or 5) }\nprint(f([1, 2, 3], 20), f([], 1), f([5, 6], 900))`,
  'read with or, a list of each round': `fn f(a: [[int]], n: int) -> int { var t = 0; for i in 0..n { let r = [i, i * 2]; let q = a[i] or r; for j in 0..4 { t = (t * 3 + (r[j] or 5) + (q[j] or 7)) % 10007 }; push(r, 9); for z in a { t += z[i] or 1 } }; t }\nprint(f([[1, 2, 3], [4], []], 5))`,
  'read with or, while a list is matched': `enum E { None, Some(xs: [int]) }\nfn f(e: [E], n: int) -> int { var t = 0; for i in 0..n { let k = e[i % 2] or E.None; match k { None => { t += 1 }, Some(xs) => { t = (t * 3 + (xs[i] or 5)) % 10007 } } }; t }\nprint(f([E.Some([1, 2, 3]), E.None], 7), f([E.None, E.Some([4])], 7), f([], 3))`,
  'read with or, in a while loop that a failure leaves': `fn f(a: [int], n: int) -> int { var t = 0; var i = 0; while i < n { try { push(a, 3); if (a[i] or 9) == 3 { fail }; t += a[i + 1] or 4 } else { t += (a[i] or 7) * 10 }; i += 1 }; t * 100 + len(a) }\nprint(f([1, 3, 4], 9))`,
  'arithmetic outside the indexes': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 9007199254740990\n  for i in 0..n { t += a[i]; a[i] = i }\n  t\n}\n${call('f', 'f([1, 1, 1], 3)')}`,
  'a step backwards': `fn f(a: [int], n: int, w: int) -> int <fails> {\n  var i = 1\n  var t = 0\n  var c = 0\n  while i < n { c += 1; if c > 3 { break }; t += a[i] + 1; i += w }\n  t\n}\n${call('f', 'f([1, 1, 1], 3, -1)')}`,
  'a step of zero': `fn f(a: [int], n: int, w: int) -> int <fails> {\n  var i = 0\n  var t = 0\n  while i < n { t = a[i]; i += w }\n  t\n}\n${call('f', 'f([1, 1, 1], 3, 0)')}`,
  'a continue that skips the step': `fn f(a: [int], n: int) -> int <fails> {\n  var i = 0\n  var t = 0\n  while i < n { if a[i] == 2 { continue }; t += a[i]; i += 1 }\n  t\n}\n${call('f', 'f([1, 2, 1], 3)')}`,
  'a counter used after its loop': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for k in 0..2 { var i = 0; while i < n { t += a[i]; i += 1 }; t += a[i] + 5 }\n  t\n}\n${call('f', 'f([1, 2, 1], 3)')}`,
  'a counter moved twice': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  var i = 0\n  while i < n { i += 2; t += a[i] + 1; i += 1 }\n  t\n}\n${call('f', 'f([1, 2], 2)')}`,
  'an array that grows': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { push(a, i); a[i] = 50; t += a[i] + len(a) }\n  t + a[0]\n}\nfn go() -> int <fails> { var a = [1, 2, 3]; let x = f(a, 3); print(a); x }\nprint(go() or -77)`,
  'an array that shrinks': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { t += a[i] + pop(a) }\n  t\n}\n${call('f', 'var a = [1, 2, 3, 4]; f(a, 4)')}`,
  'a name for another array': `fn f(a: [int], b: [int], n: int) -> int <fails> {\n  var t = 0\n  var d = a\n  for i in 0..n { t += d[i] + 1; d = b }\n  t\n}\n${call('f', 'f([1, 2, 3], [4], 3)')}`,
  'an index that is reassigned': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { var j = 0; if i > 1 { j = 40 }; t += a[j] + 1 }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'if let: a new value each round': `fn id(x: int) -> int { x }\nfn f(a: [int], b: [int], n: int) -> int <fails> {\n  var t = 0\n  for k in 0..2 {\n    t += id(k)\n    for i in 0..n { if let x = a[i] { t += b[x] } }\n    a[id(3)] = 90000000\n  }\n  t\n}\n${call('f', 'var a = [0, 1, 2, 3]; f(a, [5, 6, 7, 8], 4)')}`,
  'a guard that lets one too many through': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x >= 0 { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard at the top that lets one too many through': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x <= n - 1 { t += a[x + 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard that needs a gap': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > 0 { t += a[x - 2] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of a guard': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > 0 { t += 1 } else { t += a[x - 1] } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of two guards': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x < 1 && t > 5 { t += 1 } else { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'either of two guards': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > 0 || t >= 0 { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the right side of ||': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > 0 || a[x - 1] != 12345 { t += 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the left side of &&': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if a[(x - 1) * k] != 12345 && x > 0 { t += 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 2, 100000000000)')}`,
  'not a guard': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if !(x > 0) { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard on an equal value': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x != 0 { t += 1 } else { t += a[x + 3] } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a condition that fails takes the else': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if 10 / x > 100 || x < 1 { t += 1 } else { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of <': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x < 0 { t += 1 } else { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of <=': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x <= -1 { t += 1 } else { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of >': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > n - 1 { t += 1 } else { t += a[x + 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of >=': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x >= n { t += 1 } else { t += a[x + 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'the other side of ==': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x == 1 { t += 1 } else { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a low guard says nothing about the top': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x >= 0 { t += a[x + 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a high guard says nothing about the bottom': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x <= 2 { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard with a variable taken away, at the top': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..5 { if x - k < n { t += a[x] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 1)')}`,
  'a guard with a variable added, at the bottom': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x + k > 0 { t += a[x - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 1)')}`,
  'a counter guarded before its loop': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  var j = 0; for x in 0..1 { if j < 1 { while j < 9 { t += a[j] + 1; j += 1 } } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'after the guard': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x > 0 { t += 1 }; t += a[x - 1] + 1 }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guarded variable that changes': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { var j = x; if j >= 0 && j < n { j = 50; t += a[j] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a counter guarded before it counts': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  var j = 1; for x in 0..2 { j = 1; if j > 0 && j < n { while j < 9 { j += 1 }; t += a[j] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a let outside the guard that overflows': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { let i = x * k; if x < 1 { t += a[i] } else { t += i % 7 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 9223372036854775807)')}`,
  'a let outside the guard that goes past 2^53': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { let i = x * k; if x < 1 { t += a[i] } else { t += i % 1000 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 9007199254740991)')}`,
  'a guard with a variable added': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x + k < n { t += a[x + k + 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 1)')}`,
  'a guard with a variable taken away': `fn f(a: [int], n: int, k: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { if x - k >= 0 { t += a[x - k - 1] + 1 } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3, 1)')}`,
  'a guard with an amount that varies': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { for y in 0..3 { if x + y < n { t += a[x + 2] + 1 } } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard with an amount taken away that varies': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { for y in 0..3 { if x - y >= 0 { t += a[x - 2] + 1 } } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'a guard against something that varies': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for x in 0..n { for y in 0..3 { if x > y { t += a[x - 3] + 1 } } }\n  t\n}\n${call('f', 'f([1, 2, 3], 3)')}`,
  'guards that hold': `fn f(a: [int], b: [int], w: int, h: int) -> int <fails> {\n  var t = 0\n  for y in 0..h { for x in 0..w { let i = y * w + x; var s = a[i]; if x > 0 { s += a[i - 1] }; if x < w - 1 { s += a[i + 1] }; if !(y <= 0) { s += a[i - w] }; if h > y + 1 { s += a[i + w] }; if x == 0 || a[i - 1] > 3 { s += 1 }; let q = x * 3 - 4; if q >= 0 && q < len(a) { s += a[q] }; b[i] = s } }; for v in b { t = t * 3 % 1000003 + v }\n  t\n}\n${call('f', 'f([1, 2, 3, 4, 5, 6], [0, 0, 0, 0, 0, 0], 3, 2)')}`,
  'the last of four bytes': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { write_i32(b, i, 7 + i); t += read_i32(b, n - 1 - i) % 100 }\n  t\n}\nfn go() -> int <fails> { let b = filled(10); let x = f(b, 7); print(b, x); f(b, 8) }\nprint(go() or -77)`,
  'the last of eight bytes': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, n: int) -> float <fails> {\n  var t = 0.0\n  for i in 0..n { write_f64(b, 8 * i, float(i) + 0.5); t += read_f64(b, 8 * (n - 1 - i)) }\n  t\n}\nfn go() -> int <fails> { let b = filled(31); print(f(b, 3), b); let x = f(b, 4); 1 }\nprint(go() or -77)`,
  'both places of a copy': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int, k: int) -> int <fails> {\n  for i in 0..n { copy_bytes(b, 4 * i, c, 4 * i + k, 4) }\n  n\n}\nfn go() -> int <fails> { let b = filled(16); let c = filled(16); print(f(b, c, 3, 4), b, f(b, c, 4, 0), b, f(c, b, 4, 1) or 5, f(b, c, 4, -1) or 6, f(b, slice(c, 0, 8), 3, 0) or 7, f(slice(b, 0, 8), c, 3, 0) or 8); print(b, c); 1 }\nprint(go() or -77)`,
  'how many a copy takes': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int, k: int) -> int <fails> {\n  for i in 0..n { copy_bytes(b, i, c, 2 * i, k) }\n  n\n}\nfn go() -> int <fails> { let b = filled(16); let c = filled(20); print(f(b, c, 8, 6), b, f(b, c, 8, 0), f(b, c, 8, 9) or 5, f(b, c, 8, -1) or 6, f(b, c, 10, 2), f(b, c, 10, 3) or 7, f(b, c, 16, -3) or 8, f(b, c, 11, 0), f(b, c, 12, 0) or 9, b); 1 }\nprint(go() or -77)`,
  'slices that share some bytes': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { write_i32(b, 4 * i, t + i); t += read_i32(c, 4 * i) + 1 }\n  t\n}\nfn go() -> int <fails> { let b = filled(64); let x = f(slice(b, 4, 64), slice(b, 0, 60), 15); print(x, b); let y = f(slice(b, 0, 60), slice(b, 4, 64), 15); print(y, b); let z = f(slice(b, 0, 32), slice(b, 32, 64), 8); print(z, b); f(b, b, 16) }\nprint(go() or -77)`,
  'bytes and a list side by side': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, xs: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { xs[i] = read_i32(b, 4 * i) % 1000; write_i32(b, 4 * (n - 1 - i), xs[i] + t); t += xs[i] }\n  t\n}\nfn go() -> int <fails> { let b = filled(40); let xs = array(10, 0); let x = f(b, xs, 10); print(x, b, xs); f(b, xs, 11) }\nprint(go() or -77)`,
  'a name for other bytes': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int) -> int <fails> {\n  var d = b\n  for i in 0..n { write_i32(d, 4 * i, i); if i == 1 { d = c } }\n  n\n}\nfn go() -> int <fails> { let b = filled(16); let c = filled(8); print(f(b, filled(16), 4), b); f(b, c, 4) }\nprint(go() or -77)`,
  'bytes that are undone': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, n: int) -> int <fails> {\n  try { for i in 0..n { write_i32(b, 4 * i, i); b[4 * i + 3] = 9 }; if n > 2 { fail } } else { return 5 }\n  6\n}\nfn go() -> int <fails> { let b = filled(1000); print(f(b, 2), f(b, 3), f(b, 250), f(b, 251)); print(b[0], b[4], b[8], b[999], read_i32(b, 996)); let s = slice(b, 8, 40); print(f(s, 8), f(s, 2), f(s, 9), s, b[8], b[47]); 1 }\nprint(go() or -77)`,
  'undone, though only some are written each round': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int) -> int {\n  var t = 0\n  for k in 0..4 { try { for i in 0..n { copy_bytes(b, 16 * i, c, 16 * (n - 1 - i), 16); b[i] = k }; if k % 2 == 0 { fail }; t += 1 } else { t += 10 } }\n  t\n}\nfn go() -> int <fails> { let b = filled(160); let c = filled(160); print(f(b, c, 10), b[0], b[9], b[16], b[159], f(b, slice(b, 16, 160), 9), b[0], b[9], b[16], b[159]); f(b, c, 11) }\nprint(go() or -77)`,
  'a copy from a place that only a list knows': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, at: [int], n: int) -> int <fails> {\n  for i in 0..n { copy_bytes(b, 4 * i, c, at[i], 4); b[at[i]] = i }\n  n\n}\nfn go() -> int <fails> { let b = filled(16); let c = filled(16); print(f(b, c, [12, 3, 8, 0], 4), b, f(b, c, [12, 13, 8, 0], 4) or 5, f(b, c, [1, -1, 8, 0], 4) or 6, b); f(c, b, [1, 2, 3, 16], 4) }\nprint(go() or -77)`,
  'slices one number apart': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, c: bytes, n: int) -> int <fails> {\n  for i in 0..n { write_i32(b, 4 * i, read_i32(c, 4 * i) + 1) }\n  n\n}\nfn g(b: bytes, c: bytes, n: int) -> int <fails> {\n  for i in 0..n { b[i] = c[i] + 1 }\n  n\n}\nfn go() -> int <fails> { let b = filled(400); let x = f(slice(b, 4, 400), slice(b, 0, 396), 99); print(b[4], b[396], read_i32(b, 200)); let y = g(slice(b, 1, 400), slice(b, 0, 399), 399); print(b[1], b[100], b[399]); let z = g(slice(b, 0, 399), slice(b, 1, 400), 399); print(b[0], b[100], b[398]); g(b, slice(b, 200, 400), 200) }\nprint(go() or -77)`,
  'bytes that are undone, when some rounds may be left out': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(b: bytes, n: int, k: int) -> int <fails> {\n  try { for i in 0..n { if i == k { break }; write_i32(b, 4 * i, i); b[4 * i + 3] = 9 }; if n > 2 { fail } } else { return 5 }\n  6\n}\nfn go() -> int <fails> { let b = filled(1000); print(f(b, 2, 9), f(b, 3, 9), f(b, 250, 200), f(b, 250, 250), f(b, 251, 300), f(b, 251, 240)); print(b[0], b[4], b[8], b[999], read_i32(b, 996), read_i32(b, 960)); let s = slice(b, 8, 40); print(f(s, 8, 9), f(s, 2, 1), f(s, 9, 3), s, b[8], b[47]); 1 }\nprint(go() or -77)`,
  'a condition that writes, and then fails': `fn f(a: [int], b: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { if { a[i] = i + 10; b[i + 1] > 0 } { t += 1 } else { t += 10 } }\n  t\n}\n${call('f', 'var a = [1, 2, 3, 4]; let x = f(a, [5, 0, 7], 4); print(a); x')}`,
  'a condition that writes, and then fails at a place from a list': `fn f(a: [int], b: [int], m: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { if { a[i] = i + 10; b[m[i]] > 0 } { t += 1 } else { t += 10 } }\n  t\n}\n${call('f', 'var a = [1, 2, 3, 4]; let x = f(a, [5, 0, 7], [2, 3, 0, 9], 4); print(a); x')}`,
  'a condition that writes, and cannot fail': `fn f(a: [int], b: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { if { try { a[i] = i + 10; b[i + 1] = 7 } else { t += 100 }; t < 150 } { t += 1; b[i] = a[i] } else { t += 10 } }\n  t\n}\n${call('f', 'var a = [1, 2, 3, 4]; let b = [5, 0, 7]; let x = f(a, b, 3); print(a, b); x')}`,
  'a small function with a contract in a condition': `fn big(x: int, low: int) -> bool requires x >= low { x > 2 * low + 1 }\nfn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  for i in 0..n { let x = a[i]; if x > 1 && big(x, 2) { t += x } else { a[i] = t } }\n  t\n}\n${call('f', 'var a = [1, 2, 9, 7, 0, 6]; let x = f(a, 6); print(a); f(a, 7) or x')}`,
  'two copies in one try, the second from what is too short': `fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }\nfn f(d: bytes, r: bytes, s: bytes, at: [int], n: int) -> int {\n  var t = 0\n  for i in 0..n { try { let to = 8 * (at[i % 3] + i / 3); copy_bytes(d, to, r, 8 * i, 8); copy_bytes(d, to + 4, s, 2 * i, 2); at[i % 3] += 1 } else { t += 1 } }\n  t\n}\nfn go() -> int <fails> { for k in 0..14 { let d = new_bytes(200); let at = [0, 5, 9]; print(k, f(d, filled(80), filled(2 * k + 1), at, 10), d, at) }; for k in 0..4 { let d = new_bytes(100 + 20 * k); let at = [0, 5, 9]; print(k, f(d, filled(80), filled(30), at, 10), d, at) }; 1 }\nprint(go() or -77)`,
  'writes that are undone': `fn f(a: [int], n: int) -> int <fails> {\n  var t = 0\n  try { for i in 0..n { a[i] = 9 }; if n > 2 { fail } } else { t = 1 }\n  for i in 0..n { t += a[i] }\n  t\n}\n${call('f', 'var a = [1, 2, 3]; f(a, 3)')}`,
};
// Loops whose unchecked copy has to be the one that runs. (A test that can never hold costs nothing but time, so nothing else here would notice.) What
// each is given, what it does, what it's called with: b is a list of zeros, long enough for it, and c bytes
const TAKEN = {
  'a plain loop': ['for i in 0..n { a[i] += i }', 1], 'two lists': ['for i in 0..n { b[i] = a[i] * 2 }', 'n'], 'neighbours': ['for i in 1..n - 1 { b[i] = a[i - 1] + a[i + 1] }', 'n'],
  'backwards': ['var i = n - 1; while i >= 0 { s += a[i] * i; a[i] = 3; i -= 1 }', 1], 'rows': ['let w = n / 8; for y in 0..8 { for x in 0..w { a[y * w + x] += x } }', 1],
  'three bytes from four numbers': ['let out = new_bytes(n / 4 * 3); var o = 0; var i = 0; while i + 3 < n { let v = b[c[i]] * 64 + b[c[i + 3]]; out[o] = v / 256; out[o + 1] = v % 256; out[o + 2] = v; i += 4; o += 3 }; s = len(out)', 256],
  'four bytes from three': ['let out = new_bytes((n + 2) / 3 * 4); var o = 0; var i = 0; while i + 2 < n { let v = c[i] * 65536 + c[i + 1] * 256 + c[i + 2]; out[o] = c[v / 262144]; out[o + 1] = c[(v / 4096) % 64]; out[o + 3] = c[v % 64]; i += 3; o += 4 }', 1],
  'places by shifts and masks': ['for i in 0..n { b[(a[i] >> 2) & 7] += 1; b[i & 3] += 2 }', 8], 'one for every 64': ['for i in 0..n { a[i] = i; b[i / 64] += 1; b[i >> 6] += 2 }', 'n / 64 + 1'], 'what is left after dividing': ['for i in 0..n { b[i % 10] += i }', 10],
  'two lists that fill up together': ['var k = 0; for i in 0..n { if a[i] % 3 == 0 { b[k] = a[i]; k += 1 } }; var m = 0; for i in 0..n { if i % 5 < 2 { a[m] = i; b[m] = i * 2; m += 1 } }; s = k + m', 'n'],
  'four of them, two by two': ['let d = array(n, 0); let e = array(n, 0); var m = 0; var k = 0; for i in 0..n { if i % 5 < 2 { a[m] = i; b[m] = i * 2; m += 1 } else { d[k] = i; e[k] = i * 3; k += 1 } }; s = m + (d[n / 5] or 0) + (e[0] or 0)', 'n'],
  'three of them': ['let d = array(n, 0); var m = 0; for i in 0..n { if i % 5 < 2 { a[m] = i; b[m] = i * 2; d[m] = i * 3; m += 1 } }; s = m + (d[n / 5] or 0)', 'n'],
  'only those that count': ['var k = 0; for i in 0..n { if a[i] % 3 == 0 { b[k] = a[i]; k += 1 } }; s = k', 'n'], 'up to a part of a number': ['var i = 0; while i < n / 4 { b[i] += 1; i += 1; s += i }', 'n / 4'],
  'a place that may be below 0, and others': ['var k = 0; for i in 0..n { try { s += a[k] } else { s += 1 }; b[i] = k; k = a[i] % 5 - 1 }', 'n'], 'a try in every round': ['for i in 0..n { try { a[i] = 1; b[i] = 2 } else { s += 1 } }', 'n'], 'a function in every round': ['for i in 0..n { put(a, b, i, i * 2) }', 'n'],
};
function takenProgram(names) {
  const f = names.map((x, k) => `fn t${k}(a: [int], b: [int], c: bytes, n: int) -> int <fails> {\n  var s = 0\n  ${TAKEN[x][0]}\n  s\n}`), go = names.map((x, k) => `{ let was = taken(); let r = t${k}(numbers(${/[c]\[/.test(TAKEN[x][0]) ? 64 : 640}), array(m(${TAKEN[x][1]}), 0), letters, many(${/c\[/.test(TAKEN[x][0]) ? 64 : 640})) or -1; print("${k}", r, taken() - was) }`.replace(/m\((.*?)\), 0/, (_, e) => `${String(e).replace(/\bn\b/g, '640')}, 0`));
  return `fn taken() -> int { 123456789 }\nfn numbers(n: int) -> [int] { let a: [int] = []; for i in 0..n { push(a, i * 7 % 101) }; a }\nfn many(n: int) -> int { len(numbers(n)) }\nfn put(a: [int], b: [int], i: int, v: int) { try { a[i] = v; b[i] = v + 1 } else { } }\nlet letters = new_bytes(256)\n${f.join('\n')}\n${go.join('\n')}`;
}
function checkTaken(dir) {
  // (With FIELDS=1 the function in every round is handed a struct with a list in it, and stays a call. With TOP=1 these loops aren't in functions of their own.)
  const names = Object.keys(TAKEN).filter((n) => (!process.env.ONLY || new RegExp(process.env.ONLY).test(n)) && !(process.env.FIELDS && n === 'a function in every round')); if (!names.length || process.env.TOP) return 0;
  const src = takenProgram(names), c = S.compile(src, { official: true, wasm: false }); if (c.errors.length) { console.log(`the loops that have to be quick don't compile: ${c.errors[0].message} (line ${c.errors[0].line})`); return 1; }
  const rep = S.nativeReport(c.ast), exe = path.join(dir, 'q'); let k = 0; if (!rep.ok) { console.log(rep.reason); return 1; }
  rep.ir = rep.ir.replace(/^loop\.fast\d+:$/gm, (l) => `${l}\n  %q.a${++k} = load i64, ptr @q.count\n  %q.b${k} = add i64 %q.a${k}, 1\n  store i64 %q.b${k}, ptr @q.count`).replace(/store i64 123456789, ptr (\S+)/, '%q.now = load i64, ptr @q.count\n  store i64 %q.now, ptr $1') + '\n@q.count = internal global i64 0\n';
  buildNative(S, rep, exe, {}); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }), lines = x.stdout.trim().split('\n').map((l) => l.split(' ').map(Number)); let wrong = 0;
  names.forEach((n, i) => { const l = lines[i]; if (!l || l[0] !== i || l[1] === -1 || !(l[2] > 0)) { wrong++; console.log(`the unchecked copy isn't what runs: ${n} (${l ? l.join(' ') : x.stderr})`); } }); return wrong;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fastloops-')), exe = path.join(dir, 'p'); let bad = 0, done = 0, skipped = 0, copies = 0, undone = 0, ran = 0, wfast = 0, wnests = 0, wruns = 0, wfns = 0; const useNative = process.env.NATIVE !== '0'; if (useNative) bad += checkTaken(dir);
  const cases = Object.entries(CASES).filter(([name]) => !process.env.ONLY || new RegExp(process.env.ONLY).test(name));
  while (cases.length || done < N) {
    // keep only functions that compile, so one bad draw doesn't waste a program
    const one = cases.shift(); let src = one ? one[1] : program(); if (one) { const e = S.compile(src, { official: true }).errors; if (e.length) { console.log(`the case '${one[0]}' doesn't compile: ${e[0].message}`); process.exit(1); } }
    const c0 = S.compile(src, { official: true });
    if (c0.errors.length) {
      const parts = src.split(/\n(?=fn f\d)/); src = parts.filter((p) => !S.compile(p, { official: true }).errors.length).join('\n'); skipped += 1;
    }
    const c = S.compile(src, { official: true }); if (c.errors.length) continue;
    const L = []; let stop = '';
    try { await S.run(src, { official: true, wasm: false, out: (s) => L.push(s) }); } catch (e) { stop = e.message; }
    const want = L.join('\n').trim() + '|' + stop, wrong = (name, got, note) => { if (want === got) return; bad++; if (bad < 4) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH${one ? ` (${one[0]})` : ''} at line ${i}:\n js     ${a.slice(Math.max(0, i - 1), i + 1).join(' // ')}\n ${name} ${b.slice(Math.max(0, i - 1), i + 1).join(' // ')}${note}`); fs.writeFileSync(path.join(os.tmpdir(), `fastloop_bad${bad}.spr`), src); } };
    { const W = []; let ws = ''; const st = { calls: 0, bails: 0 }; try { await S.run(src, { official: true, wasm: 'always', host: { wasmStats: st }, out: (s) => W.push(s) }); } catch (e) { ws = e.message; }
      wrong('wasm', W.join('\n').trim() + '|' + ws, ''); const cw = S.compile(src, { official: true, wasm: 'always' }).wasm; if (cw.error) { console.log('WebAssembly not generated: ' + cw.error); process.exit(1); } wfast += cw.fast || 0; wnests += cw.nests || 0; wfns += cw.fns.length; wruns += st.calls; }
    ran += (want.match(/^\d+ /gm) || []).length; undone += (want.match(/undone|-77/g) || []).length; if (!one) done++;
    if (!useNative) continue;
    const rep = S.nativeReport(c.ast); if (!rep.ok) { console.log('not native: ' + rep.reason); process.exit(1); }
    copies += (rep.ir.match(/^loop\.fast\d+:/gm) || []).length;
    buildNative(S, rep, exe, { portable: !!process.env.VALGRIND, check: !!process.env.VALGRIND });
    const x = process.env.VALGRIND ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', exe], { encoding: 'utf8' }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 });
    wrong('native', x.stdout.trim() + '|' + x.stderr.trim(), ` (exit ${x.status})`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`fast loops: ${done} programs, ${ran} calls (${undone} failed and rolled back), ${copies} native loops with an unchecked copy, ${wfast} in WebAssembly (${wnests} loops, ${wfns} functions, ${wruns} calls finished there), ${bad} runs wrong`);
  process.exit(bad ? 1 : 0);
})();
