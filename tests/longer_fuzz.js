// Loops that make lists longer, and so go through their rounds a block at a time (longer.js): everything a round can do with its pushes, lists of
// every length, also with something taken off before, with the same list by two names, and in a `try` that fails afterwards. They have to do the same as
// the loop as written: as JavaScript (where the blocks are put in for this test only: there `$room` hands out a list that knows which places
// it has, and `$longer` looks whether exactly those were filled), as WebAssembly and natively. Each twice: as it is, and with blocks of only a few rounds.
//   node tests/longer_fuzz.js [programs] [seed]     0 programs: only the cases. ONLY='text|other' picks cases by name, SHOW=1 shows the programs, ALL=1 every
//   mistake, PART=0/4 to 3/4 share them out. ONLY='^$' with 1 program and its seed runs that one alone. NATIVE=0 leaves native out; VALGRIND=1 and SPROUT=folder as in the other testers
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1); const ONLY = process.env.ONLY && new RegExp(process.env.ONLY), [PART, OF] = (process.env.PART || '0/1').split('/').map(Number);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; }, maybe = (n) => rnd(n) === 0;

// Every function gets a and x, which it makes longer, b, y and r, which it reads, how many rounds, and a number
const ARGS = 'a: [int], b: [int], x: [float], y: [float], r: bytes, n: int, k: int', F = (name, body) => `fn ${name}(${ARGS}) -> int <fails> {\n  var h = 7\n  ${body}\n  h\n}`;
const SMALL = `fn half(v: int) -> int <pure> { v / 2 }
fn between(v: int, low: int, high: int) -> int requires low <= high { if v < low { low } else if v > high { high } else { v } }
struct Pair { left: [int], right: [float] }
fn never(v: int) -> int { if v < 1 { 0 } else { never(v - 2) + 1 } }
var world: [int] = []
`;
// name -> [body, whether its loop goes in blocks, may a and b be the same list]. (A loop over a list that it makes longer itself never ends)
const yes = (body, alias = true) => [body, true, alias], no = (body, alias = false) => [body, false, alias], over = (body) => [body, true, false];
const CASES = {
  'every round adds one': yes('for i in 0..n { push(x, float(i) * 0.5) }'),
  'only the counter': yes('for i in 0..n { push(a, i) }'),
  'from a list': over('for v in y { push(x, v * v) }'),
  'from a list of whole numbers': over('for v in b { push(a, v * 3 + k) }'),
  'from one kind of list into the other': yes('for v in b { push(x, float(v) + 0.25) }', false),
  'from bytes': yes('for v in r { push(a, v + k) }'),
  'by numbers, from a list': yes('for i in 0..n { push(a, (b[i] or -5) * 2) }'),
  'not from the first on': yes('for i in 3..n { push(a, i); push(x, float(i)) }'),
  'from where it says': yes('for i in k..n { push(a, i * 7 + (b[i] or 0)) }'),
  'to where it says': yes('for i in 0..len(b) - 2 { push(a, b[i + 2] or 0) }', false),
  'as many as it says': yes('for i in 0..100 { push(a, i * k) }; for i in 5..60 { push(x, float(i)) }'),
  'two in each round': yes('for i in 0..n { push(a, i); push(a, 0 - i) }'),
  'five in each round': yes('for i in 0..n { push(a, i); push(a, 0 - i); push(a, k); push(a, i * i); push(a, 3) }'),
  'two lists': yes('for i in 0..n { push(a, i * k); push(x, float(i) / 8.0); push(a, 7) }'),
  'only some': yes('for i in 0..n { let v = y[i] or 0.75; if v > 40.0 { push(x, v) } }'),
  'only some, from a list': over('for v in y { if v > 40.0 { push(x, v) } }'),
  'nearly none': yes('for i in 0..n { if i == 40 { push(a, i) } }'),
  'none at all': yes('for i in 0..n { if i < 0 - 1 { push(a, i) } }'),
  'only some, two lists': yes('for i in 0..n { let v = y[i] or 0.75; if v > 40.0 { push(x, v) } else { push(a, 3 + i); push(a, i) } }'),
  'one or the other': yes('for i in 0..n { let v = y[i] or 0.75; if v > 40.0 { push(x, v) } else { push(x, 0.0 - v) } }'),
  'two on each side, and one more': yes('for i in 0..n { if i % 3 == 0 { push(a, i); push(a, 1) } else { push(a, 2); push(a, i) }; push(a, 9) }'),
  'as many on both sides, deeper down': yes('for i in 0..n { if i % 3 == 0 { push(a, i); push(x, 0.5) } else { if i % 2 == 0 { push(a, 2) } else { push(a, 4) }; push(x, 1.5) }; push(a, 9) }'),
  'one, two or three': yes('for i in 0..n { push(a, i); if i % 2 == 0 { push(a, 5); if i % 4 == 0 { push(a, 6) } } }'),
  'four at most': yes('for i in 0..n { if i % 7 < 3 { push(a, i); push(a, 5); push(a, 6); push(a, 7) } }'),
  'some rounds are left early': yes('for i in 0..n { if i % 5 == 2 { continue }; push(a, i) }'),
  'left early after the push': yes('for i in 0..n { push(a, i); if i % 5 == 2 { continue }; push(x, float(i)) }'),
  'four lists': yes('let c: [int] = []; let d: [float] = []; for i in 0..n { push(a, i); push(x, 0.5); push(c, i * 2); push(d, float(i)) }; h = len(c) + len(d) * 3; for v in c { h = (h * 31 + v) % 1000003 }'),
  'four lists, only some': yes('let c: [int] = []; let d: [float] = []; for i in 0..n { if i % 3 == 0 { push(a, i) }; if i % 5 != 0 { push(x, 0.5) }; if i % 2 == 0 { push(c, i * 2) }; if i % 7 == 0 { push(d, float(i)) } }; h = len(c) + len(d) * 3; for v in c { h = (h * 31 + v) % 1000003 }'),
  'something that adds up beside it': yes('var s = 0; for i in 0..n { s += (b[i] or 3) % 100; push(a, s) }; h += s'),
  'it counts beside it': yes('var c = 0; for i in 0..n { if (y[i] or 0.0) > 30.0 { push(a, i); c += 1 } }; h += c'),
  'a variable of its own': yes('for i in 0..n { let q = i * k; let w = if q > 5 { q } else { 5 - q }; push(a, w % 1000) }'),
  'a variable that changes in the round': yes('for i in 0..n { var q = i; if i % 2 == 0 { q = q * 3 }; q += 1; push(a, q) }'),
  'if there is one': yes('for i in 0..n { if let v = b[i * 2] { push(a, v) } }', false),
  'if there is one, or else': yes('for i in 0..n { if let v = b[i * 2] { push(a, v) } else { push(a, 0 - 1) } }', false),
  'something else if there is none': yes('for i in 0..n { push(x, y[i * 2] or 0.25) }', false),
  'a try in the round': yes('for i in 0..n { let v = try { b[i * 2] } else { 5 }; push(a, v) }', false),
  'a try that writes in the round': yes('for i in 0..n { let v = try { b[i] = i; b[i * 2] } else { 5 }; push(a, v) }', false),
  'it fails halfway': yes('for i in 0..n { push(a, b[i * 2]) }', false),
  'it fails halfway, only some': yes('for i in 0..n { let v = b[i * 2]; if v % 2 == 0 { push(a, v) } }', false),
  'it fails at the end': yes('for i in 0..n { push(a, i); push(x, float(i)) }; h = b[n * 3]'),
  'another list is written to': yes('for i in 0..n { try { b[i] = i * 3 } else { h += 1 }; push(a, b[i] or 0) }'),
  'bytes are written to': yes('for i in 0..n { try { write_i32(r, 4 * i, i * k) } else { h += 1 }; push(a, read_i32(r, 4 * (i / 2)) or 0) }'),
  'one after the other': yes('for i in 0..n { push(a, i) }; for i in 0..n { push(a, a[i] or 0) }; for i in 0..n { push(x, float(i)) }').slice(0, 2).concat(false),
  'again and again': yes('for q in 0..4 { for i in 0..n { push(a, i + q) } }'),
  'again and again, only some': yes('for q in 0..4 { for i in 0..n { if (i + q) % 3 == 0 { push(a, i + q) } } }'),
  'a new list every time': yes('for q in 0..6 { let c: [int] = []; for i in 0..n { push(c, i * q) }; h = (h * 31 + len(c)) % 1000003; for v in c { h = (h * 31 + v) % 1000003 } }'),
  'a new list every time, only some': yes('for q in 0..6 { let c: [float] = []; for i in 0..n { let v = y[i] or 9.5; if v > float(q * 20) { push(c, v) } }; h = (h * 31 + len(c)) % 1000003; for v in c { h = (h * 31 + floor(v)) % 1000003 } }'),
  'lists in lists': yes('let all: [[int]] = []; for q in 0..6 { let c: [int] = []; for i in 0..n { push(c, i * q) }; push(all, c) }; for c in all { for v in c { h = (h * 31 + v) % 1000003 } }'),
  'the list changes from round to round of a loop around it': yes('var c: [int] = [1]; for q in 0..6 { let d: [int] = []; for i in 0..n { push(d, (c[i] or 2) * 3 % 101) }; c = d }; for v in c { h = (h * 31 + v) % 1000003 }'),
  'two names, and one of them grows': yes('let c = a; for i in 0..n { push(a, c[i] or 77) }'),
  'two names, and both grow': yes('let c = a; for i in 0..n { push(a, i); push(c, 0 - i) }'),
  'one of two lists': yes('let c = if k > 0 { a } else { b }; for i in 0..n { push(a, c[i] or 77) }'),
  'a contract': yes('for i in 0..n { assert i >= 0 && k > -100; push(a, i) }'),
  'a contract in a small function': yes('for i in 0..n { push(a, between(b[i] or 0, -5, 9)) }'),
  'a small function': yes('for i in 0..n { push(a, half(b[i] or 9)) }'),
  'in a struct': yes('let w = Pair { left: a, right: x }; for i in 0..n { push(w.left, i); push(w.right, 0.5) }'),
  'a round that does a lot': yes('for i in 0..n { let u = float(i); let v = sin(u) * 3.0 + sqrt(u); let w = if v > 2.0 { v - u } else { u * 0.5 }; push(x, v); push(x, w); push(x, u * v - w) }'),
  'very large numbers': yes('for i in 0..n { push(a, i * 1000000007 + k); push(x, float(i) * 1.0e300) }'),
  'a list outside all functions': [...yes('for i in 0..n { push(world, i) }; h += len(world); for i in 0..len(world) { h += pop(world) or 0 }'), 'not in WebAssembly'],      // (no function with such a variable is)
  // it doesn't go in blocks, because somebody looks at the list meanwhile, or nobody knows which list it is, or how much a round adds
  'how long it is': no('for i in 0..n { push(a, len(a)) }', true),
  'what is in it': no('for i in 0..n { push(a, a[i] or 77) }', true),
  'its last one': no('for i in 0..n { push(a, (a[len(a) - 1] or 1) * 3 % 1009) }', true),
  'something is taken off': no('for i in 0..n { push(a, i); if i % 3 == 0 { h += pop(a) or 0 } }', true),
  'it is written to': no('for i in 0..n { push(a, i); try { a[i] = 5 } else { } }', true),
  'a loop in the loop': no('for i in 0..n { for j in 0..3 { push(a, i * j) } }', true),
  'a while in the loop': no('for i in 0..n { var j = i; while j > 0 { j = j / 3; push(a, j) } }', true),
  'left for good': no('for i in 0..n { push(a, i); if i == 50 { break } }', true),
  'left with an answer': no('for i in 0..n { push(a, i); if i == 50 { return i } }', true),
  'a call that stays one': no('for i in 0..n { push(a, never(i % 9)) }', true),
  'a list out of a list': no('let all = [a, b]; for i in 0..n { push(all[i % 2] or a, i) }', true),
  'a list with a name that it gets in the round': no('for i in 0..n { let c = if i % 2 == 0 { a } else { b }; push(c, i) }', true),
  'five, but not always': no('for i in 0..n { if i % 2 == 0 { push(a, 1); push(a, 2); push(a, 3); push(a, 4); push(a, 5) } }', true),
  'more lists than there is room for': no('let c: [int] = []; let d: [int] = []; let e: [int] = []; for i in 0..n { push(a, 1); push(c, 2); push(d, 3); push(e, 4); push(x, 5.0) }; h += len(c) + len(d) + len(e)', true),
  'too few rounds': no('for i in 0..20 { push(a, i) }', true),
  'from below 0': no('for i in -5..n { push(a, i) }', true),
  'far out': no('for i in 3000000000..3000000000 + n { push(a, i - 3000000000) }', true),
  'a list of flags': no('let on: [bool] = []; for i in 0..n { push(on, i % 3 == 0) }; for q in on { h = h * 2 % 1000003 + (if q { 1 } else { 0 }) }', true),
  'a list of texts': no('let t: [str] = []; for i in 0..n { push(t, "x") }; h += len(t)', true),
  'a text in the round': no('for i in 0..n { let t = str(i); push(a, len(t)) }', true),
  'a new list in the round': no('for i in 0..n { let c = [i, 2]; push(a, c[1] or 0) }', true),
};
// These stop: the round where they do so is one of a block's. (And before they do, nothing's wrong)
const STOPS = {
  'a sum that is too large': yes('for i in 0..n { push(a, i * 1000000007 * 1000000007 * (k + 9)) }'),
  'a sum that is too large, only some': yes('for i in 0..n { if i % 3 == 0 { push(a, i * 1000000007 * 1000000007 * (k + 9)) } }'),
  'a contract that breaks': yes('for i in 0..n { assert i < 40 + k; push(a, i) }'),
  'a contract in a small function that breaks': yes('for i in 0..n { push(a, between(i, 0, 60 + k - i)) }'),
};

function program() {
  const fns = [];
  for (let f = 0; f < 4; f++) {
    let ids = 0; const ints = ['i', 'i', 'k', 'n'], floats = ['0.5', '3.0'], targets = maybe(4) ? ['a', 'x', 'c', 'd'].slice(0, 2 + rnd(3)) : [pick(['a', 'x', 'c', 'd'])], few = maybe(2);
    const I = (d = 0) => one([() => pick(ints), () => pick(ints), () => String(rnd(40) - 9), () => `(b[${pick(['i', 'i', 'i + 1', 'i * 2', '3'])}] or ${rnd(9)})`, () => (d > 2 ? 'i' : `(${I(d + 1)} ${pick(['+', '-', '+', '*'])} ${I(d + 1)}) % ${2 + rnd(200)}`), () => (d > 2 ? '2' : `(if ${B(d + 1)} { ${I(d + 1)} } else { ${I(d + 1)} })`), () => `(r[${pick(['i', 'i + 2', 'k'])}] or ${rnd(5)})`, () => `(${pick(['i', 'i', 'k + 20'])} / ${1 + rnd(9)})`]);
    const X = (d = 0) => one([() => pick(floats), () => pick(floats), () => `(y[${pick(['i', 'i', 'i + 1', 'i * 2'])}] or 0.25)`, () => `float(${pick(ints)})`, () => (d > 2 ? '1.5' : `(${X(d + 1)} ${pick(['+', '-', '*', '*'])} ${X(d + 1)})`), () => (d > 2 ? '0.1' : `(if ${B(d + 1)} { ${X(d + 1)} } else { ${X(d + 1)} })`), () => (d > 1 ? '2.5' : `${pick(['sqrt(abs', 'sin(abs', 'min(9.5, abs'])}(${X(d + 1)}))`)]);
    const B = (d = 0) => one([() => `i % ${2 + rnd(6)} ${pick(['==', '!=', '<', '>'])} ${rnd(4)}`, () => `${I(2)} ${pick(['<', '>', '==', '>='])} ${I(2)}`, () => `${X(2)} ${pick(['<', '>', '>='])} ${X(2)}`, () => (d > 2 ? 'i > 7' : `(${B(d + 1)} ${pick(['&&', '||'])} ${B(d + 1)})`), 'i > 30']);
    const push1 = (t = pick(targets)) => `push(${t}, ${'ac'.includes(t) ? I() : X()})`;
    const stmt = (d, room) => one([() => push1(), () => push1(), () => push1(), () => { const v = 'v' + ids++, isInt = maybe(2), s = `let ${v} = ${isInt ? I() : X()}`; (isInt ? ints : floats).push(v); return s; }, () => `h = (h * 31 + ${I()}) % 1000003`, () => (maybe(3) ? `try { b[${pick(['i', 'i + 3'])}] = ${I()} } else { h += 1 }` : `h += ${I(2)} % 7`),
      () => (few || d > 0 ? `if ${B()} { ${body(d + 1, 1 + rnd(2))} }${maybe(2) ? ` else { ${body(d + 1, 1 + rnd(2))} }` : ''}` : (() => { const t = pick(targets); return `if ${B()} { ${push1(t)} } else { ${push1(t)} }`; })()), () => (few && maybe(3) ? `if ${B()} { continue }` : push1()), () => (maybe(6) ? `h += b[${pick(['i', 'i + 20'])}]` : push1())]);
    const body = (d, many) => { const was = [ints.length, floats.length], out = []; for (let j = 0; j < many; j++) out.push(stmt(d)); [ints.length, floats.length] = was; return out.join('; '); };
    const range = one(['0..n', '0..n', '0..n', '1..n', '3..n + 5', 'k..n', '0..len(b)', '2..len(y) - 1', '0..90']); let loop = `for i in ${range} { ${body(0, 1 + rnd(4))}; ${push1()} }`; if (maybe(4)) loop = `for q in 0..3 { ${loop} }`;
    fns.push([F('f' + f, `let c: [int] = [5]; let d: [float] = []; ${loop}; ${maybe(3) ? `for i in 0..n { ${push1()} }; ` : ''}h = (h * 31 + len(c) + len(d) * 7) % 1000003; for v in c { h = (h * 31 + v % 1000) % 1000003 }; for v in d { if v > 1.0 { h = (h * 2 + 1) % 1000003 } }`), null, true]);
  }
  return fns;
}

const each = (n, f, seen = new Set()) => { if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { n.forEach((x) => each(x, f, seen)); return; } f(n); for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck'].includes(k)) each(n[k], f, seen); };
// JavaScript for what only a loop in blocks says. A list that `$room` hands out has a hole in every place that nobody filled
const GLUE = `const $views = new Map(), $hole = { hole: true }, $claim = (ok, what) => { if (!ok) throw new Error('CLAIM: ' + what); };
const $same = (a, b) => a === b, $room = (xs, from, n, j, few) => { $claim(Number.isSafeInteger(from) && Number.isSafeInteger(n) && from >= 0 && n >= 0 && from + n < 2 ** 31, 'room for ' + n + ' from ' + from); $claim(j < 4 && (!few || n <= $most), 'a place apart for ' + n + ', number ' + j);
  const t = []; for (let i = 0; i < from; i++) t.push($hole); for (let i = 0; i < n; i++) t.push($hole); $views.set(t, [xs, xs.length, from, n]); return t; }, $longer = (xs, t, from, k, few) => { const [ys, was, f, n] = $views.get(t); $views.delete(t); $claim(xs === ys && from === f, 'another list, or another place'); $claim(xs.length === was, 'the list changed meanwhile'); $claim(t.length === from + n && k <= n && (few || k === n), k + ' of ' + n + ' places, ' + t.length);
  for (let i = 0; i < t.length; i++) $claim((t[i] === $hole) === (i < from || i >= from + k), 'place ' + i + ' of ' + from + ' to ' + (from + k)); for (let i = 0; i < k; i++) $b.push(xs, t[from + i]); };
`;
(async () => {
  let bad = 0, calls = 0, stops = 0, fails = 0, invalid = 0, inBlocks = 0, planned = 0, loops = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'longer-'));
  const wrong = (at, what, src) => { if (bad++ < 6 || process.env.ALL) { console.log(`WRONG, ${at}: ${what}`); if (src && bad < 4) fs.writeFileSync(`/tmp/longer_bad${bad}.spr`, src); } };
  // The same compiler, with blocks of a few rounds only
  const sharp = path.join(dir, 'sharp'); for (const d of ['src', 'std']) fs.cpSync(path.join(home, d), path.join(sharp, d), { recursive: true });
  { const p = path.join(sharp, 'src/longer.js'); let t = fs.readFileSync(p, 'utf8'); for (const [a, b] of [['BLOCK = 65536, FEW = 1024,', 'BLOCK = 11, FEW = 6,'], ['LEAST = 16,', 'LEAST = 4,']]) { if (t.split(a).length !== 2) { console.log(`src/longer.js no longer says: ${a}`); process.exit(1); } t = t.replace(a, b); } fs.writeFileSync(p, t); }
  const WAYS = [['as it is', require(path.join(home, 'src/load.js')), require(path.join(home, 'src/native.js')).buildNative, 1024 * 4], ['in small blocks', require(path.join(sharp, 'src/load.js')), require(path.join(sharp, 'src/native.js')).buildNative, 6 * 4]], S = WAYS[0][1];
  const loopsOf = (T, ast) => T.withMiddles(ast, () => { let k = 0; each(ast.body, (n) => { if (n.kind === 'For' && n.left) k++; }); return k; });
  async function test(at, fns, times) {
    const go = `fn go(which: int, la: int, lb: int, seed: int, n: int, k: int, how: int) -> int {
  let a: [int] = []; let b: [int] = []; let x: [float] = []; let y: [float] = []; let r = new_bytes(lb); var q = seed + 1; var h = 0
  var i = 0; while i < la || i < lb { q = (q * 16807) % 2147483647; if i < la { push(a, q / 1000 % 41 - 20); push(x, float(q / 100 % 1000) / 8.0) } else { }; if i < lb { push(b, q / 500 % 61 - 20); push(y, float(q / 300 % 1000) / 8.0); try { r[i] = q % 200 } else { } } else { }; i += 1 }
  if how == 1 { try { h = call(which, a, b, x, y, r, n, k); fail "no" } else { h = 11 } }
  else if how == 2 { try { h = pop(a) + floor(pop(x)); h += pop(a); h = (h + call(which, a, b, x, y, r, n, k)) % 1000003; push(a, 5); fail "no" } else { h += 12 }; h = h * 3 + (call(which, a, b, x, y, r, n, k) or -5) }
  else if how == 3 { try { h = pop(a); push(a, 1); h = (h + call(which, a, b, x, y, r, n, k)) % 1000003; try { h = (h * 7 + call(which, a, b, x, y, r, n, k)) % 1000003; fail "no" } else { h += 13 }; h = (h * 7 + call(which, a, b, x, y, r, n / 2, k)) % 1000003 } else { h = 14 } }
  else if how == 4 { h = call(which, a, a, x, x, r, n, k) or -4 }
  else if how == 5 { try { h = call(which, a, a, x, x, r, n, k); if k % 2 == 0 { fail "no" } } else { h = 15 } }
  else { h = call(which, a, b, x, y, r, n, k) or -3 }
  h = (h * 31 + len(a)) % 1000003; for v in a { h = (h * 31 + v % 1000003) % 1000003 }; h = (h * 31 + len(b)) % 1000003; for v in b { h = (h * 31 + v % 1000003) % 1000003 }; for v in r { h = (h * 31 + v) % 1000003 }
  let z = new_bytes(8); for l in [x, y] { h = (h * 31 + len(l)) % 1000003; for v in l { write_f64(z, 0, v) or { }; h = (h * 31 + (read_i32(z, 0) or 0) % 1000003 + (read_i32(z, 4) or 0) % 1000003) % 1000003 } }
  h
}
`;
    const src = `${SMALL}${fns.map(([f]) => f).join('\n')}\nfn call(which: int, ${ARGS}) -> int <fails> {\n${fns.map((_, i) => `  if which == ${i} { return f${i}(a, b, x, y, r, n, k) }`).join('\n')}\n  0\n}\n${go}`;
    if (process.env.SHOW) console.log(src); const js = await S.load(src, { wasm: false }); if (js.errors.length) { const e = js.errors[0]; if (invalid++ < 3) console.log(`not a program (${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); return; }
    const all = []; for (let i = 0; i < times; i++) {
      const f = rnd(fns.length), n = i < 50 ? i : maybe(12) ? 900 + rnd(3000) : rnd(90), how = pick([0, 0, 0, 1, 2, 3, ...(fns[f][2] ? [4, 5] : [])]), a = [f, rnd(3) * rnd(25), rnd(4) ? n + rnd(4) : rnd(60), rnd(1e6), maybe(25) ? -rnd(5) : n, rnd(11) - 4, how]; if (how > 3) a[5] = Math.min(a[5], 5);
      let x; try { x = String(js.fns.go(...a)); } catch (e) { x = '! ' + e.message.split('\n')[0]; } calls++; if (x[0] === '!') stops++; all.push([a, x]);
    }
    for (const [how, T, build, most] of WAYS) {
      const toJS = T.toJS, made = { js: 0 }; T.toJS = (ast, steps) => T.withLonger(ast, () => { each(ast.body, (n) => { if (n.kind === 'For' && n.left) made.js++; }); return `const $most = ${most};\n${GLUE}${toJS(ast, steps).replace(/\$b\.(\$(?:same|room|longer)\()/g, '$1')}`; }); let split; try { split = await T.load(src, { wasm: false }); } finally { T.toJS = toJS; }
      const wa = await T.load(src, { wasm: 'always' }); let left = 0; each(wa.ast.body, (n) => { if (n.left) left++; }); if (left) { wrong(at, 'the program is not put back as it was', src); return; } if (!wa.wasm || wa.wasm.error) { wrong(at, `${how}, WebAssembly: ${wa.wasm && wa.wasm.error}`, src); return; }
      const off = fns.some((f) => f[3]) ? [] : wa.wasm.skipped.filter((f) => /^f\d/.test(f.name)); if (off.length) wrong(at, `${off[0].name} isn't in WebAssembly: ${off[0].reason}`, src); inBlocks += loopsOf(T, wa.ast);
      if (T === S) { const k = loopsOf(T, wa.ast); if (fns[0][1] === null) { each(wa.ast.body, (n) => { if (n.kind === 'For' && n.line > 6 && n.line < 7 + 4 * fns.length) loops++; }); planned += k; } else if (fns[0][1] !== k > 0) wrong(at, k ? 'it goes in blocks' : 'it does not go in blocks, so this tests nothing', src); }
      const run = (m, a) => { try { return String(m.fns.go(...a)); } catch (e) { return '! ' + e.message.split('\n')[0]; } };
      for (const [a, x] of all) { const u = run(split, a), z = run(wa, a); if (x !== u) wrong(at, `${how}, go(${a}) is ${x}, but ${u} in blocks`, src); if (x !== z) wrong(at, `${how}, go(${a}) is ${x} on JavaScript, ${z} on WebAssembly`, src); if (bad > 40) return; }
      if (process.env.NATIVE === '0') continue;
      const n = T.compile(`${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 7 { try { print(go(${[0, 1, 2, 3, 4, 5, 6].map((j) => `to_int(calls[i * 7 + ${j}])`).join(', ')})) } else { print("no") } }\n`, { wasm: false }), rep = n.errors.length ? { reason: n.errors[0].message } : T.nativeReport(n.ast), exe = path.join(dir, 'p');
      if (!rep.ok) { wrong(at, `not native: ${rep.reason}`, src); return; } if (process.env.VALGRIND) T.portable = true; build(T, rep, exe, { portable: !!process.env.VALGRIND });
      const native = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([a]) => a.join(' ')).join(' ')); const args = process.env.VALGRIND ? ['-q', '--error-exitcode=9', '--leak-check=full', exe] : [], x = cp.spawnSync(args.length ? 'valgrind' : exe, args, { encoding: 'utf8', timeout: 60000, cwd: dir }); if (args.length && x.status === 9) wrong(at, `${how}, valgrind: ${x.stderr.split('\n').slice(0, 4).join(' ')}`, src); return (x.stdout + x.stderr).trim(); };
      const fine = all.filter(([, x]) => x[0] !== '!'), got = native(fine).split('\n'); fine.forEach(([a, x], i) => { if (got[i] !== x) wrong(at, `${how}, go(${a}) is ${x} on JavaScript, ${got[i]} natively`, src); });
      const why = (x) => x.replace(/^! /, '').split('\n')[0]; all.filter(([, x]) => x[0] === '!').slice(0, 4).forEach((q) => { const x = native([q]); if (why(x) !== why(q[1]).replace(/ with \w+ = .*/, '')) wrong(at, `${how}, go(${q[0]}): ${why(q[1])} on JavaScript, ${x} natively`, src); });
    }
  }
  const chosen = [...Object.entries(CASES), ...Object.entries(STOPS)].filter(([k], i) => (!ONLY || ONLY.test(k)) && i % OF === PART); for (const [what, [body, ...more]] of chosen) { const was = stops; await test(`case "${what}"`, [[F('f0', body), ...more]], 110); if (STOPS[what] && stops === was) wrong(`case "${what}"`, 'it never stops'); if (!STOPS[what] && stops !== was) wrong(`case "${what}"`, 'it stops'); }
  if (OF > 1) seed = (seed * 7919 + PART * 104729) % 2147483647; for (let i = PART; i < N; i += OF) await test(`seed ${seed}`, program(), 140);
  fs.rmSync(dir, { recursive: true });
  console.log(`longer: ${chosen.length} cases and ${Math.ceil((N - PART) / OF)} programs, ${inBlocks} loops in blocks (${planned} of the ${loops} random ones), ${stops} of ${calls} calls stop, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || (N > 3 && planned < N / OF) ? 1 : 0;
})();
