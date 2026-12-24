// Random programs on strings, lists and structs with strings in them, and maps a function keeps to itself:
// WebAssembly has its own strings and maps for those (src/text.js), and loops there give back the memory a
// round took. JavaScript must agree, and so must native code. First come CASES: one for each rule that keeps
// something from going wrong, and that random programs hardly ever need.
//   node tests/text_fuzz.js [programs] [seed]        NATIVE=0 leaves native out; VALGRIND=1 also checks its memory
//   SPROUT=folder tests the compiler in another folder; HASH=1 node tests/stress.js text_fuzz: other keys in the way of every look-up
//   STRESS=1: long strings from 16 letters on, so that joining is put off nearly every time (shorter ones have to be in one piece)
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const real = fs.readFileSync;
if (process.env.STRESS) fs.readFileSync = (p, ...a) => { const s = real(p, ...a); return String(p).endsWith('text.js') ? s.replace('JOIN = 256', 'JOIN = 16').replace('i32(JOIN - 24)', 'i32(1)') : s; };
const from = process.env.SPROUT ? path.resolve(process.env.SPROUT) : path.join(__dirname, '..'), S = require(path.join(from, 'src/load.js')), { buildNative } = require(path.join(from, 'src/native.js')); fs.readFileSync = real;
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => pick(a)();
let fresh = 0, inLoop = 0, inTry = false, clean = false, names = [];
// A loop gives memory back only if it puts no string or list in a variable from outside, so half of them don't.
const OUTER = /(^|[^\w.])(s|u|xs|m|w|p|p\.name|p\.tags) (\+)?= |swap\(/;
const may = (s) => (inTry || rnd(12) === 0 ? s : `try { ${s} } else { t += 1 }`);   // something that can fail: hardly ever outside a try, or the program would show nothing
const LIT = ['""', '"\\0"', '"a"', '"b"', '"ab"', '"é"', '"😀"', '"key"', '"the quick brown fox"', '"\\n"', '"0"', '"-12"', '"1.5"', '" x "'];
const num = () => one([() => 't', () => 'i0', () => String(rnd(12)), () => `len(${str(0)})`, () => 'len(xs)', () => `len(${pick(['m', 'w'])})`, () => 'p.n', () => 't * 1000003', () => `-${rnd(200)}`, () => '(m["a"] or 3)', () => `(find(${str(0)}, ${str(0)}) or -1)`, () => `(code(${str(0)}) or 7)`, () => `(to_int(${str(0)}) or 9)`]);
const atom = () => one([() => pick(LIT), () => pick(LIT), () => 's', () => 'u', () => 'p.name', () => `str(${num()})`, () => `(xs[${idx()}] or ${pick(LIT)})`, () => `(p.tags[${idx()}] or s)`, () => `(w[${pick(['s', '"a"', '"b"', 'u'])}] or "none")`, () => (names.length ? pick(names) : 'u')]);
const idx = () => pick(['0', '1', 't % 3', 'i0', 'len(xs) - 1', '2']);
function str(d = 2) {
  if (!d) return atom();
  return one([atom, atom, () => `(${str(d - 1)} + ${str(d - 1)})`, () => `(${str(d - 1)} + str(${num()}))`, () => `(${str(d - 1)} + str(${num()}) + ${str(d - 1)})`, () => `(str(${num()}) + ":" + ${str(d - 1)} + str(${cond(0)}))`,
    () => `(slice(${str(d - 1)}, ${pick(['0', '1', 't % 4'])}, ${pick(['2', '1', 't % 5', '3'])}) or "cut")`, () => `(${str(d - 1)}[${idx()}] or "no")`, () => `upper(${str(d - 1)})`, () => `lower(${str(0)})`, () => `trim(${str(0)})`, () => `replace(${str(d - 1)}, ${pick(['"a"', '"k"', 'u'])}, ${str(0)})`,
    () => `repeat(${str(0)}, ${rnd(4)})`, () => `char(${pick(['65 + t % 26', '233', '128512', '97'])})`, () => `(risky(${str(d - 1)}) or ${str(0)})`, () => `join(${pick(['xs', 'p.tags'])}, ${pick(LIT)})`, () => `mk(${str(0)}).name`, () => `str(float(${num()}) / 4.0)`]);
}
const cond = (d = 1) => one([() => `${str(d)} == ${str(d)}`, () => `${str(d)} != ${pick(LIT)}`, () => `${str(d)} < ${str(d)}`, () => `${str(d)} >= ${str(0)}`, () => `t % 3 == 0`, () => `has(m, ${str(d)})`, () => `starts_with(${str(d)}, ${str(0)})`, () => `ends_with(${str(d)}, ${str(0)})`, () => `(p.name[0] or "") == "a"`, () => `len(xs) > 4`]);
const key = () => pick(['s', 'u', '"a"', '"k" + str(i0 % 5)', 'p.name', '"a" + s', '""']);
const keep = (v, e) => `${v} = cap(${e})`;
function act(d) { let r; do r = act1(d); while (clean && OUTER.test(r)); return r; }
function act1(d) {
  return one([
    () => may(pick([`t = (t + code(${str()})) % 1009`, `t = to_int(${str(0)}) % 1009`, `s = slice(${str()}, 1, ${rnd(5)})`, `u = ${str(1)}[${idx()}]`, `t = t + find(${str()}, ${pick(LIT)})`])),
    () => keep('s', str()), () => keep('s', str()), () => keep('u', str()), () => keep('s', `s + ${atom()}`), () => `s += ${pick(LIT)}`, () => `if len(xs) < 60 { push(xs, cap(${str()})) }`, () => `if len(xs) < 60 { push(xs, s) }`, () => may(`xs[${idx()}] = cap(${str()})`),
    () => `m[${key()}] = ${num()} % 1000`, () => { const k = pick(['s', 'u', '"a"']); return `m[${k}] = (m[${k}] or 0) + 1`; }, () => { const k = pick(['s', 'u']); return `m[${k}] = (m[${k}] or t) * 2 % 1009 + (m[${key()}] or 1)`; }, () => may(`m[${key()}] += ${rnd(9)}`), () => { const k = pick(['s', 'u', '"a"']); return `m[${k}] = if ${cond(0)} { ${pick([`remove(m, ${k})`, `m[${key()}] = 5`, `m[${k}] = 8`, `m["n" + str(t)] = 1`])}; (m[${k}] or 2) + 1 } else { (m[${k}] or 0) + (m[${key()}] or 1) }`; },
    () => keep('u', `(w[${key()}] or "-") + "w"`), () => `w[${key()}] = cap(${str()})`, () => may(`w[${key()}] += "+"`) + `; if len(w[u] or "") > 500 { w[u] = "" }`, () => `remove(${pick(['m', 'w'])}, ${key()})`, () => { const k = pick(['s', 'u', '"a"', '"z" + str(t)']); return `try { ${pick([`m[${k}] = 1`, `remove(m, ${k})`, `for j in 0..7 { m["g" + str(j)] = j }`])}; if t % 3 > 0 { fail } } else { t += 1 }\nif has(m, ${pick([k, '"g3"'])}) { t += 5 }`; }, () => `for k in m { ${pick(['remove(m, k)', 'remove(m, "a")', 't += 1'])}; if len(m) < 30 { m[cap(k) + "+" + str(t % 9)] = t; m["h" + str(t)] = 1 } else { break }; t = (t * 3 + 1) % 1009 }`, () => `p.name = cap(${str(1)})`, () => `p = mk(${str(1)})`, () => `if len(p.tags) < 40 { push(p.tags, cap(${str(1)})) }`,
    () => `note(p, ${str(1)})`, () => `swap(&p, ${str(1)})`, () => `t = (t * 7 + ${num()} % 1000) % 1009`, () => `t = (t + tally(${str(1)})) % 1009`, () => `p.tags = split(${str(1)}, ${pick(['"a"', '" "', '","', 's'])}); if len(p.tags) > 40 { p.tags = [] }`, () => `sort(xs)`, () => `xs = keys(${pick(['m', 'w'])})`, () => `xs = values(w)`, () => `m = dict()`,
    () => (inTry ? `if ${cond()} { fail }` : keep('s', str())), ...(inLoop ? [() => `if ${cond()} { ${pick(['break', 'continue'])} }`, () => (rnd(6) ? `t += 3` : `if ${cond(0)} { return s + u }`)] : []),
    ...(d ? [() => `if ${cond()} { ${acts(d - 1)} } else { ${acts(d - 1)} }`, () => `try { ${tryActs(d - 1)} } else { ${acts(d - 1)} }`, () => `try { ${tryActs(d - 1)} } else { t += 2 }`, () => loop(d), () => loop(d), () => loop(d), () => { const v = 'v' + fresh++; const e = str(); names.push(v); const r = `let ${v} = ${e}\n${acts(d - 1)}`; names.pop(); return `if true { ${r} }`; }] : []),
  ]);
}
const acts = (d) => { const n = names.length, r = Array.from({ length: 1 + rnd(3) }, () => act(d)).join('\n'); names.length = n; return r; };
const tryActs = (d) => { const was = inTry; inTry = true; const r = acts(d) + (rnd(3) ? `\nif ${pick(['t % 2 == 0', 't % 3 > 0', 'true'])} { fail }` : ''); inTry = was; return r; };
function loop(d) {
  const v = 'c' + fresh++, w = 'k' + fresh++, was = clean; inLoop++; if (rnd(2)) clean = true;
  const body = (x) => { if (x) names.push(x); const r = acts(d - 1); if (x) names.pop(); return r; };
  const r = one([
    () => `for ${v} in 0..${1 + rnd(6)} { ${body()} }`, () => `for ${v} in slice(s, 0, 7) or s { ${body(v)} }`, () => `${rnd(2) ? 'm["q" + str(t)] = 1; m["r"] = 2; w["r" + str(t % 5)] = u\n' : ''}for ${v} in ${pick(['m', 'w'])} { t += 1; if len(m) + len(w) > 40 { break }; ${body(v)} }`,
    () => `for ${v} in ${pick(['p.tags', 'xs', 'keys(m)', 'split(s, "a")', '["x", u, s]'])} { if len(${v}) > 90 { break }; ${body(v)} }`,
    () => `var ${w} = ${1 + rnd(6)}\nwhile ${w} > 0${rnd(2) ? ` and len(s + str(${w})) < 90` : ''} { ${w} -= 1; ${body()} }`,
  ]);
  inLoop--; clean = was; return r;
}
const program = () => { fresh = 0; names = []; inLoop = 0; inTry = clean = false; return `struct P { name: str, tags: [str], n: int }
fn cap(s: str) -> str { if len(s) > 300 { slice(s, 0, 9) or "" } else { s } }   # (or strings double without end)
fn mk(s0: str) -> P { let s = cap(s0); P { name: s + "'", tags: [s, "t", str(len(s))], n: len(s) } }
fn risky(s: str) -> str <fails> { if len(s) % 3 == 1 { fail }; s + "?" }
fn note(p: P, s: str) { if len(p.tags) < 40 { push(p.tags, cap(s) + "n") } }
fn swap(p: inout P, s: str) { p.name = cap(s) + "s"; p.n += 1 }
fn tally(s: str) -> int { var m: map[int] = dict(); var t = 0; for c in s { m[c] = (m[c] or 0) + 1 }; for k in m { t = t * 3 % 1000 + (m[k] or 0) }; t }
fn show(p: P) -> str { p.name + "/" + join(p.tags, ",") + "/" + str(p.n) }
fn go(xs0: [str], n: int) -> str <fails> {
  var xs = xs0
  var m: map[int] = dict()
  var w: map[str] = dict()
  var s = "a"
  var u = "start"
  var t = n
  var p = mk("p")
  for i0 in 0..${pick([1, 3, 8, 20])} {
    ${(inLoop = 1, Array.from({ length: 2 + rnd(5) }, () => act(2)).join('\n'))}
  }
  var out = s + "|" + u + "|" + str(t) + "|" + show(p) + "|" + join(xs, ";")
  for k in m { out = out + k + "=" + str(m[k] or 0) + " " }
  for k in w { out = out + k + "=" + (w[k] or "") + " " }
  out
}
for i in 0..6 { let xs = ["one", "a", "zz"]; print(go(xs, i) or "failed"); print(xs) }`; };
// name -> [outside the function, what's in it, for n = 3]. Each gives a text
const SHOW = (m) => `var r_${m} = ""; for k in ${m} { r_${m} += k + "=" + str(${m}[k] or 0) + " " }`;
const CASES = {
  'an empty text between two halves': ['', 'let e = if n > 5 { "x" } else { "" }; let a = "\\u{D83D}" + e + "\\u{DE00}"; let b = "<\\u{D83D}" + e + "\\u{DE00}>"; str(a == "😀") + len(a) + a + b'],
  'half a character, known or cut': ['', 'let e = "😀" + n; let h = slice(e, 0, 1) or ""; let l = slice(e, 1, 2) or ""; str(h == "\\u{D83D}") + str(l == "\\u{DE00}") + str(h == l) + (h + "\\u{DE00}") + ("\\u{D83D}" + l)'],
  'known texts that differ late': ['', 'let a = "12345678a" + n; let b = "1234567890123" + n; str(a == "12345678b3") + str(a == "12345678a3") + str("12345678a4" == a) + str(a != "12345678a3x") + str(b == "12345678901233") + str(b == "12345678901234") + str(b == "12345678901243") + str(b == "12345678a3")'],
  'any two lengths': ['', 'let t = "abcdefghijklmnopqrstuvwxyz"; var h = 0; for i in 0..19 { for j in 0..19 { let a = slice(t, 0, i) or ""; let b = slice(t, 26 - j, 26) or ""; let c = a + b; for x in c { h = (h * 31 + (code(x) or 0)) % 1000003 }; h = (h * 7 + len(c)) % 1000003 } }; str(h)'],
  'many big numbers': ['', 'let b = -9223372036854775807; let s = "" + b + b + b + b + b + b + b + b + b + b + b + b + b + b + b; str(len(s)) + s'],
  'a long text and many numbers': ['', 'let a = repeat("0123456789", 25); let b = 123456789012342 + n; let s = a + b + b + b + b + b + b + b + b + b + b + b + b + b; str(len(s)) + s'],
  'a long known piece where there is little room': ['', `var s = repeat("0123456789", 10); s += repeat("abcdefghij", 10); for i in 0..n { s += "${'a piece of a hundred and fifty letters, '.repeat(4).slice(0, 150)}" + i }; s`],
  'keys that begin alike': ['', 'let m: map[int] = dict(); for i in 0..40 { m["a key that is longer than sixteen letters, " + str(i)] = i; m["k" + str(i)] = i * 3 }; m["a"] = 1; m["a\\0"] = 2; m["a\\0\\0"] = 3; let z: map[int] = dict(); for i in 0..12 { z["z" + repeat("\\0", i)] = i }; var t = 0; for i in 0..13 { t = (t * 5 + (z["z" + repeat("\\0", i)] or 17)) % 1000 }; for i in 0..42 { t = (t * 3 + (m["a key that is longer than sixteen letters, " + str(i)] or 7)) % 1000; t = (t * 3 + (m["k" + str(i)] or 11)) % 1000 }; str(t) + len(m) + str(m["a"] or 0) + str(m["a\\0"] or 0) + str(m["a\\0\\0"] or 0) + str(has(m, "a\\0\\0\\0"))'],
  'counted under another key': ['struct Bag { m: map[int], k: str, i: int }', `let m: map[int] = dict(); let w: map[int] = dict(); let ks = ["a", "b", "c", "a"]; let j = n - 2
    m["a"] = 5; m["b"] = 7; m["c"] = 9; m["2"] = 60; m["x3"] = 70; m["ac"] = 80; w["a"] = 100; var k = "a"; let l = "b"; let p = Bag { m: m, k: "a", i: 1 }; let q = Bag { m: w, k: "c", i: 2 }
    m[k] = (m[l] or 0) + 1; p.m["a"] = (q.m["a"] or 0) + 1; p.m[p.k] = (p.m[q.k] or 0) + 1; try { m[ks[j]] = (m[ks[j + 1]] or 0) + 1 } else { }
    m[str(j)] = (m[str(j + 1)] or 20) + 1; m[str(p.i)] = (m[str(q.i)] or 30) + 1; m["x" + str(j + 1)] = (m["x" + str(j + 2)] or 40) + 1; m[k + "b"] = (m[k + "c"] or 50) + 1; m["ab"] = (m["a"] or 0) + 1
    let xs = ["one that is long enough", "two"]; let ys = ["another that is long enough", "2"]; try { xs[0] = ys[0] + "!"; xs[1] = xs[0] + "?"; ys[1] = ys[1] + xs[1] } else { }
    ${SHOW('m')}; ${SHOW('w')}; r_m + r_w + join(xs, "|") + join(ys, "|")`],
  'the key is another one when it is looked for again': ['struct Num { i: int, s: str }\nvar one = Num { i: 5, s: "a" }\nfn next() -> int { one.i += 1; 20 }\nfn bump(p: inout Num) -> int { p.i += 1; 5 }\nfn up(xs: [int]) -> int { try { xs[0] += 1 } else { }; 10 }\nfn upper1(ps: [Num]) -> int { try { ps[0].i += 1 } else { }; 40 }', `let m: map[int] = dict(); for i in 0..9 { m[str(i)] = i * 100 }; var p = Num { i: 1, s: "a" }; let xs = [4, 5]
    m[str(p.i)] = bump(&p) + (m[str(p.i)] or 0); try { m[str(xs[0])] = up(xs) + (m[str(xs[0])] or 0) } else { }; m[str(p.i)] = (m[str(p.i)] or 0) + bump(&p) + (m[str(p.i)] or 0)
    m[str(one.i)] = next() + (m[str(one.i)] or 0); let ps = [Num { i: 7, s: "b" }]; try { m[str(ps[0].i)] = upper1(ps) + (m[str(ps[0].i)] or 0) } else { }; ${SHOW('m')}; r_m`],
  'a value that changes the map': ['fn add(m: map[int], n: int) -> int { for i in 0..50 { m["new" + str(i * n)] = i }; 7 }', 'let m: map[int] = dict(); m["a"] = 1; m["a"] = (m["a"] or 0) + add(m, n); m["b"] = add(m, 7) + (m["b"] or 3); m["a"] = (m["a"] or 0) + { remove(m, "a"); 4 }; str(m["a"] or -1) + str(m["b"] or -1) + str(len(m))'],
  'only looked for the round before': ['', `let m: map[int] = dict(); m["k0"] = 1; m["k1"] = 2; m["k2"] = 3; for i in 0..9 { m["k" + str(i % 3)] = if i % 2 == 0 { (m["k" + str(i % 3)] or 0) + 1 } else { 50 + i } }; ${SHOW('m')}; r_m`],
  'the text that is cut up goes away': ['', `var s = "a text to cut up, in pieces, that are long enough, " + str(n); var sep = slice("(, )", 1, 3) or ""; var r = ""
    for w in split(s, sep) { s = "gone, " + w; sep = str(n) + "!"; r += w + "|" }
    for w in split(s, { s = "changed as well, and long enough " + str(n); " " }) { r += w + "/" }; for w in split(s, sep) { r += w }; r + s`],
  'a key that a failure brings back': ['', `let m: map[int] = dict(); for i in 0..12 { m["a key number " + str(i)] = i }
    try { remove(m, "a key number 3"); remove(m, "a key number " + str(n + 1)); var x = ""; for i in 0..20 { x += "another text " + str(i); let y = "a key n" + str(i) + "mber"; if y == x { x = "" } }; if len(x) > 3 { fail } } else { }; ${SHOW('m')}; r_m`],
  'what a try no longer needs': ['', `let xs = ["a text that is long enough " + str(n)]; var t = 0; try { for i in 0..5 { let a = xs[0] or ""; xs[0] = "another " + str(i) + a; let b = a + "?"; t += len(b) }; if t > 9 { fail } } else { }; (xs[0] or "gone") + str(t)`],
  'made in a try, changed there, and gone before it fails': ['struct Made { s: str, k: int }\nvar seen = 0', `var t = n; try {
      for i in 0..5 { var q = Made { s: "one " + str(i), k: i }; q.s = "two and more letters " + str(i); q.k += 1; let m: map[str] = dict(); m[q.s] = q.s; m["b"] = str(i); remove(m, "b"); let ys = ["three", q.s]; try { ys[0] = "four" + str(i); if i % 2 == 0 { fail } } else { }; seen += len(q.s) + q.k + len(m) + len(ys[0]) }
      if seen > 9 { fail } } else { t += 1 }; str(t) + " " + str(seen)`],
  'what a failure brings back, though the last who used it has let go': ['struct Held { s: str, k: int }', `let xs = ["a text that is long enough " + str(n), "b"]; let w: map[str] = dict(); w["k"] = "another that is long enough" + str(n); var p = Held { s: "a third that is long enough " + str(n), k: 1 }; var t = 0
    try { for i in 0..2 { let a = xs[0]; xs[0] = "c"; let b = w["k"]; w["k"] = "d"; let c = p.s; p.s = "e"; t += len(a) + len(b) + len(c) }; let ys: [str] = []; for i in 0..9 { push(ys, "letters in the same place " + str(i)) }; if len(ys) > 3 { fail } } else { }
    (xs[0] or "gone") + (w["k"] or "gone") + p.s + str(t)`],
  'by position, where another text was': ['', 'var r = ""; for k in [75, 700] { let a = repeat("é", k); let b = repeat("0123456789", k / 10 + 1); for i in 0..8 { let s = if i % 2 == 0 { a + b } else { b + a }; r += slice(s, k + 60, k + 64) or "-" } }; r'],
  'pieces from an arena, in a list that stays': ['', `var keep: [str] = []; var more: [str] = []; let s = "a text to cut up,, in pieces,, that are long enough,, " + str(n); arena { keep = split(s, ","); more = split(s, ",,"); push(keep, "one more, and long enough too " + str(n)) }
    arena { var x = ""; for i in 0..9 { let y = "other letters in its place " + str(i); x = y + x }; if len(x) < 9 { push(keep, x) } }; join(keep, "|") + join(more, "|")`],
  'letters that begin like half a character': ['', 'var t = ""; for x in bytes_of("힣" + repeat("\\u{D83D}", n) + "x퀀\\u{DE00}ퟻ") { t += str(x) + "," }; t'],
  'a map that a condition empties': ['', `var m: map[int] = dict(); m["a"] = n; var w: map[str] = dict(); w["k"] = "v"; for i in 0..4 { if has(m, str(i - 1)) { m = dict() }; if has(w, "l") { w = dict() } else { w["l"] = str(i) }; m[str(i)] = i }; ${SHOW('m')}; r_m + str(len(w)) + (w["k"] or "none")`],
  'a condition that changes a text': ['struct Step { s: str, n: int }\nfn step(p: inout Step) -> bool { p.s = str(p.n) + "-" + p.s; p.n += 1; p.n < 5 }', 'var p = Step { s: "a", n: 0 }; var h = 0; while step(&p) { let t = "abc" + str(p.n) + "0123456789"; h += len(t) }; p.s + str(h)'],
  'many notes about what is gone, and then a failure': [`fn noted(n: int, w: str) -> str {
  let old = array(500, 7); var t = 0
  try {
    for i in 0..n {
      let word = w + str(i); let pad = array(if i > 20000 && i % 20 == 0 { 1 + (i / 20) % 900 } else { 1 }, 0); let xs = array(4, i)
      try { xs[i % 4] = 1; old[i % 500] = i; if len(word) > 9 { fail } } else { t += 1 }
      t = (t + (xs[i % 4] or 0) + len(pad)) % 1000003
    }
    if t >= 0 { fail }
  } else { t = 1 }
  for x in old { t = (t * 3 + x) % 1000003 }
  str(t)
}`, 'noted(34000, "a")'],
  'a number in text that is too large': ['', 'let a = "9007199254740" + 990 + n; str(to_int(a) or 0) + str(to_int(a + "00000") or 7)'],
  'what JavaScript has to look at': ['', 'let a = "é" + n; let u = slice(a, 5, 9) or ""; upper(a) + lower("ÀB" + n) + upper("stra\\u{DF}e" + n) + replace("ab" + n, u, "-") + replace(a, "", "") + str(to_int("1_00" + n) or 0) + str(to_int(" 7" + n) or 0) + str(to_int(a) or -1) + (if (to_float("1e" + n) or 0.0) == 1000.0 { "f" } else { "?" }) + (if (to_float(a) or -1.0) < 0.0 { "f" } else { "?" })'],
  'sorted by units': ['', 'let xs = ["\\u{FF61}", "😀", "z", "\\u{D83D}", "\\u{DE00}a", "é", "힣", "\\u{E000}", "😀a", "Z", "\\u{DE00}", ""]; sort(xs); str(xs)'],
};
// These don't have their text in WebAssembly's memory: numbers that are too large, maps in structs or handed on, variables outside functions,
// the text of a whole list, arenas, bytes
const ELSEWHERE = ['many big numbers', 'a value that changes the map', 'made in a try, changed there, and gone before it fails', 'counted under another key', 'the key is another one when it is looked for again', 'pieces from an arena, in a list that stays', 'letters that begin like half a character', 'sorted by units'];
const TOO_LARGE = ['a number in text that is too large'];      // and these are worked out again as JavaScript
const cases = Object.entries(CASES), CASED = [...cases.map(([, [head, body]], i) => `${head}\nfn case${i}(n: int) -> str { ${body} }`), ...cases.map((x, i) => `print("${i}: " + case${i}(3))`)].join('\n');
(async () => {
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => L.push(s), ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP' + (/internal|undefined|wasm|memory access/i.test(e.message || e) ? e.stack || e : '')); } return L.join('\n').trim(); };
  let ran = 0, bad = 0, invalid = 0, inWasm = 0, why = {}, not = {}; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-'));
  for (const [name, [head, body]] of cases) if (!ELSEWHERE.includes(name)) {
    const wasmStats = { calls: 0, bails: 0 }; await run(`${head}\nfn alone(n: int) -> str { ${body} }\nprint(alone(3))`, { wasm: 'always', host: { wasmStats } });
    if (TOO_LARGE.includes(name) ? !wasmStats.bails : !wasmStats.calls || wasmStats.bails) { bad++; console.log(`WRONG: '${name}' is called ${wasmStats.calls} times in WebAssembly, and goes back to JavaScript ${wasmStats.bails} times: it may test nothing`); }
  }
  while (ran < N + 1 && bad < 6) {
    const src = ran ? program() : CASED, js = await run(src, { wasm: false });
    if (js === null && !ran) { console.log(`WRONG: the cases don't compile: ${S.compile(src).errors.slice(0, 3).map((e) => `${e.line}: ${e.message}`).join(' | ')}`); process.exit(1); }
    if (js === null) { const e = S.compile(src).errors[0].message; why[e] = (why[e] || 0) + 1; if (++invalid > 40 * N) { console.log(why); process.exit(1); } continue; }
    const c = S.compile(src, { wasm: 'always' }).wasm; if (c.error) { bad++; console.log(c.error); }
    if (!ran) cases.forEach(([name], i) => { if (!c.memory.includes('case' + i) !== ELSEWHERE.includes(name)) { bad++; console.log(`WRONG: '${name}' ${ELSEWHERE.includes(name) ? 'has its text in memory now' : "doesn't have its text in WebAssembly's memory, so it tests nothing there"}: ${JSON.stringify(c.skipped.find((s) => s.name === 'case' + i))}`); } });
    ran++; const got = { WebAssembly: await run(src, { wasm: 'always' }), ...(ran % 3 ? {} : { mixed: await run(src, {}), 'JavaScript strings': await run(src, { wasm: 'always', wasmText: false }) }) };
    if (c.fns.includes('go')) inWasm++; else { const r = (c.skipped.find((s) => s.name === 'go') || {}).reason; not[r] = (not[r] || 0) + 1; }
    if (process.env.NATIVE !== '0' && ran % 4 === 1 && !js.includes('STOP')) {
      const exe = path.join(dir, 'p'), rep = S.nativeReport(S.compile(src, {}).ast), mem = process.env.VALGRIND === '1';
      if (!rep.ok) got.native = 'NOT NATIVE ' + rep.reason;
      else {
        buildNative(S, rep, exe, mem ? { portable: true, check: true } : {});
        const x = mem ? spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8' }) : spawnSync(exe, { encoding: 'utf8' }); got.native = (x.stdout.trim() + (x.status ? `\n(${x.signal || x.status}) ${x.stderr}` : '')).trim();
      }
    }
    if (got.native === Buffer.from(js).toString()) delete got.native;   // (half a character is written as U+FFFD)
    for (const k in got) if (got[k] !== js) { if (bad++ < 2) { const x = js.split('\n'), y = got[k].split('\n'), i = Math.max(0, x.findIndex((l, j) => l !== y[j])); if (process.env.SAVE) fs.writeFileSync(process.env.SAVE, src); console.log(`WRONG ${k} (program ${ran})\n${src}\nline ${i + 1}: JavaScript ${x[i]}\n${k} ${y.slice(i, i + 6).join('\n')}`); } }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`text: ${cases.length} cases and ${ran - 1} programs, ${bad} wrong; ${inWasm} ran in WebAssembly (${invalid} generated programs weren't valid)`); if (process.env.SHOW) console.log(why, not);
  process.exit(bad ? 1 : 0);
})();
