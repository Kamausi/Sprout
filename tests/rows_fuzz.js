// Loops that add to a whole row again and again (planRows in src/rows.js), which the backends do several rounds of in one go, natively and in
// WebAssembly, against JavaScript to the last bit: matrices multiplied in either order, with rows that run up, down or into each other, lists
// too short or given twice, few rounds, bounds that hang on another loop's counter, and things in between that forbid it.
//   node tests/rows_fuzz.js [programs] [seed]        (each program holds 10 functions, each called with 14 sizes; count 0: only the cases)
// NATIVE=0, VALGRIND=1 and SPROUT=folder as elsewhere; SHOW=folder keeps the programs.
const path = require('path'), root = path.resolve(process.env.SPROUT || path.join(__dirname, '..')), S = require(path.join(root, 'src/load.js')), { buildNative } = require(path.join(root, 'src/native.js'));
const fs = require('fs'), os = require('os'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// What every program starts with: lists of numbers whose sums show in which order they were added, and a number for all that's in a list, to the last bit.
const HEAD = `let zero = to_int(text(read_file("zero") or new_bytes(0))) or 0
fn list(n: int, k: int) -> [float] { let out: [float] = []; for i in 0..n { push(out, float((i * k + k) % 97 - 40) / 7.0) }; out }
fn sum(xs: [float]) -> int { var h = 7; for x in xs { if abs(x) < 1e15 { let u = floor(x); h = (h * 31 + u % 1000003 + floor((x - float(u)) * 4503599627370496.0) % 1000003 + 2000006) % 1000003 } else { h = (h * 31 + 5) % 1000003 } }; h }
`;
const num = () => pick(['0.5', '1.5', '-0.75', '3.1', '0.1', '2.0', '-1.0']);
function nest(k) {
  const order = pick(['ikj', 'ikj', 'ikj', 'kij', 'kij', 'kj', 'kj']), two = order.length === 3, S1 = two ? 'i' : 'r', lets = { i: [], k: [], j: [] }, slack = pick([0, 0, 0, 1, 3]);
  const small = rnd(8) === 0, n = small ? String(1 + rnd(6)) : 'n', m = small ? String(1 + rnd(9)) : 'm', w = small && rnd(2) ? String(1 + rnd(20)) : 'w', wide = rnd(12) ? (slack ? `(w + ${slack})` : 'w') : pick(['(w - 1)', '(w / 2)', '64', '1', '0']);
  const v = { x: [], own: rnd(3) ? null : 'row' };
  // where the row that's added to starts
  let row = pick([`${S1} * ${wide}`, `${S1} * ${wide}`, `${S1} * ${wide}`, `${wide} * ${S1}`, `(n - 1 - ${S1}) * ${wide}`, `${S1} * ${wide} + r`, `(${S1} + 1) * ${wide} - ${wide}`]); if (!two && rnd(3)) row = pick(['0', 'r', 'r + 1']);
  if (two && rnd(3) === 0) { lets.i.push(`let row = ${row}`); row = 'row'; }
  const along = pick(['j', 'j', 'j', 'j', 'j', 'j', '(w - 1 - j)', 'j * 2', '(j + 1)', '(j - 1)']), target = pick([`${row} + ${along}`, `${along} + ${row}`, `${row} + ${along}`]);
  let from = `k * ${pick(['w', 'w', 'w', 'n', wide])}`; if (rnd(3) === 0) { lets.k.push(`let at = ${from}`); from = 'at'; }
  const read = (l, i) => pick([`${l}[${i}]`, `${l}[${i}]`, `${l}[${i}]`, `(${l}[${i}] or 0.5)`]);
  if (rnd(6)) { lets.k.push(`let x = ${pick([`${read('a', two ? 'i * m + k' : 'k')}`, `${read('a', two ? 'i * m + k' : 'k')} * u`, `float(k) * u`, `${read('a', 'k')} + ${two ? 'float(i)' : 'u'}`, ...(two ? ['float(i * 3 + k) / 7.0'] : [])])}`); v.x.push('x'); }
  if (two && rnd(4) === 0) { lets.i.push(`let y = ${pick([read('a', 'i'), 'float(i) + u', 'sqrt(abs(u)) * 1.5'])}`); v.x.push('y'); }
  const leaf = () => pick([...v.x, ...v.x, 'u', num(), read('b', `${from} + j`), read('b', `${from} + j`), read('b', `j + ${from}`), read('b', 'j'), 'float(j)', `float(k)`, read('a', 'k'), ...(two ? ['float(i)'] : [])]);
  const value = (d) => (d ? pick([() => `${value(d - 1)} * ${value(0)}`, () => `(${value(d - 1)} + ${value(0)})`, () => `${value(0)} * ${value(0)}`, () => `sqrt(abs(${value(d - 1)}))`, () => `-(${value(d - 1)})`, () => `(${value(d - 1)} - ${value(0)})`, () => `${value(0)} / ${pick(['7.0', '(u + 9.0)', leaf()])}`])() : leaf());
  if (rnd(5) === 0) { lets.j.push(`let z = ${value(1)}`); v.x.push('z', 'z'); }
  const body = [...lets.j, `c[${target}] ${pick(['+=', '+=', '+=', '-='])} ${rnd(3) ? `${v.x[0] || 'u'} * ${read('b', `${from} + j`)}` : value(1 + rnd(2))}`];
  if (rnd(4) === 0) body.push(`d[${pick([target, two ? `i * w + j` : 'j', 'j', 'j + 1'])}] ${pick(['+=', '-='])} ${value(1)}`);
  // what's in the way
  const odd = rnd(3) === 0 ? pick(['first', 'last', 'read', 'set', 'if', 'triangle', 'triangle2', 'push', 'times', 'n', 'break', 'global']) : '';
  if (odd === 'first') body.unshift(`s += ${value(0)}`); if (odd === 'last') body.push(`s = s * 0.5 + ${value(0)}`); if (odd === 'read') body.push(`b[j] = c[${target}] * 0.5`); if (odd === 'set') body.push(`d[j] = ${value(1)}`); if (odd === 'times') body.push(`d[j] *= ${num()}`);
  if (odd === 'if') body[body.length - 1] = `if j != 3 { ${body[body.length - 1]} }`; if (odd === 'push') body.push('if j == 7 { push(d, 1.0) }'); if (odd === 'break') body.push('if j == 9 { break }'); if (odd === 'n') body.push('if j == 5 { t += 1 }');
  const lo = () => pick(['0', '0', '0', '0', '1', 'r', '2']), J = `for j in ${odd === 'triangle' ? 'k' : lo()}..${odd === 'n' ? `${w} - t` : pick([w, w, w, w, `${w} - 1`])} { ${body.join('; ')} }`, K = (x) => `for k in ${lo()}..${odd === 'triangle2' && two ? (order === 'ikj' ? 'i' : m) : m} { ${[...(order === 'kij' && two ? [] : lets.i.filter(() => !two)), ...lets.k.filter((l) => order !== 'kij' || !/\bi\b|\brow\b|\by\b/.test(l)), x].join('; ')} }`;
  const late = lets.k.filter((l) => order === 'kij' && /\bi\b|\brow\b|\by\b/.test(l)), I = (x) => `for i in ${lo()}..${n} { ${[...lets.i, ...late, x].join('; ')}${odd === 'global' ? '; s += 1.0' : ''} }`;
  let loops = order === 'ikj' ? I(K(J)) : order === 'kij' ? K(I(J)) : K(J); const how = rnd(5);
  if (how < 2) loops = `try { ${loops} } else { s = 77.0 }`; if (how === 2) loops = loops.replace(/\{ (c\[[^{}]*) \}/, (_, x) => `{ try { ${x} } else { } }`); if (rnd(6) === 0) loops = `for q in 0..${pick(['2', '3', 'r + 1'])} { ${loops} }`;
  const twice = rnd(5) === 0, lists = twice ? pick([['A', 'B', 'A', 'D'], ['A', 'B', 'B', 'D'], ['A', 'B', 'C', 'C'], ['A', 'A', 'C', 'D'], ['A', 'B', 'C', 'B'], ['A', 'B', 'C', 'A']]) : ['A', 'B', 'C', 'D'], short = rnd(4) === 0 ? pick(['A', 'B', 'C', 'D']) : '';
  const len = (l, x) => (l === short ? `${x} - ${pick([1, 1, 2, 9])}` : x), big = '(n + r + 2) * (w + 4) * 2 + 70';
  return `fn f${k}(a: [float], b: [float], c: [float], d: [float], n: int, m: int, w: int, r: int, u: float) -> float <fails> {\n  var s = 0.1\n  var t = 0\n  ${loops}\n  s + float(t)\n}
fn go${k}(n: int, m: int, w: int, r: int) {
  let A = list(${len('A', '(n + 1) * (m + 1) + m')}, 3); let B = list(${len('B', '(m + 2) * (w + n + 4)')}, 5); let C = list(${len('C', big)}, 7); let D = list(${len('D', big)}, 11)
  let s = f${k}(${lists.join(', ')}, n, m, w, r, 1.25) or -7.0
  print(${k}, n, m, w, r, s, sum(A), sum(B), sum(C), sum(D))
}
`;
}
const SIZES = () => [...[[5, 9, 17, 0], [4, 4, 16, 1], [9, 13, 8, 0], [2, 4, 40, 1], [0, 5, 9, 0], [5, 0, 9, 1], [5, 5, 0, 0], [1, 1, 33, 0], [3, 3, 7, 1]], ...Array.from({ length: 5 }, () => [rnd(12), rnd(14), rnd(45), rnd(3)])];
const calls = (k) => `for q in [${SIZES().map((s) => s.reduce((a, b) => a * 100 + b, 0)).join(', ')}] { go${k}(q / 1000000 + zero, q / 10000 % 100, q / 100 % 100 + zero, q % 100) }\n`;
const program = () => { const fns = []; for (let k = 0; fns.length < 10 && k < 60; k++) { const f = nest(k); if (S.compile(HEAD + f, {}).errors.length) { dropped++; if (process.env.WHY) console.log(S.compile(HEAD + f, {}).errors[0].message + '\n' + f); } else fns.push(f + calls(k)); } return HEAD + fns.join(''); };
let dropped = 0;
const run = async (src, o) => { const out = []; let r = null; try { r = await S.run(src, { ...o, out: (x) => out.push(x) }); } catch (e) { out.push('! ' + e.message); } return [out.join('\n'), r]; };
// One nest for each thing that has to hold. [the loops, which lists (A B C D), the sizes [n, m, w, r]]
const BIG = [[5, 9, 17, 0], [4, 4, 16, 1], [9, 13, 8, 2], [2, 4, 40, 1], [8, 8, 33, 3], [1, 1, 33, 0], [3, 3, 7, 1], [6, 5, 15, 2]], IKJ = (set, x = 'a[i * m + k]', between = '') => `for i in 0..n { ${between} for k in 0..m { let x = ${x}; for j in 0..w { ${set} } } }`;
const N1 = {
  'rows of a product': [IKJ('c[i * w + j] += x * b[k * w + j]')],
  'the other way round': ['for k in 0..m { for i in 0..n { let x = a[i * m + k]; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'one row': ['for k in 0..m { let x = a[k]; for j in 0..w { c[j + r] += x * b[k * w + j] } }'],
  'few of everything': [IKJ('c[i * w + j] += x * b[k * w + j]'), 'ABCD', [[0, 3, 9, 0], [3, 0, 9, 0], [3, 3, 0, 0], [1, 9, 9, 0], [2, 1, 9, 0], [3, 2, 8, 0], [4, 3, 7, 0], [5, 5, 9, 0], [6, 6, 10, 0], [7, 7, 11, 0]]],
  'rows that meet': [IKJ('c[i * r + j] += x * b[k * w + j]'), 'ABCD', [[5, 9, 17, 1], [9, 13, 12, 11], [8, 8, 16, 8], [8, 5, 20, 19], [6, 9, 9, 0]]],
  'rows that meet, the other way round': ['for k in 0..m { for i in 0..n { let x = a[i * m + k]; for j in 0..w { c[i * r + j] += x * b[k * w + j] } } }', 'ABCD', [[5, 9, 17, 1], [9, 13, 12, 11], [8, 8, 16, 8], [8, 5, 20, 19]]],
  'rows that meet, going down': [IKJ('c[(n - 1 - i) * r + j] += x * b[k * w + j]'), 'ABCD', [[5, 9, 17, 1], [9, 13, 12, 11], [8, 5, 20, 19], [8, 5, 20, 20]]],
  'rows that meet, by a number below 0': [`let z = 0 - r; ${IKJ('c[i * z + j + n * w] += x * b[k * w + j]')}`, 'ABCD', [[5, 9, 17, 1], [9, 13, 12, 11], [8, 5, 20, 19], [8, 5, 20, 20]]],
  'rows that end before they start': ['for i in 0..n { for k in 0..m { let x = a[i * m + k]; for j in 3..w { c[i * w + j] += x * b[k * w + j] } } }', 'ABCD', [[5, 9, 0, 0], [5, 9, 1, 0], [5, 9, 3, 0], [5, 9, 4, 0], [5, 9, 20, 0]]],
  'rows going down': [IKJ('c[(n - 1 - i) * w + j] += x * b[k * w + j]')],
  'rows with room between them': [IKJ('c[i * 64 + j + r] += x * b[k * w + j]')],
  'rows closer than they are long, by a number': [IKJ('c[i * 16 + j] += x * b[k * w + j]'), 'ABCD', [[5, 9, 17, 0], [5, 9, 16, 0], [9, 5, 40, 0]]],
  'every other place': [IKJ('c[i * w * 2 + j * 2] += x * b[k * w + j]')],
  'every other place, too close': [IKJ('c[i * w + j * 2] += x * b[k * w + j]')],
  'places from the end': [IKJ('c[i * w + (w - 1 - j)] += x * b[k * w + j]')],
  'both loops add to one row': [IKJ('c[j] += x * b[k * w + j]')],
  'neither loop adds to one row': [IKJ('c[i * w + k + j] += x * b[k * w + j]')],
  'a is c': [IKJ('c[i * w + j] += x * b[k * w + j]'), 'CBCD'],
  'b is c': [IKJ('c[i * w + j] += x * b[k * w + j]'), 'ACCD'],
  'b is c, one row': ['for k in 0..m { let x = a[k]; for j in 0..w { c[j + w * r] += x * b[k * w + j] } }', 'ACCD'],
  'd is c': [IKJ('c[i * w + j] += x * b[k * w + j]; d[i * w + j] -= x * 0.3'), 'ABCC'],
  'd is b': [IKJ('c[i * w + j] += x * b[k * w + j]; d[i * w + j] -= x * 0.3'), 'ABCB'],
  'a is b': [IKJ('c[i * w + j] += x * b[k * w + j]'), 'AACD'],
  'two lists': [IKJ('c[i * w + j] += x * b[k * w + j]; d[i * w + j + 1] -= x * b[k * w + j] / 3.0')],
  'two lists, one of them meets': [IKJ('c[i * w + j] += x * b[k * w + j]; d[i * r + j] -= x * b[k * w + j] / 3.0'), 'ABCD', [[5, 9, 17, 1], [9, 13, 12, 11]]],
  'one list twice': [IKJ('c[i * w + j] += x * b[k * w + j]; c[i * w + j] -= x / 3.0')],
  'one list twice, elsewhere': [IKJ('c[i * w + j] += x * b[k * w + j]; c[i * w + j + 1] -= x / 3.0')],
  'what was added is read': [IKJ('c[i * w + j] += x * b[k * w + j]; d[j] += c[i * w + j]')],
  'what was added is read before': ['for i in 0..n { for k in 0..m { let x = a[i * m + k] + c[i * w]; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'written, not added to': [IKJ('c[i * w + j] += x * b[k * w + j]; d[j] = x')],
  'times': [IKJ('c[i * w + j] *= x * b[k * w + j]')],
  'nothing to read but the list itself': [IKJ('c[i * w + j] += x', 'u * 0.7')],
  'rows as far apart as nobody can say': ['var q: [int] = []; for i in 0..n { push(q, i * 5) }; for i in 0..n { for k in 0..m { let x = a[i * m + k]; for j in 0..w { c[q[i] + j] += x * b[k * w + j] } } }'],
  'less': [IKJ('c[i * w + j] -= x * b[k * w + j]')],
  'added to by hand': [IKJ('c[i * w + j] = c[i * w + j] + x * b[k * w + j] - b[j] / 3.0')],
  'added to by hand, the other way round': [IKJ('c[i * w + j] = x * b[k * w + j] + c[i * w + j]')],
  'added to by hand, taken from': [IKJ('c[i * w + j] = x * b[k * w + j] - c[i * w + j]')],
  'added to by hand, from the place beside it': [IKJ('c[i * w + j] = c[i * w + j + 1] + x * b[k * w + j]')],
  'added to by hand, from another list': [IKJ('c[i * w + j] = d[i * w + j] + x * b[k * w + j]')],
  'halved as it goes': [IKJ('c[i * w + j] = (c[i * w + j] + x * b[k * w + j]) * 0.5')],
  'the counters as numbers': [IKJ('c[i * w + j] += x * float(j) + float(k) / 3.0 - float(i)')],
  'worked out first': ['for i in 0..n { let row = i * w; let y = sqrt(abs(a[i])); for k in 0..m { let at = k * w; let x = a[i * m + k] * y; for j in 0..w { let z = x * b[at + j]; c[row + j] += z / 7.0; d[row + j] -= z } } }'],
  'a place in a variable': [IKJ('let at = i * w + j; c[at] += x * b[k * w + j]')],
  'an offset in a variable': [IKJ('let q = k * w + r; c[i * w + j] += x * b[q + j]')],
  'a bound of its own': ['for i in 0..n { for k in 0..m { let x = a[i * m + k]; for j in k..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'a bound of its own, outside': ['for i in 0..n { for k in 0..i { let x = a[i * m + k]; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'a bound that is a length': ['for k in 0..m { let x = a[k]; for j in 0..len(b) / (m + 2) { c[j] += x * b[k * w + j] } }'],
  'a bound in a list': ['for k in 0..m { let x = a[k]; for j in 0..(to_int(str(w)) or 0) { c[j] += x * b[k * w + j] } }'],
  'from 1': ['for i in 1..n { for k in 2..m { let x = a[i * m + k]; for j in 1..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'from below 0': ['for i in 0 - 2..n { for k in 0 - 3..m { let x = a[(i + 2) * m + k + 3] or 0.7; for j in 0 - 5..w { c[(i + 2) * (w + 5) + j + 5] += x * b[j + 5] } } }'],
  'in a longer loop': [`for q in 0..r + 1 { ${IKJ('c[i * w + j] += x * b[k * w + j]')}; s += c[0] }`],
  'something after the row': ['for i in 0..n { for k in 0..m { let x = a[i * m + k]; for j in 0..w { c[i * w + j] += x * b[k * w + j] }; s += x } }'],
  'something before the row': ['for i in 0..n { for k in 0..m { s += 0.1; let x = a[i * m + k] + s; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }'],
  'a list that grows': [IKJ('c[i * w + j] += x * b[k * w + j]', 'a[i * m + k]', 'push(d, 1.0);')],
  'c is too short': [`try { ${IKJ('c[i * w * 9 + j] += x * b[k * w + j]')} } else { s = 9.0 }`],
  'b is too short': [`try { ${IKJ('c[i * w + j] += x * b[k * w * 9 + j]')} } else { s = 9.0 }`],
  'each place by itself': [IKJ('try { c[i * w * 9 + j] += x * b[k * w + j] } else { s += 1.0 }')],
  'or something else': [IKJ('c[i * w + j] += x * (b[k * w * 9 + j] or 0.3)', 'a[i * m * 5 + k] or 0.7')],
  'or something else, all there': [IKJ('c[i * w + j] += x * (b[k * w + j] or 0.3)', 'a[i * m + k] or 0.7')],
  'or after a product': [IKJ('c[i * w + j] += (x * b[k * w + j]) or 0.3')],
  'a row number from a list': [`var q: [int] = []; for k in 0..m { push(q, (k * 3) % (m + 1)) }; ${IKJ('c[i * w + j] += x * b[q[k] * w + j]')}`],
  'a row number from a list, too far': [`var q: [int] = []; for k in 0..m { push(q, (k * 3) % (m + 1)) }; try { ${IKJ('c[i * w + j] += x * b[q[k] * w * 9 + j]')} } else { s = 9.0 }`],
  'a factor from a list of places': ['var q: [int] = []; for k in 0..m { push(q, (k * 3) % (m + 1)) }; for k in 0..m { let x = a[q[k]]; for j in 0..w { c[j] += x * b[k * w + j] } }'],
  'a factor from a list of places, too far': ['var q: [int] = []; for k in 0..m { push(q, k * k * 30) }; try { for k in 0..m { let x = a[q[k]]; for j in 0..w { c[j] += x * b[k * w + j] } } } else { s = 9.0 }'],
  'a place that moves with both, by way of a variable': ['for i in 0..n { for k in 0..m { let at = k * 2; let x = a[i * m + k]; for j in 0..w { c[i * w + at + j] += x * b[k * w + j] } } }'],
  'an end from a list': ['var q: [int] = []; if m > 0 { push(q, w) }; for k in 0..m { let x = a[k]; for j in 0..q[0] { c[j] += x * b[k * w + j] } }', 'ABCD', [...BIG, [3, 0, 9, 0]]],
  'rows as far apart as a list says': [`var q: [int] = []; if n * m > 0 { push(q, w) }; ${IKJ('c[i * q[0] + j] += x * b[k * w + j]')}`, 'ABCD', [...BIG, [3, 0, 9, 0], [0, 3, 9, 0]]],
  'an end from a list that may be empty': ['var q: [int] = []; for k in 0..m { push(q, w) }; for k in 0..len(q) { let x = a[k]; for j in 0..q[0] { c[j] += x * b[k * w + j] } }', 'ABCD', [...BIG, [3, 0, 9, 0]]],
  'rows as far apart as a list says that may be empty': ['var q: [int] = []; for k in 0..m { push(q, w) }; for i in 0..n { for k in 0..len(q) { let x = a[i * m + k]; for j in 0..w { c[i * q[0] + j] += x * b[k * w + j] } } }', 'ABCD', [...BIG, [3, 0, 9, 0]]],
  'rounds from a list that may be empty': ['var q: [int] = []; for i in 0..n { push(q, m) }; for i in 0..len(q) { for k in 0..q[0] { for j in 0..w { c[i * w + j] += float(k) * b[j] } } }', 'ABCD', [...BIG, [0, 3, 9, 0]]],
  'rows as far apart as a variable in there says': ['for q in 0..2 { for k in 0..m { let z = w + 1 - q * w; for i in 0..n { let x = a[i * m + k]; for j in 0..w { c[i * z + j] += x * b[k * w + j] } } } }'],
  'a place that stays after all': [IKJ('c[i * w + j * 2 - j * 2 + w * 2] += x * b[k * w + j]')],
  'one place all along the row': [IKJ('c[i * w] += x * b[k * w + j]')],
  'rows closer than they seem': [IKJ('c[i * 20 - i * 10 + j + 200] += x * b[k * w + j]'), 'ABCD', [[5, 9, 17, 0], [5, 9, 10, 0], [9, 5, 40, 0]]],
  'an end that is too large, for nothing': ['for i in 0..n { for k in 0..m * 1000003 * 1000003 * 1000003 { for j in 0..w { c[i * w + j] += 1.5 } } }', 'ABCD', [[0, 13, 9, 0], [3, 0, 9, 0]]],
  'a row that is too long, for nothing': ['for i in 0..n { for k in 0..m { for j in 0..w * 1000003 * 1000003 * 1000003 { c[i * w + j] += 1.5 } } }', 'ABCD', [[0, 3, 13, 0], [3, 0, 13, 0], [3, 4, 0, 0]]],
  'an offset from a list': [`var q = [3]; ${IKJ('c[i * w + j + q[0]] += x * b[k * w + j]')}`],
  'an offset from a list, too far for the third row': ['var q = [max(0, min(len(c) - 60, 100000))]; try { for i in 0..6 { for k in 0..m { let x = a[k]; for j in 0..30 { c[i * 30 + j + q[0]] += x * b[j] } } } } else { s = 9.0 }'],
  'left early': [IKJ('c[i * w + j] += x * b[k * w + j]; if j == 6 { break }')],
  'long enough to go on': [IKJ('c[i * w + j] += x * b[k * w + j]'), 'ABCD', [[7, 90, 700, 0], [41, 90, 90, 0]]],
  'long enough to go on, the other way round': ['for k in 0..m { for i in 0..n { let x = a[i * m + k]; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }', 'ABCD', [[7, 90, 700, 0], [41, 90, 90, 0]]],
  'long enough to go on, one row': ['for k in 0..m { let x = a[k]; for j in 0..w { c[j + r] += x * b[k * w + j] } }', 'ABCD', [[2, 95, 3000, 1]]],
};
// Programs that stop, the last of their sizes: with nothing written that isn't written then in JavaScript, and nothing said that it doesn't say.
const STOPS = {
  'an invariant of the row': [IKJ('c[i * w + j] += x * b[k * w + j]').replace('0..w {', '0..w invariant j + r < 12 {'), 'ABCD', [[5, 9, 11, 0], [5, 9, 17, 0]]],
  'an invariant of the loop around it': [IKJ('c[i * w + j] += x * b[k * w + j]').replace('0..m {', '0..m invariant k + i < 9 {'), 'ABCD', [[3, 5, 17, 0], [5, 9, 17, 0]]],
  'an invariant of the loop outside': [IKJ('c[i * w + j] += x * b[k * w + j]').replace('0..n {', '0..n invariant i < 7 {'), 'ABCD', [[7, 5, 17, 0], [8, 9, 17, 0]]],
  'a product too large': [`let big = r * 1000000007 * 1000000007; ${IKJ('c[i * w + j] += x * float(k * big)')}`, 'ABCD', [[5, 9, 17, 0], [5, 9, 17, 2]]],
  'a product too large, before the row': [`let big = r * 1000000007 * 1000000007; ${IKJ('c[i * w + j] += x * b[k * w + j]', 'a[i * m + k] + float(k * big)')}`, 'ABCD', [[5, 9, 17, 0], [5, 9, 17, 2]]],
};
const one = ([name, [body, lists = 'ABCD', sizes = BIG]], i) => `fn f${i}(a: [float], b: [float], c: [float], d: [float], n: int, m: int, w: int, r: int, u: float) -> float <fails> {\n  var s = 0.1\n  ${body}\n  s\n}
fn go${i}(n: int, m: int, w: int, r: int) {
  let A = list((n + 1) * (m + 1) + 9, 3); let B = list((m + 2) * (w + 4), 5); let C = list((n + r + 2) * (w + 4) * 2 + 580, 7); let D = list((n + r + 2) * (w + 4) + 70, 11)
  let s = f${i}(${[...lists].join(', ')}, n, m, w, r, 1.25) or -7.0
  print("${name}", n, m, w, r, s, sum(A), sum(B), sum(C), sum(D))
}
${sizes.map((s) => `go${i}(${s.map((x) => `${x} + zero`).join(', ')})`).join('\n')}\n`;
const every = Object.entries(N1).map(one), CASES = {}; for (let i = 0; i < every.length; i += 15) CASES[`cases ${i + 1} to ${Math.min(i + 15, every.length)}`] = HEAD + every.slice(i, i + 15).join('');
for (const [i, x] of Object.entries(STOPS).entries()) CASES[`stops: ${x[0]}`] = HEAD + one(x, i);
(async () => {
  let bad = 0, planned = 0, web = 0, invalid = 0, off = 0, stopped = 0, bails = 0; const st = { calls: 0, bails: 0 }, plan = S.planRows; S.planRows = (s, o) => { const r = plan(s, o); if (r) planned++; return r; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rows-')); fs.writeFileSync(path.join(dir, 'zero'), '0');
  const all = [...Object.entries(CASES).map(([k, v]) => [k, () => v]), ...Array.from({ length: N }, (_, i) => [`program ${i}`, program])];
  for (const [name, make] of all) {
    const at = seed, src = make(), c = S.compile(src, {}); if (process.env.SHOW) fs.writeFileSync(path.join(process.env.SHOW, `rows_${name.replace(/\W+/g, '_')}.spr`), src);
    if (c.errors.length) { invalid++; console.log(`not a program (${name}): ${c.errors[0].message}`); continue; } if (c.wasm.error) { bad++; console.log(`WebAssembly couldn't be made (${name}, seed ${at}): ${c.wasm.error}`); } off += c.wasm.skipped.length;
    const [js] = await run(src, { wasm: false }), got = {}; const stops = js.includes('! '); if (stops !== name.startsWith('stops: ')) { stopped++; console.log(`${name} ${stops ? 'stops: ' + js.slice(-200) : "doesn't stop"}`); continue; }
    { const [o, r] = await run(src, { host: { wasmStats: st } }); got.WebAssembly = o; if (r && r.wasm) web += r.wasm.rows || 0; } [got['WebAssembly without vectors']] = await run(src, { simd: false });
    if (process.env.NATIVE !== '0') {
      const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast), vg = process.env.VALGRIND === '1'; if (!r.ok) { bad++; console.log(`not native (${name}): ${r.reason}`); continue; } buildNative(S, r, exe, vg ? { portable: true, check: true } : {});
      const x = vg ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', exe], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }) : cp.spawnSync(exe, { cwd: dir, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 }); got.native = stops && x.status ? `${x.stdout}${js.slice(js.indexOf('! '))}` : (x.stdout + x.stderr).trimEnd();
    }
    for (const how in got) if (got[how].trimEnd() !== js.trimEnd()) {
      const a = js.split('\n'), b = got[how].split('\n'), l = a.findIndex((x, i) => x !== b[i]), f = Object.keys(N1).findIndex((x) => (a[l] || '').startsWith(x + ' ')), g = f >= 0 ? f : (a[l] || '').split(' ')[0]; if (bad++ < 6) { console.log(`WRONG: ${how}, ${name} (seed ${at}), line ${l + 1}\n  js   ${a[l]}\n  here ${b[l]}\n${(src.split('\nfn ').find((x) => x.startsWith(`f${g}(`)) || '').slice(0, 1500)}`); if (process.env.SAVE) fs.writeFileSync(process.env.SAVE, src); }
    }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`rows: ${every.length + Object.keys(STOPS).length} cases and ${N} programs, ${planned} nests planned, ${web} in WebAssembly, ${st.calls} calls there (${st.bails} handed back, ${off} functions left out), ${dropped} functions that don't compile, ${invalid + stopped} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || stopped || (N && (planned < N * 4 || web < N * 2)) ? 1 : 0;
})();
