// What a failure has to put back, natively: the notes for undoing in C_RUNTIME of src/llvm.js, and how they're looked through when a `try` goes on
// for long. One program does whatever a long list of random numbers tells it, to variables, lists, maps, bytes, texts and structs in each other, in
// contexts inside contexts of which many fail. After each it says what there is now, and that has to be what JavaScript says. The program runs as it is,
// and once more with the notes looked through all the time (see tests/stress.js), where whatever is let go of turns into garbage at once.
// Then one case for each rule that random numbers hardly ever need, and programs with a `try` that goes on and on: they get little memory and time.
//   node tests/notes_native.js [rounds] [seed]        VALGRIND=1 checks memory as well. SPROUT=folder tests the compiler in another folder.
//                                                     TIMES=1 says how long each of those that go on took. 0 rounds: only the cases and those.
'use strict';
// Looks through them after nearly every one, and remembers lists whole after a few. (Less and less often in a `try` that goes on for long.)
const often = [['static int64_t ugone, unext = SPROUT_MANY;', 'static uint32_t often_ = 1, looked; static uint32_t often(void){ return (often_ = often_ * 1103515245u + 12345u) >> 16; }\nstatic int64_t ugone, unext = 1;'],
  ['if (TXD == 1) { sprout_fresh = 0;', 'if (TXD == 1) { looked = 0; sprout_fresh = 0;'], ['#define SPROUT_MANY 16384 ', '#define SPROUT_MANY (often() % 3 + looked / 64) '], ['if (all && 2 * own < was) {', 'looked++; if (0) {'], ['if (!all && 2 * n < ulen) return;', 'if (!all && !(often() & 3)) return;'],
  ['(n < 4 || 32 * n < size)', '(often() & 1)'],
  // (Compiled code that notes a number has been told that nobody takes or lets go of anything meanwhile. So that's checked.)
  ['void sprout_retain(void *p, char c){ if (!p) return;', 'static _Bool only_numbers; static void counts(void){ if (only_numbers) { fprintf(stderr, "something was taken or let go of while a number was noted\\n"); abort(); } }\nvoid sprout_retain(void *p, char c){ if (!p) return; counts();'],
  ['void sprout_release(void *p, char c){\n  if (!p) return;\n', 'void sprout_release(void *p, char c){\n  if (!p) return;\n  counts();\n'],
  ['utx.all = all; utx.n = 0;', 'utx.all = all; only_numbers = !all; utx.n = 0;'], ['ubusy = 0; ugone += was', 'only_numbers = 0; ubusy = 0; ugone += was'], ['if (ulen >= SPROUT_NOTES) sprout_tx_tidy(0);', 'sprout_tx_tidy(0);'], ['  ulim = ucap;\n', '  ulim = ulen + 1 + often() % 4 + looked++ / 64; if (ulim > ucap) ulim = ucap;\n']];
if (require.main !== module) { module.exports = { often }; return; }
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js')), { gone } = require('./gone.js');
const N = +(process.argv[2] || 20), first = +(process.argv[3] || 1), mem = process.env.VALGRIND === '1';

const PROGRAM = `# what there is: a bit of everything, and lists that several things have
struct Small { a: int, b: float, c: int }
struct Deep { k: int, words: [str], m: map[int] }
struct Shop { name: str, at: Small, xs: [int], deep: Deep, sold: int, open: bool }
enum Shape { Dot, Sized(w: int), Named(of: str), With(s: Shop) }
let ops = split(trim(text(read_file("ops") or new_bytes(0))), " ")
let size = to_int(ops[0]) or 5       # how much there is of everything at first,
let reach = to_int(ops[1]) or 5      # and how many things happen in one context at most
fn mks(r: int) -> str { if r % 3 == 0 { "s" + str(r) } else { "a text that's a bit longer, " + str(r) } }
fn small(r: int) -> Small { Small { a: r, b: float(r) * 0.5, c: r % 7 } }
fn deep(r: int) -> Deep { let m: map[int] = dict(); m["d" + str(r % 5)] = r; Deep { k: r, words: [mks(r), "e"], m: m } }
fn shop(r: int) -> Shop { Shop { name: mks(r), at: small(r), xs: [r, r + 1], deep: deep(r + 1), sold: 0, open: r % 2 == 0 } }
fn shape(r: int) -> Shape { if r % 4 == 0 { return Shape.Dot }; if r % 4 == 1 { return Shape.Sized(r) }; if r % 4 == 2 { return Shape.Named(mks(r)) }; Shape.With(shop(r)) }
fn key(r: int) -> str { if r % 5 == 0 { "a key that is longer than sixteen " + str(r % 40) } else { "k" + str(r % 60) } }

var count = 0
var share = 0.5
var flag = false
var label = "start"
var spot = small(1)
var one = shop(1)
var form = shape(2)
var ints: [int] = []
var halves: [float] = []
var bits: [bool] = []
var words: [str] = []
var smalls: [Small] = []
var shops: [Shop] = []
var shapes: [Shape] = []
var rows: [[int]] = []
var raw = new_bytes(40 + size)
let counts: map[int] = dict()
let names: map[str] = dict()
let lists: map[[int]] = dict()
let stores: map[Shop] = dict()
for i in 0..size { push(ints, i * 7919 % 1000); push(halves, float(i) / 4.0); push(bits, i % 3 == 0); push(words, mks(i * 31 % 100)); push(smalls, small(i)); push(shapes, shape(i)); if i < 60 { push(shops, shop(i)); push(rows, [i, i + 1, i + 2]) } }

fn said() -> str {
  str(count) + " " + str(share) + " " + str(flag) + " " + label + str([spot]) + str([one]) + str([form]) + str(ints) + str(halves) + str(bits) + str(words) + str(smalls) + str(shops) + str(shapes) + str(rows) + str([raw]) + str(counts) + str(names) + str(lists) + str(stores)
}
fn sum() -> int { let b = bytes_of(said()); var h = len(b); for i in 0..len(b) { h = (h * 31 + (b[i] or 0)) % 1000000007 }; h }

fn change(s: inout Shop, r: int) <fails> {
  s.sold += r; s.at.a = r; s.name = s.name + "!"; push(s.xs, r); if r % 11 == 0 { fail "no" }
  s.deep.k = r; s.deep.m["d" + str(r % 9)] = r; if r % 13 == 0 { s = shop(r) }; s.at = small(r + 1); s.deep.words[0] = mks(r); if r % 7 == 0 { s.deep = deep(r) }; s.open = !s.open
}
fn shift(s: inout Small, r: int) <fails> { s.a = r; s.b += 0.25; if r % 9 == 0 { fail "no" }; s.c -= 1 }

# one thing happens
fn step(op: int, r: int) <fails> {
  if op == 0 { count += r } else if op == 1 { flag = !flag; share = float(r) } else if op == 2 { label = label + "x"; if len(label) > 90 { label = mks(r) } } else if op == 3 { label = words[r % len(words)]; label += "y" }
  else if op == 4 { spot = small(r) } else if op == 5 { spot.a += r; spot.b = 1.5 } else if op == 6 { change(&one, r) } else if op == 7 { one = shops[r % len(shops)] } else if op == 8 { form = shape(r) } else if op == 9 { form = shapes[r % len(shapes)] }
  else if op == 10 { ints[r % len(ints)] = r } else if op == 11 { push(ints, r) } else if op == 12 { if len(ints) > 1 { let x = pop(ints); count = x } } else if op == 13 { sort(ints) } else if op == 14 { ints = [r, 2, 3, r] } else if op == 15 { ints = rows[r % len(rows)] }
  else if op == 16 { halves[r % len(halves)] += 0.5; push(halves, share) } else if op == 17 { if len(halves) > 1 { share = pop(halves) } } else if op == 18 { bits[r % len(bits)] = r % 2 == 0; push(bits, flag) } else if op == 19 { if len(bits) > 1 { flag = pop(bits) } }
  else if op == 20 { words[r % len(words)] = mks(r) } else if op == 21 { let i = r % len(words); words[i] = words[i] + "z" } else if op == 22 { push(words, label) } else if op == 23 { if len(words) > 1 { label = pop(words) } } else if op == 24 { sort(words) } else if op == 25 { push(words, mks(r)); push(words, "q") }
  else if op == 26 { smalls[r % len(smalls)] = small(r) } else if op == 27 { let i = r % len(smalls); smalls[i].b += 1.0; smalls[i].c = r } else if op == 28 { push(smalls, spot); push(smalls, small(r)) } else if op == 29 { if len(smalls) > 1 { spot = pop(smalls) } } else if op == 30 { shift(&smalls[r % len(smalls)], r) } else if op == 31 { for &x in smalls { x.a += 1; if x.a == r { fail "no" } } }
  else if op == 32 { shops[r % len(shops)] = shop(r) } else if op == 33 { let i = r % len(shops); shops[i].sold += 1; shops[i].name = mks(r) } else if op == 34 { let i = r % len(shops); shops[i].at.b = share; shops[i].deep.k -= r } else if op == 35 { shops[r % len(shops)].deep = deep(r) } else if op == 36 { push(shops[r % len(shops)].xs, r); push(shops[r % len(shops)].deep.words, label) }
  else if op == 37 { push(shops, one) } else if op == 38 { if len(shops) > 1 { one = pop(shops) } } else if op == 39 { change(&shops[r % len(shops)], r) } else if op == 40 { let i = r % len(shops); shops[i].deep.m[key(r)] = r; remove(shops[i].deep.m, "d1") } else if op == 41 { shops[r % len(shops)].name += "?" } else if op == 42 { for &x in shops { x.sold += 1; x.at = small(r); if x.sold > 40 { x.name = "sold out" } } }
  else if op == 43 { shapes[r % len(shapes)] = shape(r) } else if op == 44 { push(shapes, form) } else if op == 45 { if len(shapes) > 1 { form = pop(shapes) } } else if op == 46 { rows[r % len(rows)][0] = r } else if op == 47 { rows[r % len(rows)] = [r] } else if op == 48 { if len(ints) < 500 { push(rows, ints) } } else if op == 49 { if len(rows) > 1 { ints = pop(rows) } } else if op == 50 { push(rows[r % len(rows)], r) }
  else if op == 51 { counts[key(r)] = r } else if op == 52 { counts[key(r)] = (counts[key(r)] or 0) + 1 } else if op == 53 { remove(counts, key(r)) } else if op == 54 { if has(counts, key(r)) { counts[key(r)] += 5 } } else if op == 55 { names[key(r)] = mks(r) } else if op == 56 { names[key(r)] = (names[key(r)] or "") + "n" } else if op == 57 { remove(names, key(r)) } else if op == 58 { if has(names, key(r)) { names[key(r)] += "+" } }
  else if op == 59 { lists[key(r)] = [r, r] } else if op == 60 { if has(lists, key(r)) { push(lists[key(r)], r) } } else if op == 61 { if has(lists, key(r)) { lists[key(r)][0] = r } } else if op == 62 { remove(lists, key(r)) } else if op == 63 { lists[key(r)] = ints } else if op == 64 { stores[key(r)] = shop(r) } else if op == 65 { if has(stores, key(r)) { stores[key(r)].sold += r } } else if op == 66 { if has(stores, key(r)) { change(&stores[key(r)], r) } } else if op == 67 { remove(stores, key(r)) } else if op == 68 { if has(stores, key(r)) { one = stores[key(r)] } }
  else if op == 69 { raw[r % len(raw)] = r % 256 } else if op == 70 { let part = slice(raw, r % 20, 40); part[3] = 7; part[r % 20] = 9 } else if op == 71 { raw = new_bytes(40 + r % 10) } else if op == 72 { for i in 0..len(raw) { raw[i] = i } }
  else if op == 73 { for i in 0..len(ints) { ints[i] += 1; if ints[i] == r { fail "no" } } } else if op == 74 { let l = ints; ints = [1, r, 2]; l[0] = r; push(l, 5) } else if op == 75 { let l = words; words = [mks(r), "b"]; l[0] = "old"; push(l, label) }
  else if op == 76 { for k in counts { if (counts[k] or 0) % 3 == r % 3 { counts[k] = r } } } else if op == 77 { for k in names { if len(k) < 5 && r % 4 == 0 { remove(names, k) } } } else if op == 78 { let l = concat(ints, [r]); l[0] = 3; ints = l } else if op == 79 { fail "no" }
}
# ops from here to there: pairs of what and with what. 100 and up open a context that has the next few to itself; what's behind them says whether it fails
fn go(from: int, to: int) -> int <fails> {
  var i = from
  while i + 1 < to {
    let op = to_int(ops[i]); let r = to_int(ops[i + 1]); i += 2
    if op < 100 { step(op, r) } else {
      let end = min(to, i + 2 * r)
      if op == 100 { let x = go(i, end) or -1; count += x % 5 } else if op == 101 { try { go(i, end); if r % 2 == 0 { fail "no" } } else { count -= 1 } } else if op == 102 { if go(i, end) > 0 { count += 3 } else { flag = !flag } } else if op == 103 { if let x = go(i, end) { label = str(x) } }
      else { var j = i; while j + 1 < end { try { step(to_int(ops[j]), to_int(ops[j + 1])); if j % 6 == 0 { fail "no" } } else { }; j += 2 } }      # each of them in a context of its own
      print(sum()); i = end
    }
  }
  if (to_int(ops[to - 1]) or 0) % 3 == 0 { fail "no" }
  i
}
var at = 2
while at < len(ops) {
  let end = min(len(ops), at + 2 * (2 + (at % reach or 0))); let x = go(at, end) or -1; at = end
  print(x, sum())
}
print(said())`;

// Ways for a `try` to go on for long: how many thousand rounds, and what happens in each. inside: in a few more contexts, that have nothing else in them.
// apart: each round is a `try` of its own
const WAYS = [
  [2000, 'few[i % 100] = i'], [1500, 'two(i) or 0'], [2000, 'many[i * 7919 % 100000] = i'], [2000, 'many[i * 7919 % 200] = i'], [2000, 'if i % 2 == 0 { push(few, i) } else { pop(few) }'],
  [2000, 'if i % 2 == 0 { push(texts, "one more, and it goes again " + str(i)) } else { pop(texts) }'], [4, 'sorted(i) or 0'], [3000, 'count += i % 3; one.n = i'], [1000, 'name = "name " + str(i); one.name = name'],
  [1000, 'texts[i % 50] = "another text there: " + str(i)'], [1000, 'counts["k" + str(i % 50)] = i'], [1000, 'names["k" + str(i % 50)] = "new text for number " + str(i)'],
  [1000, 'let k = "n" + str(i); counts[k] = i; if i > 9 { remove(counts, "n" + str(i - 10)) }'], [500, 'new(i) or 0'], [300, 'boxes[i % 60] = kept(i)'], [2, 'longest = array(20000, i)'], [2, 'large(i, 20000) or 0'],
  [2, 'lists["k" + str(i % 7)] = array(20000, i)'], [2000, 'raw[i % 200] = i'], [2000, 'part[i % 100] = i; raw[70] = i'], [3000, 'rows[1 + i / 8000][i % 100] = i'], [2000, 'name = name + "x"; if len(name) > 1000 { name = "start" }'],
  [20, 'for &x in pairs { x.a += 1; x.b = i }; for &x in boxes { x.n = i }'], [500, 'pairs[i % 60] = Pair { a: i, b: 1 }; push(pairs, pairs[0]); pop(pairs)'], [300, 'push(boxes, kept(i)); push(boxes, boxes[1]); pop(boxes); pop(boxes)'],
  [0.3, 'large(i, 600000) or 0'], [0.3, 'large(i, 600000) or 0', 'inside'], [2, 'longest = array(20000, i); busy(i, 6000) or 0'], [20, 'resort(i) or 0'], [3000, 'if i == 0 { longest = array(20000, 1) }; set(i) or 0'],
  [1000, 'if len(name) > 20000 { name = "a new one" }; longer(i) or 0'], [20, 'push(lots, long(i)); pop(lots)'], [20, 'push(lots, long(i)); lots[len(lots) - 1] = "short"'], [20, 'lots[len(lots) - 1] = long(i); pop(lots)'],
  [20, 'lots[7] = long(i); lots[7] = "short"'], [20, 'stock["n" + str(i)] = long(i); remove(stock, "n" + str(i))'], [20, 'stock["k" + str(i)] = long(i); remove(stock, "k" + str(i))'], [2, 'let l = array(20000, i); count += l[i]', 'apart'], [0.001, 'down(20000) or 0'],
  [400, 'deep(i, 3) or 0'], [300, 'let l = [i, 2, 3]; push(l, 4); l[1] = 5; sort(l); let k = kept(i); let m: map[int] = dict(); m[k.name] = l[0]; count += len(m)'],
];
const LONG = `struct Pair { a: int, b: int }
struct Kept { n: int, name: str, xs: [int], at: Pair }
let told = split(trim(text(read_file("ops") or new_bytes(0))), " "); let which = to_int(told[0]) or 0; let rounds = to_int(told[1]) or 0
fn kept(i: int) -> Kept { Kept { n: i, name: "kept, number " + str(i), xs: [i, i], at: Pair { a: i, b: 0 } } }
var count = 0
var name = "start"
let few = array(100, 1)
let many = array(100000, 1)
let texts: [str] = []
for i in 0..50 { push(texts, "a word that is long " + str(i * 7919 % 1000)) }
let pairs = array(60, Pair { a: 1, b: 2 })
let boxes = array(60, kept(1))
var one = kept(3)
let raw = new_bytes(200)
let part = slice(raw, 50, 150) or raw
let rows = [[1]]
for i in 0..400 { push(rows, array(100, i)) }
let counts: map[int] = dict()
let names: map[str] = dict()
let lists: map[[int]] = dict()
let lots: [str] = []
let stock: map[str] = dict()
let crowd: [Kept] = []
for i in 0..50 { counts["k" + str(i)] = i; names["k" + str(i)] = "number " + str(i) }
var longest = array(20000, 5)
fn two(i: int) -> int <fails> { few[i % 100] = i; if i % 3 == 0 { fail "no" }; count += 1; boxes[i % 60].n = i; i }
fn new(i: int) -> int <fails> { one = kept(i); if i % 3 == 0 { fail "no" }; boxes[i % 60] = one; names["k" + str(i % 50)] = one.name; i }
fn sorted(i: int) -> int <fails> { few[i % 100] = i; sort(few); sort(texts); if i % 3 == 0 { fail "no" }; i }
fn large(i: int, n: int) -> int <fails> { one.xs = array(n, i); if i % 3 == 0 { fail "no" }; i }
fn busy(i: int, n: int) -> int <fails> { for k in 0..n { few[(k + i) % 100] = k; texts[k % 50] = "busy" }; if i % 2 == 0 { fail "no" }; i }
fn resort(i: int) -> int <fails> { few[i % 100] = i; sort(longest); if i % 9 == 0 { fail "no" }; i }
fn set(i: int) -> int <fails> { longest[i * 7 % 20000] = i; if i % 9 == 0 { fail "no" }; i }
fn longer(i: int) -> int <fails> { name += "and a bit more than there was so far, a hundred letters at a time, so that it gets long soon enough. "; if i % 9 == 0 { fail "no" }; i }
fn long(i: int) -> str { repeat("0123456789", 1000) + str(i) }
fn down(n: int) -> int <fails> { crowd[n].n = n; crowd[n].at.a = n; if n > 0 { down(n - 1) or 0 }; if n < 0 { fail "no" }; n }
fn inside(i: int, d: int) -> int <fails> { if d > 0 { return inside(i, d - 1) or 0 }; large(i, 600000) or 0 }
fn deep(i: int, n: int) -> int <fails> { few[(i + n) % 100] = i; if n > 0 { deep(i, n - 1) or 0 }; if i % 5 == 0 { fail "no" }; i }
${WAYS.map(([, body, how], i) => `fn way${i}(n: int) -> int <fails> { for i in 0..n { ${how === 'inside' ? body.replace(/large\(i, \d+\)/, 'inside(i, 3)') : body} }; if n > 0 { fail "undone" }; 0 }`).join('\n')}
fn said() -> str { str(count) + name + str([one]) + str(few) + str(many) + str(texts) + str(pairs) + str(boxes) + str([raw]) + str(rows) + str(counts) + str(names) + str(lists) + str(longest) + str(lots) + str(stock) + str(crowd) }
if which >= ${WAYS.findIndex((w) => /lots/.test(w[1]))} && which <= ${WAYS.findIndex((w) => /"k" [+] str\(i\)\] = long/.test(w[1]))} { for i in 0..50000 { push(lots, "one of many"); if i < 20000 { stock["k" + str(i)] = "one of many" } } }
if which == ${WAYS.findIndex((w) => /down/.test(w[1]))} { for i in 0..20001 { push(crowd, kept(i)) } }
let was = said(); var x = 0
${WAYS.map(([, , how], i) => `if which == ${i} { ${how === 'apart' ? `x = -1; for i in 0..rounds { let y = way${i}(1) or -1; if y != -1 { x = 0 } }` : `x = way${i}(rounds) or -1`} }`).join('\n')}
print(if said() == was { "put back" } else { "not put back" }, x)`;

// One case for each rule that random numbers hardly ever need. look(): here the notes are looked through, whatever happened before.
const CASES = [
  // what's past the end of a list that's remembered whole
  'let x = pop(nums); sort(nums); push(nums, 99); look(); fail "no"', 'let x = pop(texts); sort(texts); push(texts, t(9)); look(); fail "no"',
  // which place each note is about, and which of two says how it was
  'texts[4] = t(9); let x = pop(texts); let y = pop(texts); look(); fail "no"', 'texts[4] = t(9); let x = pop(texts); look(); fail "no"', 'let x = pop(texts); push(texts, t(9)); texts[4] = t(8); let y = pop(texts); look(); fail "no"',
  'texts[4] = t(9); let x = pop(texts); push(texts, t(7)); texts[4] = t(8); look(); fail "no"', 'push(texts, t(7)); texts[5] = t(8); let x = pop(texts); push(texts, t(6)); look(); let y = pop(texts); fail "no"',
  'counts["a"] = 5; remove(counts, "a"); look(); fail "no"', 'counts["a"] = 5; remove(counts, "a"); counts["a"] = 6; look(); fail "no"', 'names["b"] = t(9); remove(names, "b"); look(); fail "no"',
  'names["b"] = t(9); remove(names, "b"); names["b"] = t(8); names["b"] = t(7); look(); remove(names, "b"); fail "no"', 'names["new"] = t(9); names["new"] = t(8); remove(names, "new"); look(); names["new"] = t(7); look(); fail "no"',
  // a key that's new needs no note about its value: but only right after that, in the same context, of the same map (a new one is its fourth, like "d" in the other)
  'names["new"] = t(7); names["a"] = t(8); fail "no"', 'counts["new"] = 7; counts["a"] = 8; fail "no"', 'names["new"] = t(7); others["d"] = t(8); fail "no"', 'counts["new"] = 7; points["d"] = 8; fail "no"',
  'names["new"] = t(7); again() or 0; print(names["new"] or "gone"); counts["new"] = 7; more() or 0; print(counts["new"] or 0); if total < 0 { fail "no" }; 0', 'remove(names, "new"); remove(counts, "new"); 0',
  // made in here, changed in a context inside, and let go of: notes about it may be left, and nothing else
  ...['bytes', 'ints', 'strs', 'numbers', 'strings', 'box', 'field', 'inner'].flatMap((k) => [`total += 1; total += made_${k}(); look(); fail "no"`, `total += 1; for i in 0..3 { total += made_${k}() }; look(); let l = [t(1), t(2), t(3)]; look(); print(l); 0`]),
  'total += 1; let l = [1, 2, 3]; let b = new_bytes(30); put_ints(l) or 0; put_bytes(b) or 0; try { total += len(l) + (b[3] or 0); look(); total += 1; if total > 0 { fail "no" } } else { }; fail "no"',
  // while a number is noted, nobody takes or lets go of anything
  'texts[1] = t(9); texts[1] = t(8); texts[2] = t(7); names["a"] = t(6); names["a"] = t(5); label = t(4); label = t(3); for i in 0..60 { nums[i % 5] = i; total += i }; look(); fail "no"',
  // only numbers, and still there's a copy to let go of when it's over
  'for i in 0..5000 { nums[i % 5] = i }; 0', 'for i in 0..5000 { raw[i % 20] = i % 200 }; 0', 'sort(nums); 0',
  // a map that has had nothing in it so far
  'for i in 0..40 { empty["k" + str(i)] = t(i) }; look(); fail "no"', 'empty["b"] = t(2); 0', 'empty["b"] = t(3); remove(empty, "b"); 0', 'look(); fail "no"',
];
const SMALL = `struct Pair { a: int, b: int }
struct Kept { n: int, name: str, xs: [int], at: Pair }
struct Twice { k: int, of: Kept }
fn t(i: int) -> str { "a text that is long enough, " + str(i) }
fn kept(i: int) -> Kept { Kept { n: i, name: t(i), xs: [i, i], at: Pair { a: i, b: 0 } } }
var total = 0
var other = "now"
var label = t(0)
let nums = [5, 4, 3, 2, 1]
let texts = [t(5), t(4), t(3), t(2), t(1)]
let raw = new_bytes(20)
let counts: map[int] = dict()
let points: map[int] = dict()
let names: map[str] = dict()
let others: map[str] = dict()
let empty: map[str] = dict()
for k in ["a", "b", "c", "d", "e"] { points[k] = len(points); others[k] = t(len(others)); if len(counts) < 3 { counts[k] = len(counts); names[k] = t(len(names)) } }
fn look() { for i in 0..17000 { other = "now " + str(i) } }
fn again() -> int <fails> { names["new"] = t(8); if total < 99 { fail "no" }; 0 }
fn more() -> int <fails> { counts["new"] = 8; if total < 99 { fail "no" }; 0 }
fn put_bytes(b: bytes) -> int <fails> { b[3] = 7; for i in 5..9 { b[i] = i }; total += 1; 0 }
fn put_ints(l: [int]) -> int <fails> { l[1] = 7; push(l, 8); push(l, 9); let x = pop(l); total += 1; 0 }
fn put_strs(l: [str]) -> int <fails> { l[1] = t(7); push(l, t(8)); push(l, t(9)); let x = pop(l); total += 1; 0 }
fn put_numbers(m: map[int]) -> int <fails> { m["a"] = 7; m["b"] = 8; m["c"] = 9; remove(m, "b"); total += 1; 0 }
fn put_strings(m: map[str]) -> int <fails> { m["a"] = t(7); m["b"] = t(8); m["c"] = t(9); remove(m, "b"); total += 1; 0 }
fn put_box(k: inout Kept) -> int <fails> { k = kept(4); total += 1; 0 }
fn put_field(k: inout Kept) -> int <fails> { k.n = 5; k.name = t(6); k.at.a = 7; k.xs = [8]; total += 1; 0 }
fn put_inner(k: inout Twice) -> int <fails> { k.of = kept(4); k.of.n = 5; k.of.at = Pair { a: 9, b: 9 }; total += 1; 0 }
fn made_bytes() -> int <fails> { let b = new_bytes(50); put_bytes(b) or 0; b[3] }
fn made_ints() -> int <fails> { let l = [1, 2, 3]; put_ints(l) or 0; l[1] }
fn made_strs() -> int <fails> { let l = [t(1), t(2), t(3)]; put_strs(l) or 0; len(l[1]) }
fn made_numbers() -> int <fails> { let m: map[int] = dict(); m["a"] = 1; put_numbers(m) or 0; m["a"] }
fn made_strings() -> int <fails> { let m: map[str] = dict(); m["a"] = t(1); put_strings(m) or 0; len(m["a"]) }
fn made_box() -> int <fails> { var k = kept(1); put_box(&k) or 0; k.n + len(k.xs) }
fn made_field() -> int <fails> { var k = kept(1); put_field(&k) or 0; k.n + len(k.xs) }
fn made_inner() -> int <fails> { var k = Twice { k: 1, of: kept(1) }; put_inner(&k) or 0; k.of.n + len(k.of.xs) }
fn said() -> str { str(total) + label + str(nums) + str(texts) + str([raw]) + str(counts) + str(points) + str(names) + str(others) + str(empty) }
fn over() { try { for i in 0..300 { other = "over " + str(i) } if total < 0 { fail "no" } } else { } }      # so that nothing of what was noted before is still there by accident
${CASES.map((body, i) => `fn case${i}() -> int <fails> { ${body.replace(/fail "no"$/, 'if total > -1 { fail "no" }; 0')} }`).join('\n')}
${CASES.map((_, i) => `print(${i}, case${i}() or -1, said()); over()`).join('\n')}`;

const rnd = (() => { let x = 1; const f = (n) => { x = (x * 48271) % 2147483647; return x % n; }; f.from = (s) => { x = (s * 7919 + 1) % 2147483647; for (let i = 0; i < 5; i++) f(2); }; return f; })();
// A round has its favourites: a few kinds of things that happen again and again to the same lists
function list(seed) {
  rnd.from(seed); const size = [3, 12, 60, 400, 3000][rnd(5)], n = size > 1000 ? 700 : 1500, some = Array.from({ length: 3 + rnd(12) }, () => rnd(79)), calm = rnd(3) > 0, out = [size, [5, 40, 400, 3000][rnd(4)]];
  for (let i = 0; i < n; i++) {
    const k = rnd(100);
    if (k < 9) out.push(100 + rnd(5), rnd(4) ? 1 + rnd(12) : 20 + rnd(120)); else out.push(k < 60 ? some[rnd(some.length)] : k === 99 && !calm ? 79 : rnd(79), rnd(3) ? rnd(9) : rnd(1000));
  }
  return out.join(' ');
}
let bad = 0; const wrong = (what, why) => { bad++; console.log(`WRONG ${what}: ${why}`); }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const eager = { ...S, C_RUNTIME: often.reduce((s, [from, to]) => { if (s.split(from).length !== 2) throw new Error(`not found once in C_RUNTIME: ${from}`); return s.replace(from, () => to); }, S.C_RUNTIME) };
function compile(src, what) {
  const c = S.compile(src, { wasm: false }); if (c.errors.length) throw new Error(`${what}: ${c.errors[0].message} (line ${c.errors[0].line})`);
  const r = S.nativeReport(S.compile(src, {}).ast); if (!r.ok) throw new Error(`${what} isn't native: ${r.reason} (line ${r.line})`); return { js: c.js, r };
}
const said = (x) => (x.stdout + x.stderr + (x.signal ? ` ${x.signal}` : '')).trim(), quick = { encoding: 'utf8', timeout: 40000, maxBuffer: 1e9, cwd: dir };
(async () => {
  const { js, r } = compile(PROGRAM, 'the program'), exe = (n) => path.join(dir, n); buildNative(S, r, exe('plain')); buildNative(eager, r, exe('eager'), { portable: true, check: true }); if (mem) buildNative(S, r, exe('check'), { portable: true, check: true });
  const run = new Function('$out', '$host', '$fs', js); let contexts = 0, failed = 0;
  for (let i = 0; i < N; i++) {
    const ops = list(first + i), out = []; fs.writeFileSync(exe('ops'), ops); await run((s) => out.push(s), {}, { read: () => new Uint8Array(Buffer.from(ops)) }); const want = out.join('\n').trim();
    contexts += out.length - 1; failed += out.filter((l) => l.startsWith('-1 ')).length;
    for (const [what, x] of [['as it is', () => cp.spawnSync(exe('plain'), quick)], ['with garbage, looked through all the time', () => cp.spawnSync(exe('eager'), { ...quick, env: gone() })], ...(mem ? [['valgrind', () => cp.spawnSync('valgrind', ['-q', '--leak-check=full', exe('check')], quick)], ['valgrind, looked through all the time', () => cp.spawnSync('valgrind', ['-q', '--leak-check=full', exe('eager')], quick)]] : [])]) {
      const got = said(x()); if (got === want) continue;
      const g = got.split('\n'), w = want.split('\n'), k = w.findIndex((l, j) => l !== g[j]); fs.writeFileSync(path.join(os.tmpdir(), `notes_bad${bad}.ops`), ops);
      wrong(`round ${first + i} ${what}`, k < 0 ? g.slice(w.length, w.length + 6).join(' / ').slice(0, 500) : `line ${k + 1} of ${w.length}: ${(w[k] || '').slice(0, 100)} | ${(g[k] || 'nothing').slice(0, 300)}`);
    }
  }
  if (bad) fs.writeFileSync(path.join(os.tmpdir(), 'notes_bad.spr'), PROGRAM);
  { // the cases
    const { js, r } = compile(SMALL, 'the cases'), out = []; buildNative(S, r, exe('small')); buildNative(eager, r, exe('small_eager'), { portable: true, check: true }); if (mem) buildNative(S, r, exe('small_check'), { portable: true, check: true });
    await new Function('$out', '$host', '$fs', js)((s) => out.push(s), {}, {}); const want = out.join('\n').trim();
    for (const [what, x] of [['as it is', () => cp.spawnSync(exe('small'), quick)], ['with garbage, looked through all the time', () => cp.spawnSync(exe('small_eager'), { ...quick, env: gone() })], ...(mem ? [['valgrind', () => cp.spawnSync('valgrind', ['-q', '--leak-check=full', exe('small_check')], quick)], ['valgrind, looked through all the time', () => cp.spawnSync('valgrind', ['-q', '--leak-check=full', exe('small_eager')], quick)]] : [])]) {
      const got = said(x()); if (got === want) continue;
      const g = got.split('\n'), w = want.split('\n'), k = g.findIndex((l, j) => l !== w[j]), n = +(g.slice(0, k + 1).reverse().find((l) => /^\d+ -?\d+ /.test(l)) || '-1').split(' ')[0] + (w[k] === undefined || !/^\d+ -?\d+ /.test(g[k]) ? 1 : 0);
      wrong(`case ${n} ${what}`, `${CASES[n] || '(only valgrind knows which)'}\n    should: ${(w[k] || 'nothing').slice(0, 300)}\n    says:   ${g.slice(k, k + 6).join(' / ').slice(0, 700)}`);
    }
  }
  // With 48 MB, most of these would come to nothing if every write stayed noted, or everything let go of had to wait
  buildNative(S, compile(LONG, 'the long one').r, exe('long')); let slowest = [0, 0];
  for (let i = 0; i < WAYS.length; i++) {
    fs.writeFileSync(exe('ops'), `${i} ${WAYS[i][0] * 1000}`); const at = Date.now(), got = said(cp.spawnSync('sh', ['-c', `ulimit -v 48000; exec ${exe('long')}`], quick)), took = Date.now() - at; if (took > slowest[0]) slowest = [took, i]; if (took > 4000) wrong(`${WAYS[i][0] * 1000} times ${WAYS[i][1]}`, `takes ${took} ms`);
    if (process.env.TIMES) console.log(took, 'ms', WAYS[i][1]); if (got !== 'put back -1') wrong(`${WAYS[i][0] * 1000} times ${WAYS[i][1]}`, got.slice(0, 200) || 'nothing');
  }
  console.log(`native notes: ${N} rounds, ${contexts} contexts, ${CASES.length} cases, and ${WAYS.length} that go on for long, the slowest ${slowest[0]} ms (${WAYS[slowest[1]][1]}); ${bad} wrong`); process.exit(bad ? 1 : 0);
})();
