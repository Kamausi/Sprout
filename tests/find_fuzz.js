// Loops that only ask something about every place and leave at the first that says yes (planFind in lanes.js), and loops of
// which only every so-manieth round does something (planEvery): native and WebAssembly, with and without vectors, against
// JavaScript. Native needs clang; NATIVE=0 leaves it out, VALGRIND=1 also checks that it reads nothing outside the lists.
//   node tests/find_fuzz.js [programs] [seed]        (each program holds 30 loops, each run from many places)
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const ROOT = process.env.SPROUT || path.join(__dirname, '..'), S = require(path.join(ROOT, 'src/load.js')), { buildNative } = require(path.join(ROOT, 'src/native.js'));
const N = +(process.argv[2] || 20); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];

// ---- every place: each comparison, each kind of loop, every length up to 70, the one that says yes at every place ----
// What's left in memory past a list's end says yes too, so reading too far shows; in `next` and `both`, where there being no
// more says yes, it says no. So does what's before the list in `back`, where the places just before it say yes.
const MAKE = `fn makeInts(n: int, p: int, yes: int, no: int, past: int, plus: int) -> [int] { var xs: [int] = []; for i in 0..n { push(xs, if i == p { yes + i * plus } else { no }) }; for i in 0..9 { push(xs, past) }; for i in 0..9 { pop(xs) or 0 }; xs }
fn makeFloats(n: int, p: int, yes: float, no: float, past: float, plus: int) -> [float] { var xs: [float] = []; for i in 0..n { push(xs, if i == p { yes + float(i * plus) } else { no }) }; for i in 0..9 { push(xs, past) }; for i in 0..9 { pop(xs) or 0.0 }; xs }
fn makeBools(n: int, p: int, yes: bool, no: bool, past: bool, plus: int) -> [bool] { var xs: [bool] = []; for i in 0..n { push(xs, if i == p { yes } else { no }) }; for i in 0..19 { push(xs, past) }; for i in 0..19 { pop(xs) or no }; xs }
let nan = float("nan")`;
const KINDS = {
  for: (test, x) => `for i in a..n { if ${test(x)} { return i } }`,
  while: (test, x) => `var i = a\n  while i < n { if ${test(x)} { break }\n    i += 1 }\n  if i != n { return i }`,
  upto: (test, x) => `var i = a\n  while i <= n { if ${test(x)} { h = i * 3; break }\n    i += 1 }\n  if h != 7 { return h }`,
  back: (test, x, back, yes, no) => `for i in a..n { if ${test(`(xs[i - 1] or (if i < -2 { ${no} } else { ${yes} }))`)} { return i } }`,
  next: (test, x, back, yes) => `for i in a..n { if ${test(`(xs[i + 1] or ${yes})`)} { return i } }`,
  both: (test, x, back, yes) => `for i in a..n { if ${test('xs[i]')} || ${test(`(xs[i + 1] or ${yes})`)} { return i } }`,
  over: (test, x, back) => `for x in xs { if ${test('x')} { return ${back} } }`,
};
function everyPlace(type) {
  const out = [MAKE, `fn after(xs: [${type}], no: ${type}) -> [${type}] { let g = array(40, no); let ys = slice(xs, 0, len(xs)) or xs; if len(g) > 2 { ys } else { g } }`], [I, F, B] = ['int', 'float', 'bool'].map((t) => t === type); let k = 0;
  const cases = I ? [['<', 3, 4, 9], ['<=', 4, 4, 5], ['>', 1000, 4, 4], ['>=', 1000, 4, 3], ['==', 4, 4, 5], ['!=', 1000, 4, 4]]
    : F ? [['<', '3.5', '4.0', 'nan'], ['<=', '4.0', '4.0', '4.5'], ['>', '1000.0', '4.0', 'nan'], ['>=', '1000.0', '4.0', '3.0'], ['==', '-0.0', '0.0', 'nan'], ['!=', 'nan', '4.0', '4.0'], ['!=', '1000.0', '4.0', '4.0']]
      : [['==', 'true', 'true', 'false'], ['!=', 'false', 'true', 'true'], ['', 'true', 'true', 'false'], ['!', 'false', 'true', 'true']];
  for (const [o, yes, by, no] of cases) for (const kind of Object.keys(KINDS)) for (const flip of o.length && !B ? [0, 1] : [0]) {
    const test = (x) => (o === '' ? x : o === '!' ? `!${x}` : flip ? `q ${{ '<': '>', '<=': '>=', '>': '<', '>=': '<=' }[o] || o} ${x}` : `${x} ${o} q`), plus = o[0] === '>' || (o === '!=' && !B && yes !== 'nan') ? 1 : 0; k++;
    out.push(`fn p${k}(xs: [${type}], a: int, n: int, q: ${type}) -> int <fails> {\n  var h = 7\n  ${KINDS[kind](test, 'xs[i]', B || yes === 'nan' ? '77' : 'int(x) % 100000', yes, no)}\n  0 - h\n}
fn all${k}(n: int, a: int, to: int, by: int) -> int {
  var h = 0
  var p = -1
  while p < n { let xs = ${kind === 'back' ? 'after(' : ''}make${{ int: 'Ints', float: 'Floats', bool: 'Bools' }[type]}(n, p, ${yes}, ${no}, ${kind === 'next' || kind === 'both' ? no : yes}, ${plus})${kind === 'back' ? `, ${no})` : ''}; h = (h * 7 + (p${k}(xs, a, to, ${by}) or -5)) % 1000000007; p += by }
  h
}
for n in ${rnd(3)}..72 { if n % 3 == ${rnd(3)} || n < 45 { print(${k}, n, all${k}(n, 0, n, 1), all${k}(n, ${pick([1, 2, 3])}, n + ${pick([0, 1, 2])}, 1), all${k}(n, ${pick([-1, -11, -12, 5])}, n - ${pick([0, 1, 2])}, 1)) } }
print(${k}, all${k}(20000, ${pick([0, 1, 3])}, ${pick([20000, 19999, 20001, 8200])}, ${pick([4095, 4096, 4097, 4099, 1365])}))`);
  }
  // the counter itself in the question
  if (I) out.push(`fn own(xs: [int]) -> int { for i in 0..len(xs) { if xs[i] == i { return i } }; 0 - 7 }\nfn own2(xs: [int]) -> int { var i = 0; while i < len(xs) { if xs[i] == i { break }; i += 1 }; i }
for n in 0..60 { let xs = array(n, -1); try { xs[n - 1] = n - 1 } else {}; print(n, own(xs), own2(xs)); try { xs[n - 4] = 8; xs[n - 9] = 0 } else {}; print(own(xs), own2(xs)) }`);
  return out.join('\n') + '\n';
}

// ---- every step: each small step and remainder, from and to every number around 0 ----
function everyStep() {
  const out = []; let k = 0;
  for (const by of [2, 3, 4, 5, 7, 8, 10, 16]) for (let at = 0; at < by; at++) for (const op of [0, 1, 2]) {
    const twos = [2, 4, 8, 16].includes(by); if ((op === 1 && !twos) || (op === 2 && by !== 2) || (by > 5 && at > 1 && at < by - 1 && rnd(4))) continue;
    const m = op === 1 ? pick([`(i & ${by - 1})`, `(${by - 1} & i)`]) : op === 2 ? pick(['i % 2', '(i & 1)']) : `i % ${by}`, test = op === 2 ? `${m} != ${at}` : rnd(2) ? `${m} == ${at}` : `${at} == ${m}`, body = `h = (h * 31 + i + 100) % 1000003`;
    const how = pick(['for', 'for', 'while', 'upto', 'fixed', 'fixed']), from = how === 'fixed' ? pick([0, 1, by - 1, by, by + 1, 2 * by + at, -1, -by]) : null; k++;
    out.push(`fn s${k}(a: int, n: int) -> int { var h = 7; ${how[0] === 'f' ? `for i in ${from === null ? 'a' : from}..n { if ${test} { ${body} } }; h }` : `var i = a; while i ${how === 'while' ? '<' : '<='} n { if ${test} { ${body} }; i += 1 }; h * 1000 + i }`}
for a in ${from === null ? -2 * by - 1 : 0}..${from === null ? by + 3 : 1} { var all = 0; for n in ${from === null ? 'a - 1' : from - 1}..${from === null ? 'a' : from} + ${3 * by + 2} { all = (all * 7 + s${k}(a, n)) % 1000000007 }; print(${k}, a, all) }`);
    if (how[0] === 'f' && from === null) out.push(`print(s${k}(9223372036854775807 - ${2 * by + rnd(by)}, 9223372036854775807), s${k}(-9223372036854775807 - 1, -9223372036854775807 + ${2 * by}), s${k}(9007199254740991 - ${2 * by}, 9007199254740991), s${k}(9223372036854775806, 3), s${k}(${pick(['5', '0', '-3'])}, ${pick(['-9223372036854775807', '4', '0'])}))`);
  }
  return out.join('\n').replaceAll('h * 31 + i + 100', 'h * 31 + i % 1000 + 100') + '\n';
}

// ---- anything ----
// A question is made as [what it says in Sprout, what it answers for an ordinary place], so that hardly any place says yes.
function search(k) {
  const type = pick(['int', 'int', 'float', 'float', 'bool']), over = !rnd(4), len = pick([0, 5, 20, 33, 34, 40, 47, 64, 65, 90, 130]), base = { int: () => pick([3, 4, 9, -2]), float: () => pick([3, 4.5, -2.5, 0]), bool: () => !rnd(2) }[type], usual = [base(), base()], one = usual[0];
  const env = { p: pick([3, 4, 9]), u: pick([3, 4.5, -2.5]), t: !rnd(2) }, lit = (v) => (type === 'float' && Number.isInteger(v) ? v + '.0' : String(v)), at = () => pick(['i', 'i', 'i', 'i + 1', 'i - 1', '2 + i', 'i - 3']);
  const el = () => { if (over) return ['x', () => one]; const l = rnd(2), x = `${l ? 'ys' : 'xs'}[${at()}]`; return [rnd(4) ? x : `(${x} or ${lit(base())})`, () => usual[l]]; };
  const same = () => (!over && !rnd(12) && type !== 'bool' ? ['i', () => 50] : type === 'int' ? pick([['u', () => env.u], ['3.5', () => 3.5], ['p', () => env.p], ['4', () => 4], ['-2', () => -2], ['len(ys)', () => len], ['n', () => len]]) : type === 'float' ? pick([['u', () => env.u], ['4.5', () => 4.5], ['-2.5', () => -2.5], ['p', () => env.p], ['3', () => 3], ['PI', () => Math.PI], ['nan', () => NaN]]) : pick([['t', () => env.t], ['true', () => true]]));
  const val = (d) => {
    if (type !== 'float' || !d || !rnd(3)) return el(); const o = pick(['+', '-', '-', '*', '/', 'abs', 'sqrt', 'neg']), a = val(d - 1), b = rnd(2) ? val(d - 1) : same();
    if (o === 'abs' || o === 'sqrt') return [`${o}(${a[0]})`, () => Math[o](a[1]())]; if (o === 'neg') return [`(-${a[0]})`, () => -a[1]()];
    return [`(${a[0]} ${o} ${b[0]})`, () => { const x = a[1](), y = b[1](); return o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : x / y; }];
  };
  const test = (d) => {
    if (d && !rnd(3)) { const a = test(d - 1), b = test(d - 1), o = pick(['&&', '||', '==', '!=']); return [o[0] === '&' || o[0] === '|' ? `(${a[0]} ${o} ${b[0]})` : `((${a[0]}) ${o} (${b[0]}))`, () => (o === '&&' ? a[1]() && b[1]() : o === '||' ? a[1]() || b[1]() : (a[1]() === b[1]()) === (o === '=='))]; }
    if (d && !rnd(6)) { const a = test(d - 1); return [`!(${a[0]})`, () => !a[1]()]; }
    if (type === 'bool' && rnd(3)) return el();
    const a = val(2), b = rnd(2) ? same() : val(1), o = type === 'bool' ? pick(['==', '!=']) : pick(['<', '<=', '>', '>=', '==', '!=']), [l, r] = rnd(4) ? [a, b] : [b, a];
    return [`${l[0]} ${o} ${r[0]}`, () => { const x = l[1](), y = r[1](); return o === '<' ? x < y : o === '<=' ? x <= y : o === '>' ? x > y : o === '>=' ? x >= y : (x === y) === (o === '=='); }];
  };
  const no = (d) => { const q = test(d); return q[1]() && rnd(12) ? `!(${q[0]})` : q[0]; };          // (once in a while the ordinary place says yes)
  const w = !over && rnd(2), see = over ? { int: 'x', float: '(if x > 3.0 { 5 } else { 6 })', bool: '(if x { 5 } else { 6 })' }[type] : 'i';
  const leave = () => pick([`h = h * 31 + ${see}; break`, `return h * 7 + ${see}`, 'fail', `for z in 0..3 { h = (h * 31 + ${see} + z) % 1000003 }; break`, `if h % 2 == 1 { h += ${w ? '1; i += 2' : '1'}${over ? '' : pick(['', '; push(xs, ' + lit(base()) + ')', '; pop(xs)', '; pop(xs)'])}; continue }; h += ${see}; break`]);
  let ifs = Array.from({ length: pick([1, 1, 1, 2, 3]) }, () => (rnd(4) ? `if ${no(2)} { ${leave()} }` : `if ${no(1)} { if ${test(1)[0]} { ${leave()} } }`)).join('; ');
  // some that do more than ask, or don't leave
  if (!rnd(5)) ifs = pick([`${ifs} else { h += 1 }`, `if ${no(1)} { h = (h * 3 + ${see}) % 1000003 }`, `if ${test(1)[0]} { h += 1; if ${no(1)} { ${leave()} } }`, `h += 1; ${ifs}`, `${ifs}; h = (h * 3 + 1) % 1000003`, `${ifs}; if h % 7 == 3 { h += 1; continue }`, `if ${no(1)} { if ${no(1)} { ${leave()} } else { h += 5 } }`]);
  const loop = over ? `for x in xs { ${ifs} }` : w ? `var i = a\n  while i ${pick(['<', '<='])} ${pick(['n', 'n', 'len(xs)', '40'])} { ${ifs}; i += ${rnd(12) ? 1 : 2} }\n  h = h * 3 + i` : `for i in a..${pick(['n', 'n', 'len(xs)', 'len(ys)'])} { ${ifs} }`;
  const list = (v) => { const xs = Array.from({ length: len }, () => v); for (let j = pick([0, 0, 1, 1, 2, 4]); j > 0 && len; j--) xs[pick([rnd(len), len - 1, Math.min(len - 1, 32 + rnd(9))])] = base(); return `[${xs.map(lit).join(', ')}]`; }, T = `[${type}]`;
  const twice = !over && !rnd(3), inner = twice ? `for r in 0..3 { ${loop.replaceAll('\n ', ';').replaceAll('{;', '{')}; ${pick(['', `xs[r] = ${lit(base())}`, `push(xs, ${lit(base())})`, 'pop(ys)'])} }` : loop;
  return `fn f${k}(xs: ${T}, ys: ${T}, a: int, n: int, p: int, u: float, t: bool, nan: float) -> int <fails> {\n  var h = 7\n  ${inner}\n  h\n}
fn go${k}() { for a in ${pick(['-2', '-1', '0', '-14'])}..${pick([4, 9])} { for n in ${len - pick([0, 1, 9])}..${len + 3} { var xs: ${T} = ${list(usual[0])}; var ys: ${T} = ${list(usual[1])}; print(${k}, a, n, f${k}(xs, ys, a, n, ${env.p}, ${env.u % 1 ? env.u : env.u + '.0'}, ${env.t}, nan) or -5) } } }
go${k}()`;
}
function steps(k) {
  const by = pick([2, 2, 3, 4, 5, 7, 8, 10, 16, 1000]), at = pick([0, 0, 0, rnd(by), by - 1]), twos = [2, 4, 8, 16].includes(by), w = rnd(2), len = pick([0, 3, 20, 40, 100]);
  const m = twos && rnd(2) ? pick([`(i & ${by - 1})`, `(${by - 1} & i)`]) : `i % ${by}`, odd = by === 2 && rnd(2), more = rnd(14), q = more === 1 ? `${m} != ${at}` : more === 2 ? pick(['(i & 5) == 4', '(6 & i) == 2', '(i & 12) == 0', 'i % 3 > 0', 'i % n0 == 0', '(i + 1) % 3 == 0', 'i % 3 == j']) : odd ? pick([`${m} != 0`, `0 != ${m}`]) : rnd(3) ? `${m} == ${at}` : `${at} == ${m}`;
  const rest = Array.from({ length: pick([0, 0, 1, 1, 2]) }, () => pick(['xs[i] > 3', 'xs[i + 1] == 4', '(xs[i] or 9) > 3', 'h % 3 != 1', '(i > 12 || h % 2 == 0)', 'bs[i]', '!bs[i]', 'i != 20', 'i % 3 == 0', 'j < 4']));
  const change = () => pick(['', '', 'n -= 1', 'if j < 6 { j += 1; n += 3 }', 'xs[i] = h % 7', 'if len(xs) < 140 { push(xs, h % 9) }', 'if h % 5 == 0 { continue }', 'if h % 7 == 0 { break }', 'if h % 11 == 0 { return h }', 'if h % 13 == 0 { fail }', 'for i2 in i..n { if i2 % 4 == 0 { h += i2 } }', 'try { h += 1; if h % 2 == 0 { fail } } else { j += 1 }',
    ...(w ? ['i += 2', `i += ${by - 1}`, 'if j < 5 { j += 1; i -= 3 }', 'if j < 5 { j += 1; i -= 1; continue }', 'if i < n { i = n }'] : [])]);
  const body = `if ${[q, ...rest].join(' && ')} { h = (h * 31 + i % 1000 + 1009) % 1000003; ${change()}; ${change()} }`.replace(/(; )+}$/, ' }').replace(/; ; /g, '; '), inside = !rnd(4);
  const round = more === 3 ? `${body} else { h += 1 }` : more === 4 ? `${body}; h = (h * 3 + 1) % 1000003` : more === 5 ? `h = (h * 3 + 1) % 1000003; ${body}` : body;
  const loop = w ? `var i = a; while i ${pick(['<', '<='])} ${pick(['n', 'n', 'len(xs)', '30'])} { ${round}; i += ${more === 6 ? 2 : 1} }; h = h * 3 + i % 1000` : `for i in ${pick(['a', 'a', 'a', '0', '5', '-3'])}..${pick(['n', 'n', 'len(xs)', '30'])} { ${round} }`;
  return `fn f${k}(xs: [int], bs: [bool], a: int, n0: int) -> int <fails> {\n  var h = 7\n  var n = n0\n  var j = 0\n  ${inside ? `for r in 0..3 { ${loop} }` : loop}\n  h * 10 + j\n}
fn go${k}() { for a in ${by === 1000 ? '[-1008, -1000, -3, 0, 1]' : `${pick([-3 * by - 2, -4, 0])}..${pick([3, 9])}`} { for n in ${len - 1}..${len + pick([2, 6])} { var xs: [int] = [${Array.from({ length: len }, () => pick([3, 4, 5])).join(', ')}]; var bs: [bool] = [${Array.from({ length: len }, () => rnd(3) > 0).join(', ')}]; let r = f${k}(xs, bs, a, n) or -5; if a % 8 == 0 || a > -4 { print(${k}, a, n, r, len(xs), xs[${rnd(20)}] or -1) } } } }
go${k}()`;
}
// The counter is a variable of the whole program: a function changes it, and a `try` that fails puts it back.
const outside = (k) => { const by = pick([2, 3, 5]), at = rnd(by); return `var i${k} = ${pick([-7, 0, 3])}\nvar h${k} = 7\nfn on${k}() { if h${k} % 3 == 0 { i${k} += ${1 + rnd(4)} } }\nwhile i${k} < ${30 + rnd(30)} { if i${k} % ${by} == ${at} { h${k} = (h${k} * 31 + i${k} + 9) % 1000003; on${k}() }; i${k} += 1 }\nprint(${k}, i${k}, h${k})
let xs${k} = [${Array.from({ length: 50 }, (_, j) => (j === 41 ? 9 : 3)).join(', ')}]\nvar j${k} = 0\nwhile j${k} < 50 { if (xs${k}[j${k}] or 0) == 9 { break }; j${k} += 1 }\nprint(${k}, j${k})\ntry { while i${k} < 90 { if i${k} % ${by} == ${at} { if i${k} > 70 { fail } }; i${k} += 1 } } else { h${k} += 1 }\nprint(${k}, i${k}, h${k})`; };
// Programs that stop with a message, in a round that does nothing: a promise about the loop doesn't hold there.
const STOP = [
  'fn f(n: int) -> int { var h = 0; for i in 0..n invariant i != 50 { if i % 3 == 0 { h += i } }; h }\nprint(f(50))\nprint(f(51))',
  'fn f(n: int) -> int { var h = 0; var i = 0; while i < n invariant i != 52 { if i % 3 == 0 { h += i }; i += 1 }; h }\nprint(f(51))\nprint(f(55))',
  'fn f(n: int) -> int { var h = 0; var i = 0; while i < n decreases 50 - i { if i % 3 == 0 { h += i }; i += 1 }; h }\nprint(f(50))\nprint(f(53))',
  'fn f(xs: [int], n: int) -> int <fails> { for i in 0..n invariant i != 50 { if xs[i] == 9 { return i } }; n }\nvar xs: [int] = []\nfor i in 0..90 { push(xs, 3) }\nprint(f(xs, 50) or -1)\nprint(f(xs, 90) or -1)',
  'fn f(xs: [int]) -> int { for x in xs invariant x != 4 { if x == 9 { return 1 } }; 2 }\nvar xs: [int] = []\nfor i in 0..59 { push(xs, 3) }\nprint(f(xs))\ntry { xs[40] = 4 } else {}\nprint(f(xs))',
  'fn f(xs: [int]) -> int <fails> { var i = 0; while i < len(xs) decreases 40 - i { if xs[i] == 9 { break }; i += 1 }; i }\nvar xs: [int] = []\nfor i in 0..60 { push(xs, if i == 39 { 9 } else { 3 }) }\nprint(f(xs) or -1)\ntry { xs[39] = 3 } else {}\nprint(f(xs) or -1)',
];
// A list of flags that a sieve makes is kept as bits, 64 to a word: nothing here may take those for bytes.
const bits = (k, b = pick([true, false]), how = rnd(6), a = pick([0, 2, 40, 90]), by = pick([2, 11, 13]), to = pick(['2..200', '60..230', '5000..5003', '6000..6009'])) => { const no = b ? '!' : '', yes = b ? '' : '!'; return `fn f${k}(n: int, a: int, by: int) -> int <fails> {
  let on = array(n, ${!b})
  for i in by..n { if ${no}on[i] or false { var j = i * i; while j < n { on[j] = ${b}; j += i } } }
  var h = 0
  ${[`for i in a..n { if ${yes}on[i] { h = i; break } }`, `var i = a; while i < n { if ${yes}on[i] { break }; i += 1 }; h = i`, `for i in a..n { if on[i] { if i % 7 == 3 { return i } } }`, `for i in a..n { if !on[i] { if i % 7 == 3 { return i } } }`, `for x in on { if x { return 1 } }`, `for x in on { if !x { return 1 } }`][how]}
  h * 3 + ${pick(['len(on)', '1'])}
}
for n in ${to} { print(${k}, n, f${k}(n, ${a}, ${by}) or -5) }`; };
const everyBits = () => { let k = 0; const out = []; for (const b of [true, false]) for (const how of [0, 1, 2, 3, 4, 5]) for (const a of [0, 40, 90]) for (const by of [2, 13]) out.push(bits(++k, b, how, a, by, '100..240')); return out.join('\n') + '\n'; };
const program = () => `let nan = float("nan")\n${Array.from({ length: 30 }, (_, k) => (!rnd(20) ? outside(k) : !rnd(20) ? bits(k) : rnd(2) ? search(k) : steps(k))).join('\n')}\n`;

const run = async (src, o) => { const out = []; try { await S.run(src, { out: (x) => out.push(x), ...o }); } catch (e) { out.push('! ' + e.message); } return out.join('\n'); };
(async () => {
  let bad = 0, finds = 0, everies = 0, stopped = 0, off = 0; const st = { calls: 0, bails: 0 };
  for (const [name, count] of [['planFind', () => finds++], ['planEvery', () => everies++]]) { const real = S[name]; S[name] = (s) => { const r = real(s); if (r) count(); return r; }; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-')), first = [() => everyPlace('int'), () => everyPlace('float'), () => everyPlace('bool'), everyStep, everyBits];
  for (let i = -first.length; i < N; i++) {
    const at = seed, src = i < 0 ? first[i + first.length]() : program(), c = S.compile(src, {}), wrong = c.errors[0]; if (process.env.SHOW) fs.writeFileSync(path.join(process.env.SHOW, `find${i}.spr`), src);
    if (wrong) { stopped++; console.log(`not a program (seed ${at}): line ${wrong.line}: ${wrong.message}\n${src.split('\n')[wrong.line - 1].slice(0, 400)}`); continue; }
    if (c.wasm.error) { bad++; console.log(`WebAssembly couldn't be made (seed ${at}): ${c.wasm.error}`); } off += c.wasm.skipped.length;
    const js = await run(src, { wasm: false }), got = {};
    if (js.includes('! ')) { stopped++; console.log('stopped (seed ' + at + '): ' + js.slice(-300)); continue; }
    got.wasm = await run(src, { host: { wasmStats: st } }); got['wasm, no vectors'] = await run(src, { simd: false });
    if (process.env.NATIVE !== '0') {
      const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast), vg = process.env.VALGRIND === '1'; buildNative(S, r, exe, vg ? { portable: true, check: true } : {});
      const x = vg ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', exe], { encoding: 'utf8', maxBuffer: 1 << 28 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 }); got.native = (vg && x.status !== 9 ? x.stdout : x.stdout + x.stderr).trimEnd();
    }
    for (const k in got) if (got[k].trimEnd() !== js.trimEnd()) {
      bad++; const a = js.split('\n'), b = got[k].split('\n'), l = a.findIndex((x, j) => x !== b[j]), f = (a[l] || '').split(' ')[0];
      console.log(`WRONG on ${k}, seed ${at}, line ${l + 1}: ${a[l]} but ${b[l]}\n${(src.split('\nfn ').filter((x) => x.startsWith(`f${f}(`) || x.startsWith(`p${f}(`) || x.startsWith(`s${f}(`)).join('\n') || '').slice(0, 1500)}`);
    }
  }
  for (const src of STOP) {
    const js = await run(src, { wasm: false }), lines = js.split('\n'), got = [await run(src, {}), await run(src, { simd: false })]; if (lines.length !== 2 || !lines[1].startsWith('! ')) { bad++; console.log('this should print once and stop: ' + js + '\n' + src); continue; }
    if (process.env.NATIVE !== '0') { const exe = path.join(dir, 'p'); buildNative(S, S.nativeReport(S.compile(src, {}).ast), exe); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got.push(x.status && x.stdout.trimEnd() === lines[0] ? js : x.stdout + x.stderr); }
    got.forEach((g) => { if (g !== js) { bad++; console.log(`WRONG: ${js}\nbut ${g}\n${src}`); } });
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N} programs, ${finds} loops that ask and ${everies} with steps planned, ${st.calls} calls in WebAssembly (${st.bails} handed back, ${off} functions left out), ${stopped} programs that don't compile, ${bad} wrong`);
  process.exitCode = bad || stopped || finds < N * 10 || everies < N * 10 ? 1 : 0;
})();
