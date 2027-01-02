// What the compiler knows about places in lists and bytes (src/places.js: "this one is always there") and about failures (src/undo.js: "nobody
// looks at this list any more"). Random programs full of indexes that are nearly always right, lists under two names, lists that grow and
// shrink, numbers in bytes, and `try`s that fail halfway. Every claim is checked as the program runs as JavaScript; WebAssembly and native must then print the same.
//   node tests/places_fuzz.js [programs] [seed]                 NATIVE=0 leaves native out, VALGRIND=1 also checks memory
//   node tests/places_fuzz.js fails_fuzz 40 7                   checks the claims about another tester's programs (tests/fails_fuzz.js 40 7)
//   node tests/places_fuzz.js benchmarks/kinds/life.spr         or about one file
'use strict';
const S = require('../src/load.js'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');

// ---- the claims, checked where they're made ----
const HELP = `const $wrong = (what) => { throw new Error('places.js was wrong: ' + what); };
const $must = (f, at) => (...a) => { try { return f(...a); } catch (e) { if (e === $FAIL) $wrong(at + ' failed'); throw e; } };
const $big = (a) => BigInt(a), $most = (a, b) => (a > b ? a : b), $least = (a, b) => (a < b ? a : b);
const $near = (f, at, w, o, n) => (...a) => { if (o && !(a[1] >= 0 && $big(a[1]) + $big(a[4]) <= $big(a[0].length))) return f(...a); const x = w(), i = $big(a[o + 1]), last = i + $big(n < 0 ? a[4] : n) - 1n; if (x && !(i >= x[0] && last <= x[1])) $wrong(at + ' is ' + i + ' to ' + last + ', not between ' + x[0] + ' and ' + x[1]); if (x && x.length > 2 && $big(a[o].length) !== x[2]) $wrong(at + ': the list has another length than before the try'); return f(...a); };
const $there = (f, at, o, n) => (...a) => { if (o && !(a[1] >= 0 && $big(a[1]) + $big(a[4]) <= $big(a[0].length))) return f(...a); const i = $big(a[o + 1]), w = $big(n < 0 ? a[4] : n); if (!(w >= 0n && i >= 0n && i + w <= $big(a[o].length))) $wrong(at + ': place ' + (o / 2 + 1) + ' is not there'); return f(...a); };
const $begin = (l) => { const all = l.every((x) => x && x[0] >= 0n && x[1] < x[2]); globalThis.$tries[all ? 0 : 1]++; return l; };\n`;
const seen = { whole: 0, sure: 0, placed: 0, near: 0, other: 0, own: 0, lost: 0, tries: 0 }; globalThis.$tries = [0, 0];
let dice = 7; const chance = (n) => { dice = (dice * 48271) % 2147483647; return dice % n; };
const toJS = S.toJS; S.toJS = (ast, steps) => (!ast.structs && !ast.body ? toJS(ast, steps) : S.withNumbers(ast, () => S.withMiddles(ast, () => checked(ast, steps))));       // (in the backends, a loop that asks about its edges is in parts: middle.js)
const checked = (ast, steps) => {
  const about = new Map(), meanwhile = new Map(), fns = [];
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind) f(n); for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck'].includes(k)) walk(n[k], f); };
  for (const x of ast.body) { if (x.kind === 'Fn') fns.push(x); if (x.kind === 'Import' && x.module) for (const y of x.module.body) if (y.kind === 'Fn' && y.rec && y.rec.reachable) fns.push(y); }
  // (`xs[i] += v` looks xs[i] up twice, before v is worked out and after it. What's said about such a place is about one of the two, so it can't be about a length or a variable that v changes: whoever
  // uses this in the compiler only asks about what stays the same anyway)
  const changes = (v) => { const given = S.givenByCalls(v), lists = S.resizes(v); if (given) walk(v, (n) => { let x = n.kind === 'Assign' ? n.target : null; while (x && x.kind === 'Field') x = x.obj; if (x && x.kind === 'Ident') given.add(x.rec); }); return (r, len) => (len && lists) || !given || given.has(r); };
  S.withOwn(ast, () => { for (const fn of [...fns, S.mainOf(ast)]) {          // (natively, the code outside functions is one too)
    // (natively it also counts what numbers the whole program ever puts in lists and fields and hands to functions: only if nobody calls one from outside)
    const whole = !ast.exportFns && chance(3) > 0, p = S.places(ast, fn, whole); if (whole) seen.whole++; walk(fn.body, (n) => { if (['Index', 'Bin', 'Call', 'Try'].includes(n.kind)) about.set(n, p); if (n.kind === 'Assign' && n.op !== '=' && n.target.kind === 'Index') meanwhile.set(n.target, changes(n.value)); });
    seen.own += new Set(S.ownLists(fn).values()).size; for (const l of S.lostLists(fn).values()) seen.lost += l.size;
  } });
  // What has to hold before a `try` for the places in it to be there (planTry in fastloops.js): worked out when it begins, looked at in each of those places
  const planned = new Map(), both = (ok, x) => (ok.length ? `!(${ok.join(' && ')}) ? null : ${x}` : x);
  const emitter = (ok) => ({ start: (r) => `$big(${r.js})`, len: (r) => `$big(${r.js}.length)`, op: (o, a, b) => (o === 'max' ? `$most($big(${a}), $big(${b}))` : o === 'min' ? `$least($big(${a}), $big(${b}))` : o === '>>' || o === '&' ? `(BigInt.asIntN(32, $big(${a})) ${o} $big(${b}))` : `($big(${a}) ${o} $big(${b}))`), atLeast0: (v) => ok.push(`$big(${v}) >= 0n`) });
  const before = (e, p) => {
    const plan = S.planTry(e, { risks: (owner, node, sure) => ({ mem: !sure, maps: false }), sure: () => false, within: p.within, placed: p.placed, fixed: (r) => !!r.js && !r.byRef && !r.inout }); if (!plan) return '';
    const name = `$try${++seen.tries}`; plan.known.forEach(({ n, p }, k) => { if (!planned.has(n)) planned.set(n, []); planned.get(n).push([`${name}[${k}]`, S.looksUp(n).findIndex((q) => q.idx === p.idx)]); });
    return `const ${name} = $begin([${plan.known.map(({ rec, lo, hi }) => { const ok = [], W = emitter(ok), a = lo(W), b = hi(W); return both(ok, `[$big(${a}), $big(${b}), ${W.len(rec)}]`); }).join(', ')}]);`;
  };
  S.mustHold = (e, f) => {
    const p = about.get(e), at = JSON.stringify(`line ${e.line}, column ${e.col || '?'}`); if (!p) return f;
    if (e.kind === 'Try') return before(e, p);
    const places = S.looksUp(e), near = (f, x, i) => `$near(${f}, ${at}, () => ${x}, ${2 * i}, ${typeof places[i].wide === 'number' ? places[i].wide : -1})`;       // (copy_bytes looks up two places. What's said about the second counts if the first is there)
    for (const [x, i] of planned.get(e) || []) f = near(f, x, i);
    if (p.sure.has(e)) { seen.sure++; return `$must(${f}, ${at})`; }
    places.forEach((q, i) => {
      if (p.placed(q)) { seen.placed++; f = `$there(${f}, ${at}, ${2 * i}, ${typeof q.wide === 'number' ? q.wide : -1})`; }      // (one of two: the other one may well not be)
      for (let k = 0; k < 4; k++) {          // from any of the variables: what's known holds whichever are used
        const kept = new Map(), off = meanwhile.get(e), w = p.within(q, (r, len) => { if (off && off(r, len)) return false; if (!kept.has(r)) kept.set(r, chance(4) < k); return kept.get(r); }); if (!w) continue;
        // (at most as much as this very list is long, or more: that's no use as a test, and a loop with such a test before it would never take its quick copy)
        const says = w.hi({ start: () => 'v', len: (r) => (r === q.obj.rec ? 'own' : 'len'), op: (o, a, b) => `(${a} ${o} ${b})`, atLeast0() {} }); if (/^(own|\(own \+ \d+\))$/.test(says)) throw new Error(`a test that can never hold: line ${e.line} is at most ${says}`);
        const ok = [], W = emitter(ok), lo = w.lo(W), hi = w.hi(W); seen.near++; f = near(f, both(ok, `[$big(${lo}), $big(${hi})]`), i); return;
      }
      seen.other++;
    });
    return f;
  };
  try { return HELP + toJS(ast, steps); } finally { S.mustHold = null; }
};
const say = () => console.log(`claims: ${seen.sure} places that are always there, and ${seen.placed} times one of two is, ${seen.near} between two bounds, ${seen.other} neither (${seen.whole} functions as part of a whole program); ${seen.own} lists of a function's own, ${seen.lost} times one that a failure leaves alone; ${seen.tries} \`try\`s that a test can vouch for: it held ${globalThis.$tries[0]} times, and ${globalThis.$tries[1]} times it didn't`);

const arg = process.argv[2] || '';
if (/[a-z]/.test(arg)) {
  if (arg.endsWith('.spr')) {
    (async () => {
      let bad = 0; for (const f of process.argv.slice(2)) {
        const out = []; let r = null;
        try { r = await S.run(fs.readFileSync(f, 'utf8'), { wasm: false, official: true, out: (x) => out.push(x), readFile: (p) => { try { return fs.readFileSync(path.join(path.dirname(f), p)); } catch { return null; } } }); if (r.errors.length) console.log(`${f} isn't a program: ${r.errors[0].message}`); }
        catch (e) { const m = String((e && e.message) || e); if (/places\.js was wrong/.test(m)) bad++; console.log(`${f}${/places\.js was wrong/.test(m) ? '' : ` stopped after ${out.length} lines`}: ${m.slice(0, 160)}`); }
      }
      say(); process.exit(bad ? 1 : 0);
    })();
  } else { process.on('exit', say); process.argv = [process.argv[0], path.join(__dirname, arg + '.js'), ...process.argv.slice(3)]; require(process.argv[1]); }
} else main();

// One small function for each rule of undo.js and places.js that random programs seldom depend on
function fixed() { return `
struct V { x: int, y: int }
struct Box { xs: [int] }
var cur = 0
var count = 1
fn no(z: int) -> int <fails> { if z == 0 { fail }; z }
fn half(v: inout V) <fails> { v.x = 5; fail }
fn same(xs: [int]) -> [int] { xs }
fn keepit(xs: [int], all: [[int]]) { push(all, xs) }
fn shorter(bs: [V], ys: [int]) -> int <fails> { ys[0] = 8; let b = pop(bs); b.x }
fn far() { cur = 9 }
fn wide(v: inout V) { v.x = 9 }
fn two(a: int, b: int) -> int { a * 100 + b }
fn more(v: inout V, n: int) -> int { v.x += n; v.x }

fn secondRound(xs: [int], ys: [int]) { try { for i in 0..4 { let a = xs[i]; ys[i] = a + 10 } } else { } }
fn division(ys: [int], z: int) -> int { var q = 0; try { ys[0] = 5; q = 10 / z } else { }; q }
fn builtin(ys: [int], zs: [int]) -> int { var q = 0; try { ys[0] = 5; q = pop(zs) } else { }; q }
fn callFails(ys: [int], z: int) -> int { var q = 0; try { ys[0] = 5; q = no(z) } else { }; q }
fn lookedUp(bs: [V], ys: [int]) { try { bs[1].x = shorter(bs, ys) } else { } }
fn handedOver(bs: [V], ys: [int]) -> int { if len(bs) > 1 { try { more(&bs[1], shorter(bs, ys)) } else { -1 } } else { -2 } }
fn valueFirst(bs: [V], k: int) -> int { try { bs[k + 1].x = bs[k].x; 1 } else { -3 } }
fn placeLast(bs: [V], k: int) -> int { try { more(&bs[k + 1], bs[k].x) } else { -3 } }
fn otherSide(xs: [int], ys: [int]) -> int { var q = 0; try { ys[0] = 5; q = xs[9] or xs[8] } else { }; q }
fn noKey(ys: [int], m: map[int]) { try { ys[0] = 5; m["zz"] += 1 } else { } }
fn given() -> int { var v = V { x: 1, y: 2 }; try { half(&v) } else { }; v.x }

fn inList() -> int { let a = [1, 2]; let all = [a]; try { a[0] = 9; fail } else { }; all[0][0] or -1 }
fn inStruct() -> int { let a = [1, 2]; let b = Box { xs: a }; try { a[0] = 9; fail } else { }; b.xs[0] or -1 }
fn twoNames() -> int { let a = [1, 2]; let b = a; try { a[0] = 9; fail } else { }; b[0] or -1 }
fn outOfList(all: [[int]]) -> int { try { let a = all[0]; try { a[0] = 9; fail } else { }; all[0][0] } else { -1 } }
fn outOfStruct(b: Box) -> int { let a = b.xs; try { a[0] = 9; fail } else { }; b.xs[0] or -1 }
fn pushed(all: [[int]]) -> int { let a = [1, 2]; push(all, a); try { a[0] = 9; fail } else { }; all[len(all) - 1][0] or -1 }
fn popped(all: [[int]]) -> int { try { let c = all[0]; push(all, c); let a = pop(all); try { a[0] = 9; fail } else { }; all[0][0] } else { -1 } }
fn kept(all: [[int]]) -> int { let a = [1, 2]; keepit(a, all); try { a[0] = 9; fail } else { }; all[len(all) - 1][0] or -1 }
fn givenBack(b: [int]) -> int { let a = same(b); try { a[0] = 9; fail } else { }; b[0] or -1 }
fn inField(b: inout Box) -> int { let a = [1, 2]; b.xs = a; try { a[0] = 9; fail } else { }; b.xs[0] or -1 }
fn oneByOne(all: [[int]]) -> int { for a in all { try { a[0] = 9; fail } else { } }; all[0][0] or -1 }
fn wentThrough() -> int { let a = [1, 2]; let b = same(a); try { a[0] = 9; fail } else { }; b[0] or -1 }

fn itsElse() -> int { let a = [1, 2]; var r = 0; try { a[0] = 9; fail } else { r = a[0] or -1 }; r }
fn caught() -> int { let a = [1, 2]; try { try { a[0] = 9; fail } else { fail } } else { }; a[0] or -1 }
fn nextRound() -> int { let a = [1, 2]; var r = 0; for i in 0..3 { r = r * 10 + (a[0] or 0); try { a[0] = 9; fail } else { } }; r }
fn afterwards() -> int { let a = [1, 2]; try { a[0] = 9; fail } else { }; a[0] or -1 }
fn inLoop(xs: [int], ys: [int], n: int) { for i in 0..n { try { ys[i] = 9; if xs[i] == 2 { fail } } else { } } }

fn field() -> int { var v = V { x: 1, y: 2 }; try { v.x = 9; fail } else { }; v.x }
fn text(z: int) -> str { var s = "a"; try { s = s + "b" + str(10 / z) } else { }; s }
fn global() -> int { count = 1; try { count = 5; fail } else { }; count }

fn changedGlobal(xs: [int]) -> int { cur = 0; if cur < len(xs) { far(); xs[cur] or -1 } else { -2 } }
fn changedStruct(xs: [int]) -> int { var v = V { x: 0, y: 0 }; if v.x < len(xs) { wide(&v); xs[v.x] or -1 } else { -2 } }
fn laterPop(xs: [int]) -> int { let i = len(xs) - 1; if i >= 0 { two((pop(xs) or 0), xs[i] or 7) } else { -2 } }
fn drop(xs: [int], n: int) -> int { for i in 0..n { let x = pop(xs) or 0; count += x }; n }
fn otherList(xs: [int]) -> int { var a = xs; let b = a; if len(b) > 1 { let n = drop(a, if count > 0 { a = [5, 5, 5]; 2 } else { 0 }); n * 100 + (b[1] or 7) } else { -2 } }
fn goesOn(xs: [int]) -> int { var i = 0; var r = 0; if len(xs) > 0 { for k in 0..4 { r = r * 10 + (xs[i] or 7); if k == 1 { i = 99; continue }; i = 0 } }; r }
fn stops(xs: [int]) -> int { var i = 0; if len(xs) > 0 { for k in 0..4 { if k == 2 { i = 99; break } }; xs[i] or 7 } else { -2 } }
fn growsInside(xs: [int], c: int) -> int { let n = len(xs); let v = V { x: if c > 3 { push(xs, 1); 3 } else { push(xs, 2); 4 }, y: 1 }; (xs[n + 1] or 7) * 10 + v.x }
fn shrinksInside(xs: [int], ys: [int]) -> int { try { let v = V { x: xs[1], y: pop(xs) }; v.x + ys[2] } else { -3 } }
fn failedCond(xs: [int], ys: [int], i: int, j: int) -> int { if i >= 0 { if ys[j] > 0 || i >= len(xs) { -5 } else { xs[i] or 7 } } else { -2 } }

var everybodys = V { x: 9, y: 0 }
fn cut(xs: [int]) -> int { let a = pop(xs) or 0; let b = pop(xs) or 0; a + b }
fn placeThenPop(xs: [int]) -> int { if len(xs) < 3 { return -2 }; try { xs[len(xs) - 1] = (pop(xs) or 0) + (pop(xs) or 0); 1 } else { -3 } }
fn addThenPop(xs: [int]) -> int { if len(xs) < 3 { return -2 }; try { xs[len(xs) - 1] += (pop(xs) or 0) + (pop(xs) or 0); 1 } else { -3 } }
fn placeThenPush(xs: [int], ys: [int]) -> int { if len(xs) < 5 || len(ys) < 1 { return -2 }; if len(ys) > 2 { return -2 }; try { xs[len(ys) - 4] = { push(ys, 1); push(ys, 1); push(ys, 1); 5 }; 1 } else { -3 } }
fn placeThenCall(xs: [int], ys: [int]) -> int { if len(xs) < 2 { return -2 }; try { xs[len(ys)] = { let n = cut(ys); if len(ys) > 1 { return -4 }; n }; 1 } else { -3 } }
fn fieldThenPop(ps: [V]) -> int { if len(ps) < 3 { return -2 }; try { ps[len(ps) - 1].x = { let a = pop(ps); let b = pop(ps); a.x + b.x }; 1 } else { -3 } }
fn handedThenPop(ps: [V]) -> int { if len(ps) < 3 { return -2 }; try { more(&ps[len(ps) - 1], { let a = pop(ps); let b = pop(ps); a.x + b.x }) } else { -3 } }
fn placeThenReference(xs: [int], v: inout V) -> int { try { xs[everybodys.x] = { v.x = 0; if everybodys.x < 0 || everybodys.x >= len(xs) { return -4 }; 5 }; 1 } else { -3 } }
fn boundThenPush(xs: [int], ys: [int]) -> int { if len(xs) < 1 || len(ys) < 1 { return -2 }; var r = 0; for i in len(ys) - 4..{ push(ys, 1); push(ys, 1); push(ys, 1); len(xs) } { r = r * 10 + (xs[i] or 7) }; r }

let ys = [0, 0, 0, 0]
secondRound([1, 2, 3], ys); print(ys)
# what's known about a variable of an 'if' or a 'match' that's over: nobody may use it, because natively it may never have got a value
enum Way { Nothing, Some(v: int) }
fn goneIf(xs: [int], ys: [int], w: int) -> int <fails> {
  var t = 0
  if let i = ys[7] { t = xs[i % 4] } else { t = 1 }
  if w >= 0 { for j in 0..3 { t += ys[w] + xs[w + j] * 2 }; for j in 0..2 { t += xs[w] - ys[j * 2 + w] }; t += try { ys[w] + xs[w + 1] + xs[w] } else { 5 } }
  t
}
fn goneMatch(q: Way, xs: [int], ys: [int], w: int) -> int <fails> {
  var t = 0
  match q { Some(i) => { t = xs[i % 4] }, Nothing => { t = 1 } }
  if w >= 0 { for j in 0..3 { t += ys[w] + xs[w + j] * 2 }; for j in 0..2 { t += xs[w] - ys[j * 2 + w] }; t += try { ys[w] + xs[w + 1] + xs[w] } else { 5 } }
  t
}
print(division(ys, 0), ys, builtin(ys, []), ys, callFails(ys, 0), ys)
for w in -1..5 { print(goneIf([1, 2, 3, 4, 5], [5, 6, 7, 8, 9], w) or -1, goneIf([1, 2, 3, 4, 5], [5, 6, 7, 8, 9, 1, 2, 3, 4], w) or -1, goneMatch(Way.Some(6), [1, 2, 3, 4, 5], [5, 6, 7, 8, 9], w) or -1, goneMatch(Way.Nothing, [1, 2, 3, 4, 5], [5, 6, 7, 8, 9], w) or -1) }
let bs = [V { x: 1, y: 1 }, V { x: 2, y: 2 }]
lookedUp(bs, ys); print(bs, ys)
print(handedOver(bs, ys), bs, ys)
print(valueFirst(bs, 1), placeLast(bs, 1), valueFirst(bs, 0), placeLast(bs, 0), bs)
print(otherSide([1], ys), ys)
let m: map[int] = dict()
noKey(ys, m); print(ys, m)
print(given())
let all = [[1, 2], [3]]
var box = Box { xs: [1, 5] }
print(inList(), inStruct(), twoNames(), outOfList(all), outOfStruct(box), pushed(all), popped(all), kept(all), all)
print(givenBack([1, 3]), inField(&box), box, oneByOne(all), all, wentThrough())
print(itsElse(), caught(), nextRound(), afterwards())
let zs = [1, 2, 3, 2]
inLoop([1, 2, 1, 1], zs, 4); print(zs)
print(field(), text(0), text(5), global())
print(changedGlobal([1, 2]), changedStruct([1, 2]), laterPop([4, 5]), otherList([4, 5]), goesOn([1, 2]), stops([1, 2]), growsInside([1, 2], 2), growsInside([1, 2], 5), shrinksInside([1, 2], []), failedCond([1, 2], [0], 5, 9))
let l1 = [1, 2, 3]
# numbers in bytes that are always there, or nearly
fn four(b: bytes, k: int) -> int { if len(b) >= 4 { try { write_i32(b, 0, k); b[3] = 1 } else { } }; if len(b) >= 3 { try { write_i32(b, 0, k); 1 } else { 0 } } else { 2 } }
fn some(b: bytes, c: bytes, k: int) -> int { if k <= 4 && len(b) >= 4 && len(c) >= 5 { try { copy_bytes(b, 0, c, 1, k); 1 } else { 0 } } else { 2 } }
fn others(b: bytes, c: bytes) -> int { var d = b; if len(d) >= 4 { try { write_i32(d, 0, { d = c; 5 }); write_i32(d, 0, 6); 1 } else { 0 } } else { 2 } }
fn later(b: bytes, k: int) -> int { var i = k; if i >= 0 && i + 4 <= len(b) { try { write_i32(b, i, { i += 1; i }); read_i32(b, i) } else { -1 } } else { -2 } }
let b3 = new_bytes(3)
let b5 = bytes_from([1, 2, 3, 4, 5])
print(four(b3, 5), b3, four(b5, 7), b5, some(b5, b5, 4), b5, some(b5, b5, -1), some(b5, b5, 0), b5, others(b5, b3), b5, b3, others(b3, b5), later(b5, 1), later(b5, 0), b5)
let l2 = [1, 2]
let l5 = [1, 2, 3, 4, 5]
let vs = [V { x: 1, y: 1 }, V { x: 2, y: 2 }, V { x: 3, y: 3 }]
print(placeThenPop(l1), l1, addThenPop(l1), l1, placeThenPush(l5, l2), l5, l2, placeThenCall(l2, l1), l2, l1)
print(fieldThenPop(vs), vs, handedThenPop(vs), vs, boundThenPush([5, 6], [1]), placeThenReference(l5, &everybodys), everybodys, l5)
`; }

// The same for the test in front of a `try` (planTry in fastloops.js): one for each of its rules
function tested() { return `
var cur = 0
fn far() { cur = 9 }
fn twoPlaces(xs: [int], i: int, j: int) -> int { try { xs[i] = 5; xs[j] = 6; 1 } else { 0 } }
fn tooMuch(xs: [int], n: int, j: int) -> int { try { xs[0] = 5; for k in 0..n { xs[k + j] = 6 }; 1 } else { 0 } }
fn tooFar(xs: [int], n: int, w: int) -> int { try { xs[0] = 5; for k in 0..n { xs[k * w] = 6 }; 1 } else { 0 } }
fn popsOne(xs: [int]) -> int { try { xs[0] = 5; let a = pop(xs); xs[1] = a; 1 } else { 0 } }
fn otherList(xs: [int], ys: [int]) -> int { var a = xs; try { a[0] = 5; a = ys; a[2] = 6; 1 } else { 0 } }
fn movesOn(xs: [int], k: int) -> int { var i = k; try { xs[0] = 5; i += 1; xs[i] = 6; i } else { -1 } }
fn callMoves(xs: [int]) -> int { cur = 0; try { xs[0] = 5; far(); xs[cur] = 6; 1 } else { 0 } }
fn again(xs: [int], n: int) -> int { var i = 0; var r = 0; for k in 0..n { try { xs[i] = 7; i += 1; xs[i] = 8; if k % 2 == 0 { continue }; r += 1 } else { r += 100; i = 0 } }; r * 10 + i }
fn inOther(xs: [int], ys: [int], k: int) -> int { var i = k; try { ys[0] = 5; i += 1; try { xs[0] = 1; i += 1; xs[i] = 2 } else { ys[0] = 6 }; ys[1] = 7; i } else { -1 } }
fn madeInside(xs: [int], ys: [int], n: int, all: bool) -> int { var r = 0; for i in 0..n { try { ys[0] = 5; try { let k = ys[1]; xs[0] = 1; xs[k] = 2 } else { ys[0] = 4 }; ys[1] = 9; if all { ys[i + 1] = 6 }; r += 1 } else { r += 100 } }; r }
fn byText(xs: [int], ys: [int], s: str) -> int { var k = 0; try { ys[0] = 5; while k < len(s) { xs[k] = 7; k += 1 }; k } else { -1 } }
fn below(xs: [int], i: int) -> int { try { xs[0] = 5; xs[i - 1] = 6; 1 } else { 0 } }
fn gives(xs: [int], i: int, j: int) -> int { let r = try { xs[i] = 1; xs[j] = 2; xs[i] * 10 + xs[j] } else { -1 }; r }
fn leaves(xs: [int], i: int, j: int) -> int { try { xs[i] = 1; xs[j] = 2; return 5 } else { }; 6 }
fn stopsEarly(xs: [int], n: int) -> int { var r = 0; for k in 0..n { try { xs[k] = 1; if k == 2 { break }; xs[k + 1] = 2 } else { r += 1 } }; r }
fn flags(n: int, i: int, j: int) -> int { let on = array(n, false); try { on[i] = true; on[j] = true } else { }; var c = 0; for x in on { if x { c += 1 } }; c }
fn copied(b: bytes, c: bytes, at: [int], i: int) -> int { try { b[0] = 9; copy_bytes(b, 4, c, at[i], 4); 1 } else { 0 } }
fn copiedTo(b: bytes, c: bytes, at: [int], i: int) -> int { try { b[0] = 9; copy_bytes(b, at[i], c, 4, 4); 1 } else { 0 } }
fn copiedTwice(d: bytes, r: bytes, s: bytes, at: [int], i: int, j: int) -> int { try { let to = at[i]; copy_bytes(d, to, r, 4 * j, 4); copy_bytes(d, to + 1, s, 2 * j, 2); 1 } else { 0 } }
fn copiedTwiceFrom(d: bytes, r: bytes, at: [int], i: int, j: int) -> int { try { let to = at[i]; copy_bytes(d, 1, r, to, 4); copy_bytes(d, j, r, to + 2, 2); 1 } else { 0 } }
fn copiedInto(d: bytes, r: bytes, s: bytes, at: [int], i: int) -> int { var b = d; try { let to = at[i]; copy_bytes(b, to, r, 0, 4); b = s; copy_bytes(b, to, r, 0, 2); 1 } else { 0 } }
fn copiedPast(d: bytes, r: bytes, at: [int], i: int, j: int) -> int { try { let to = at[i]; copy_bytes(d, to, r, 0, 4); copy_bytes(d, to + 3, r, j, 2); 1 } else { 0 } }
fn copiedSome(d: bytes, r: bytes, at: [int], i: int, k: int) -> int { try { let to = at[i]; copy_bytes(d, to, r, 0, 4); copy_bytes(d, to, r, 0, k); 1 } else { 0 } }
fn numbers(b: bytes, i: int, x: float) -> int { try { write_f32(b, i, x); write_f32(b, i + 4, x); 1 } else { 0 } }
fn many(b: bytes, c: bytes, k: int) -> int { try { b[0] = 7; copy_bytes(b, 1, c, 2, k); 1 } else { 0 } }
fn never(xs: [int], i: int) -> int { try { xs[i] = 5; if i == 1 { fail }; xs[i + 1] = 6; 1 } else { 0 } }
fn through(xs: [int], ys: [int], zs: [int], i: int) -> int { try { let k = ys[xs[i]]; zs[i] = k; zs[i + 1] = 3; 1 } else { 0 } }
fn throughOr(xs: [int], ys: [int], zs: [int], i: int) -> int { try { zs[i] = ys[xs[i]] or 7; zs[i + 1] = 3; 1 } else { 0 } }
fn throughBytes(b: bytes, ys: [int], zs: [int], i: int) -> int { try { zs[i] = (ys[b[i]] or 7) * 100 + (ys[read_i32(b, i)] or 8); zs[i + 1] = 3; 1 } else { 0 } }
fn fresh() -> [int] { [1, 2, 3] }
# places worked out from another number: by shifts, masks and dividing by a fixed one
fn byParts(xs: [int], f: [int], i: int, v: int) -> int { try { xs[i & 7] = v; f[i >> 3] += 1; f[i / 8] += 10; f[i % 3] += 100; 1 } else { 0 } }
fn shifted(xs: [int], i: int) -> int { try { xs[0] = 5; xs[i >> 3] = 6; 1 } else { 0 } }
fn masked(xs: [int], i: int) -> int { try { xs[0] = 5; xs[i & 5] = 6; 1 } else { 0 } }
fn divided(xs: [int], i: int) -> int { try { xs[0] = 5; xs[i / 4] = 6; 1 } else { 0 } }
fn leftOver(xs: [int], i: int) -> int { try { xs[0] = 5; xs[i % 4] = 6; 1 } else { 0 } }
fn partOfPart(xs: [int], i: int) -> int { try { xs[0] = 5; xs[(i >> 2) & 3] = 6; xs[(i / 3) % 4] = 7; xs[(i & 12) >> 2] = 8; 1 } else { 0 } }
fn partOfSum(xs: [int], i: int, j: int) -> int { try { xs[0] = 5; xs[(i + j) >> 1] = 6; xs[(i - j) / 2] = 7; 1 } else { 0 } }
fn partInLoop(xs: [int], f: [int], from: int, n: int) -> int { var r = 0; for i in from..n { try { xs[i] = 1; f[i >> 2] += 1; f[i & 3] += 10; f[i / 5] += 100; f[i % 5] += 1000 } else { r += 1 } }; r }
fn partMovesOn(xs: [int], i: int) -> int { var k = i; try { xs[k >> 2] = 6; k += 5; xs[k >> 2] = 7; 1 } else { 0 } }
fn knownPart(xs: [int], i: int) -> int { if len(xs) < 4 { return -2 }; let a = if i >= 0 && i < 16 { (xs[i >> 2] or 91) * 100 + (xs[i / 4] or 92) } else { (xs[i >> 2] or 93) * 100 + (xs[i / 4] or 94) }; a * 10000 + (xs[i & 3] or 95) * 100 + (xs[i % 4] or 96) }
fn partAfter(xs: [int], i: int) -> int { var k = i; if len(xs) < 4 || i < 0 || i > 15 { return -2 }; let a = xs[k >> 2] or 91; k += 4; a * 100 + (xs[k >> 2] or 92) }
let ways = [0, 1, 2, 3, 5, 7, 8, 9, 15, 16, 17, 23, 24, 31, 32, 63, 64, -1, -3, -4, -8, -9, 2147483647, 2147483648, 2147483649, 4294967296, 4294967299, -2147483648, -2147483649, 1099511627781, 9223372036854775807, -9223372036854775807]
for i in ways { let l = array(8, 0); let m = array(4, 0); print(i, byParts(l, m, i, 9), l, m, byParts(l, fresh(), i, 9), byParts(array(5, 0), m, i, 9), m) }
for i in ways { let l = array(4, 0); print(shifted(l, i), l, masked(l, i), l, divided(l, i), l, leftOver(l, i), l, partOfPart(l, i), l) }
for i in ways { let l = array(4, 0); print(partOfSum(l, i, 3), l, partOfSum(l, i, -i), l, partMovesOn(l, i), l, knownPart(l, i), knownPart(fresh(), i), partAfter([1, 2, 3, 4], i), partAfter([1, 2, 3, 4, 5], i)) }
for i in [0, 3, 4, 5, 8, 12, 20, 21] { for n in [0, 1, 4, 5, 6] { let l = array(20, 0); let m = array(n, 0); print(partInLoop(l, m, 0, i), l, m, partInLoop(l, m, -2, i), m) } }
print(partInLoop(array(20, 0), array(9, 0), 2147483640, 2147483655), partInLoop(array(20, 0), array(9, 0), -9223372036854775807, -9223372036854775800))
let a = fresh()
print(twoPlaces(a, 1, 2), a, twoPlaces(a, 0, 3), a, twoPlaces(a, 0, -1), a)
print(tooMuch(a, 2, 1), a, tooFar(a, 2, 2), a, tooFar(a, 2, -2), a, tooFar(a, 1099511627776, 1073741824), a)
print(tooMuch(a, 4611686018427387904, 4611686018427387905), a)
print(popsOne([1, 2]), popsOne([1, 2, 3]))
let b = [1, 2]
print(otherList(a, b), a, b, otherList(b, a), a, b)
print(movesOn(b, 0), b, movesOn(b, 1), b, callMoves(b), b)
print(again(fresh(), 7), again([1], 3), again([1, 2, 3, 4, 5, 6, 7, 8, 9], 6))
let c = fresh()
let d = fresh()
print(inOther(c, d, 0), c, d, inOther(c, d, 1), c, d, inOther(b, c, 0), b, c)
let e = [0, 1]
print(madeInside(c, e, 2, false), c, e, madeInside(c, d, 3, true), c, d)
print(byText(b, d, "abc"), b, d, byText([1], d, "\\u{1}\\u{0}\\u{0}"), d)
print(below(b, 1), b, below(b, 0), b, below(b, 3), b)
print(gives(a, 0, 2), a, gives(a, 0, 3), a, leaves(a, 1, 2), a, leaves(a, 1, 3), a)
print(stopsEarly(fresh(), 5), stopsEarly([1, 2], 5), flags(5, 1, 2), flags(5, 1, 5), never(fresh(), 0), never(fresh(), 1), never(fresh(), 2))
let far = [2, 3, 99, 1, -1, 9223372036854775807, 0]
let g = [0, 0, 0, 0, 0, 0, 0]
print(through(far, a, g, 0), g, through(far, a, g, 1), g, through(far, a, g, 2), g, through(far, a, g, 3), g, through(far, a, g, 4), g, through(far, a, g, 5), g, through(far, a, g, 6), g)
for i in 0..7 { print(throughOr(far, a, g, i), g) }
for i in 0..7 { print(throughBytes(bytes_from([1, 0, 0, 0, 3, 200, 0, 0, 0, 1]), a, g, i), g) }
let p = new_bytes(8)
let q = bytes_from([1, 2, 3, 4, 5, 6, 7, 8])
print(copied(p, q, [0, 4, 5, -1], 1), p, copied(p, q, [0, 4, 5, -1], 2), p, copied(p, q, [0, 4, 5, -1], 3), p, copied(p, q, [2], 1), p)
print(copiedTo(p, q, [0, 4, 5, -1], 1), p, copiedTo(p, q, [0, 4, 5, -1], 2), p, copiedTo(p, q, [0, 4, 5, -1], 3), p)
let r = bytes_from([11, 12, 13, 14, 15, 16, 17, 18])
let to = [0, 4, 3, 5, -1]
for i in 0..5 { for j in 0..3 { print(i, j, copiedTwice(p, q, r, to, i, j), p, copiedTwice(p, q, bytes_from([91, 92, 93]), to, i, j), p, copiedTwiceFrom(p, q, to, i, 3 * j), p, copiedInto(p, q, r, to, i), p, r, copiedInto(p, q, bytes_from([1, 2, 3, 4, 5]), to, i), p) } }
for i in 0..5 { for j in -1..8 { print(i, j, copiedPast(p, q, to, i, j), p, copiedSome(p, r, to, i, j), p) } }
print(numbers(p, 0, 2.5), p, numbers(p, 1, 3.5), p, numbers(p, -1, 3.5), p, many(p, q, 6), p, many(p, q, 7), p, many(p, q, 0), p, many(p, q, -1), p)
`; }

// The same for calls that write to the lists they're handed (undo.js: `into`): a failure has to put them back only if somebody looks at them again
function handed() { return `
struct V { x: int, y: int }
struct Q { xs: [int] }
struct W { ps: [V] }
fn no(z: int) -> int <fails> { if z == 0 { fail }; z }
fn put(xs: [int], z: int) <fails> { xs[0] = 5; if z == 0 { fail } }
fn putIs(xs: [int], z: int) -> int <fails> { xs[0] = 5; no(z) }
fn both(xs: [int], ys: [int], z: int) <fails> { xs[0] = 5; ys[0] = 6; if z == 0 { fail } }
fn either(xs: [int], ys: [int], c: bool, z: int) <fails> { var l = xs; if c { l = ys }; l[0] = 7; if z == 0 { fail } }
fn orField(xs: [int], q: Q, c: bool, z: int) <fails> { var l = xs; if c { l = q.xs }; l[0] = 7; if z == 0 { fail } }
fn orInner(xs: [int], all: [[int]], c: bool, z: int) <fails> { var l = xs; if c { l = all[0] }; l[0] = 7; if z == 0 { fail } }
fn further(xs: [int], ys: [int], z: int) <fails> { put(ys, 1); put(xs, z) }
fn longer(xs: [int], z: int) <fails> { push(xs, 9); if z == 0 { fail } }
fn shorter(xs: [int], z: int) <fails> { let a = pop(xs); if a > z { fail } }
fn sorted(xs: [int], z: int) <fails> { sort(xs); if z == 0 { fail } }
fn rounds(xs: [int], ys: [int]) <fails> { for i in 0..3 { let a = ys[i]; xs[i] = a + 10 } }
fn every(ps: [V], z: int) <fails> { for &p in ps { p.x = 5 }; if z == 0 { fail } }
fn everyOf(w: W, z: int) <fails> { for &p in w.ps { p.x = 5 }; if z == 0 { fail } }
fn wide(v: inout V) { v.x = 9 }
fn inPlace(ps: [V], z: int) <fails> { ps[0].x = 5; wide(&ps[1]); if z == 0 { fail } }
fn inside(qs: [Q], z: int) <fails> { qs[0].xs[0] = 5; if z == 0 { fail } }
fn makes(z: int) -> [int] <fails> { let a = [1, 2]; a[0] = 5; if z == 0 { fail }; a }
fn stores(all: [[int]], z: int) <fails> { let a = [1]; push(all, a); a[0] = 5; if z == 0 { fail } }
fn deep(xs: [int], n: int) -> int <fails> { if n == 0 { fail }; xs[n] = n + 10; deep(xs, n - 1) }
fn quiet(xs: [int]) { try { xs[0] = 8 } else { } }
fn same(xs: [int]) -> [int] { xs }

fn readAfter(z: int) -> int { let a = [1, 2]; try { put(a, z) } else { }; a[0] or -1 }
fn notRead(z: int) -> int { let a = [1, 2]; try { put(a, z); a[0] } else { -1 } }
fn readInElse(z: int) -> int { let a = [1, 2]; var r = 0; try { put(a, z); r = 3 } else { r = a[0] or -1 }; r }
fn oneRead(z: int) -> int { let a = [1]; let b = [2]; try { both(a, b, z) } else { }; b[0] or -1 }
fn otherRead(z: int) -> int { let a = [1]; let b = [2]; try { both(a, b, z) } else { }; a[0] or -1 }
fn eitherOne(c: bool, z: int) -> int { let a = [1]; let b = [2]; try { either(a, b, c, z) } else { }; (a[0] or -1) * 10 + (b[0] or -1) }
fn lostOne(c: bool, z: int) -> int { let a = [1]; let b = [2]; try { either(a, b, c, z) } else { }; b[0] or -1 }
fn notHanded(z: int) -> int { let a = [1]; let q = Q { xs: [2] }; try { orField(a, q, true, z) } else { }; q.xs[0] or -1 }
fn notHanded2(all: [[int]], z: int) -> int { let a = [1]; try { orInner(a, all, true, z) } else { -1 }; try { all[0][0] } else { -2 } }
fn itsField(q: inout Q, z: int) -> int { try { put(q.xs, z) } else { }; q.xs[0] or -1 }
fn itsElement(all: [[int]], z: int) -> int { try { put(all[0], z) } else { }; try { all[0][0] } else { -2 } }
fn itsParameter(xs: [int], z: int) { try { put(xs, z) } else { } }
fn passedOn(z: int) -> int { let a = [1]; let b = [2]; try { further(a, b, z) } else { }; (a[0] or -1) * 10 + (b[0] or -1) }
fn changesLength(z: int) -> int { let a = [3, 1]; try { longer(a, z) } else { }; let n = len(a); try { shorter(a, z * 9) } else { }; n * 100 + len(a) * 10 + (a[len(a) - 1] or 7) }
fn inOrder(z: int) -> int { let a = [3, 1]; try { sorted(a, z) } else { }; a[0] or -1 }
fn secondRound(n: int) -> [int] { let a = [1, 2, 3]; let b = array(n, 4); try { rounds(a, b) } else { }; a }
fn structs(z: int) -> int { let ps = [V { x: 1, y: 2 }, V { x: 3, y: 4 }]; try { every(ps, z) } else { }; let a = ps[0].x or -1; try { inPlace(ps, z) } else { }; a * 100 + (ps[0].x or -1) * 10 + (ps[1].x or -1) }
fn structsHere(z: int) -> int { let ps = [V { x: 1, y: 2 }, V { x: 3, y: 4 }]; try { for &p in ps { p.x = 5 }; no(z) } else { 0 }; let a = ps[0].x or -1; try { ps[1].x = 6; wide(&ps[0]); no(z) } else { 0 }; a * 100 + (ps[0].x or -1) * 10 + (ps[1].x or -1) }
fn structsOf(w: inout W, z: int) -> int { try { everyOf(w, z) } else { }; try { for &p in w.ps { p.y = 7 }; no(z) } else { 0 }; (w.ps[0].x or -1) * 10 + (w.ps[0].y or -1) }
fn within(z: int) -> int { let b = [1]; let qs = [Q { xs: b }]; try { inside(qs, z) } else { }; b[0] or -1 }
fn within2(z: int) -> int { let b = [1]; let qs = [Q { xs: b }]; try { qs[0].xs[0] = 5; no(z) } else { 0 }; b[0] or -1 }
fn made(z: int) -> int { let a = makes(z) or [3]; a[0] or -1 }
fn stored(all: [[int]], z: int) -> int { try { stores(all, z) } else { }; len(all) }
fn itself(n: int) -> [int] { let a = array(n, 1); let r = deep(a, n - 1) or 0; a }
fn asCondition(z: int) -> int { let a = [1, 2]; if putIs(a, z) > 0 { (a[0] or 0) * 10 + (a[1] or 0) } else { a[0] or -1 } }
fn withOr(z: int) -> int { let a = [1, 2]; let r = putIs(a, z) or 7; r * 10 + (a[0] or 0) }
fn everyRound(z: int) -> int { let a = [1, 2]; var r = 0; for i in 0..3 { let b = [3, 4]; r = r * 10 + (a[0] or 0); try { both(a, b, if i == z { 0 } else { 1 }); r += b[0] } else { }; r += b[0] or 0 }; r }
fn twoNames(z: int) -> int { let a = [1, 2]; let b = a; try { put(b, z) } else { }; a[0] or -1 }
fn itsResult(z: int) -> int { let a = [1, 2]; let b = same(a); try { put(b, z) } else { }; a[0] or -1 }
fn caught(z: int) -> int { let a = [1, 2]; try { quiet(a); no(z) } else { 0 }; a[0] or -1 }
fn once(xs: [int], ys: [int], z: int) -> int { try { both(xs, ys, z); 1 } else { 0 } }

let all = [[1, 2], [3]]
var q = Q { xs: [4, 5] }
var w = W { ps: [V { x: 1, y: 2 }, V { x: 3, y: 4 }] }
let xs = [1, 2]
for z in 0..2 {
  print(z, readAfter(z), notRead(z), readInElse(z), oneRead(z), otherRead(z), eitherOne(true, z), eitherOne(false, z), lostOne(true, z), lostOne(false, z))
  print(notHanded(z), notHanded2(all, z), all, itsField(&q, z), q, itsElement(all, z), all)
  itsParameter(xs, z)
  print(xs, passedOn(z), changesLength(z), inOrder(z), secondRound(z + 2), structs(z), structsHere(z), structsOf(&w, z), w)
  print(within(z), within2(z), made(z), stored(all, z), all, itself(z + 3), asCondition(z), withOr(z), everyRound(z), twoNames(z), itsResult(z), caught(z))
  print(once(xs, xs, z), xs, once(xs, [7], z), xs)
}
`; }

// ---- random programs ----
function main() {
  const { buildNative } = require('../src/native.js'), N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
  let names = 0, ints, vars, lists, owned, structs, inLoop, before, canFail, wild; const name = (p) => p + names++;
  const within = (f) => { const was = [ints, vars, lists, owned, structs, inLoop]; ints = [...ints]; vars = [...vars]; lists = [...lists]; owned = [...owned]; structs = [...structs]; try { return f(); } finally { [ints, vars, lists, owned, structs, inLoop] = was; } };
  const v = () => pick(ints), xs = () => pick(lists), num = () => pick(['0', '1', '1', '2', '3']);
  // a number that's likely to be a place in list l
  const ix = (l, d = 1) => pick([v, v, v, () => `${v()} - 1`, () => `${v()} + 1`, () => `len(${l}) - ${pick(['1', '1', '2'])}`, () => `(${v()} + ${v()}) / 2`, () => `${v()} / 2`, () => pick([`${v()} >> 1`, `${v()} & 3`, `(${v()} >> 1) & 3`, `(${v()} + 1) >> 2`, `${v()} / 2 / 2`, `${v()} % 4`, `(${v()} & 7) / 2`]), num, () => `len(${l}) - 1 - ${v()}`,
    ...(d ? [() => `${v()} * ${pick(['w', 'g.w', 'n'])} + ${v()}`, () => `2 * ${v()} + 1`, () => `min(${ix(l, 0)}, len(${l}) - 1)`, () => `max(${ix(l, 0)}, 0)`, () => `(${ix(l, 0)}) % ${pick([`max(len(${l}), 1)`, '3', v()])}`, () => `(if ${v()} == 0 { ${ix(l, 0)} } else { ${ix(l, 0)} })`, () => `(${v()} + ${v()} - ${v()})`, () => `(${ix(l, 0)}) >> 1`, () => `${xs()}[${v()}]`, () => `(${xs()}[${ix(l, 0)}] or ${num()})`] : [])])();
  const cond = (d = 1) => { const l = xs(); return pick([() => `${v()} < len(${l})`, () => `${v()} < ${v()}`, () => `${v()} > 0`, () => `${v()} >= 0`, () => `${v()} + 1 < len(${l})`, () => `${v()} != ${v()}`, () => `${v()} <= ${v()}`, () => `len(${l}) > ${num()}`, () => `${v()} == ${num()}`, () => `len(${l}) == len(${xs()})`, () => `t % 3 == ${num()}`, () => `${v()} >= ${v()} - 1`,
    ...(d ? [() => `${cond(0)} && ${cond(0)}`, () => `${cond(0)} || ${cond(0)}`, () => `!(${cond(0)})`, () => { const a = v(), b = xs(); return `${a} >= 0 && ${a} < len(${b})${rnd(2) ? ` && ${b}[${a}] ${pick(['>', '<', '!='])} ${num()}` : ''}`; }, () => { const a = v(), b = xs(); return `${a} > 0 && ${b}[${a} - 1] > ${num()}`; }] : [])])(); };
  const val = () => { const l = xs(); return pick([() => `${l}[${ix(l)}]`, () => `${l}[${ix(l)}]`, () => `(${l}[${ix(l)}] or ${num()})`, v, () => `t % 10`, () => `len(${l})`, () => String(rnd(9)), () => (before.length ? `(${call()} or ${num()})` : '1')])(); };
  const call = () => { const f = pick(before); return `${f.name}(${xs()}, ${xs()}, ${raw()}, ${raw()}, ${v()}, ${pick([v(), 'w', '2'])}, &${pick(structs)})`; };
  const sum = (e) => `t = (t * 3 + ${e}) % 10007`;
  // code that uses a place once it's known to be one
  const uses = (l, i) => pick([() => sum(`${l}[${i}]`), () => `${l}[${i}] = ${val()} % 100`, () => `${l}[${i}] += ${num()}`, () => { const j = ix(l); return `${sum(`${l}[${i}]`)}; ${l}[${j}] = ${l}[${i}]`; }, () => { const a = name('a'); return `let ${a} = ${l}[${i}]; ${l}[${i}] = ${l}[${ix(l)}]; ${l}[${ix(l)}] = ${a}`; }])();
  // numbers in bytes: places that are likely to be there, with room for `wide` bytes
  const raw = () => pick(['bs', 'cs']), bx = (b, wide = 1) => pick([() => `${wide > 1 ? `${wide} * ` : ''}${v()}`, () => `${wide > 1 ? `${wide} * ` : ''}${v()}`, () => `4 * ${v()} + ${rnd(5)}`, () => `len(${b}) - ${wide}`, () => `len(${b}) - ${wide} - ${v()}`, () => `len(${b}) - ${wide - 1 || 2}`, () => `(${v()} + ${v()}) * 2`, num, () => `${v()} - ${num()}`, () => `${xs()}[${v()}]`])();
  const bytes = (b = raw(), at = bx) => { const c = raw(); return pick([() => `write_i32(${b}, ${at(b, 4)}, ${val()})`, () => `write_f32(${b}, ${at(b, 4)}, float(${v()}) / 4.0)`, () => `write_f64(${b}, ${at(b, 8)}, float(${val()}))`, () => `${b}[${at(b)}] = ${val()}`, () => `${b}[${at(b)}] += ${num()}`, () => sum(`${b}[${at(b)}]`), () => sum(`read_i32(${b}, ${at(b, 4)})`),
    () => sum(`(if read_f32(${b}, ${at(b, 4)}) > 1.0 { 1 } else { 2 })`), ...Array(2).fill(() => { const n = pick(['4', '4', '8', '16', '1', '0', v(), `${v()} - 1`, `len(${c}) / 2`]); return `copy_bytes(${b}, ${at(b, +n || 4)}, ${c}, ${at(c, +n || 4)}, ${n})`; })])(); };
  const newInt = (kind, e) => { const a = name(kind === 'let' ? 'i' : 'k'); const s = `${kind} ${a} = ${e}`; ints.push(a); if (kind === 'var') vars.push(a); return s; };
  const newList = () => {
    const a = name('l'), n = pick(['n', 'n', 'len(xs)', 'w * 3', 'n + 1', '4', v()]), kind = pick(['let', 'var', 'var']);
    const e = pick([() => `array(${rnd(6) ? `max(${n}, ${num()})` : n}, ${num()})`, () => `array(${n}, 1)`, () => `[${Array.from({ length: 1 + rnd(4) }, () => rnd(9)).join(', ')}]`, xs, ...(wild ? [() => `concat(${xs()}, ${xs()})`, () => { const l = xs(); return `slice(${l}, ${num()}, len(${l}))`; }] : []), () => (before.length ? `(make(${v()}) or [1, 2])` : '[5]')])();
    lists.push(a); if (kind === 'var') owned.push(a); return `${kind} ${a} = ${e}`;
  };
  const block = (d, n = 1 + rnd(3), more) => within(() => { const l = []; for (let k = 0; k < n; k++) l.push(act(d)); if (more) l.push(more()); return l.join('\n'); });
  // what a `try` does that a test in front of it can often vouch for: places worked out from numbers that are known when it begins
  const easy = () => { const l = xs(); return `${l}[${pick([v, v, v, () => `${v()} + 1`, () => `${v()} - 1`, num, () => `len(${l}) - 1`, () => `${v()} + ${v()}`, () => `${v()} * 2`, () => `${xs()}[${v()}]`, () => pick([`${v()} >> 1`, `${v()} & 3`, `(${v()} >> 1) & 3`, `${v()} / 2`, `${v()} % 3`, `(${v()} >> 2) + 1`])])()}]`; };
  const steps = (d, n = 2 + rnd(3)) => within(() => Array.from({ length: n }, () => pick([() => `${easy()} = ${pick([num(), v(), 't % 10'])}`, () => `${easy()} = ${easy()}`, () => `${easy()} += 1`, () => { const a = easy(), b = easy(), c = name('a'); return `let ${c} = ${a}; ${a} = ${b}; ${b} = ${c}`; }, () => sum(easy()),
    () => (vars.length ? `${pick(vars)} ${pick(['+=', '-=', '='])} ${pick(['1', '1', '2', v()])}` : 't += 1'), () => newInt('var', pick([v(), num()])), () => `if ${v()} ${pick(['<', '>', '==', '>='])} ${pick([v(), num(), `len(${xs()})`])} { ${steps(0, 1)} }`, () => `if ${v()} == ${num()} { ${leave()} }`, ...Array(2).fill(() => bytes(undefined, (b, wide = 1) => pick([() => `${wide} * ${v()}`, () => `${wide} * (${v()} + 1)`, num, () => `len(${b}) - ${wide}`, () => `${v()} + ${v()}`, v])())),
    ...(d ? [() => { const a = name('i'), b = raw(), w = pick([1, 4, 4, 8]); return within(() => { ints.push(a); inLoop = true; return `for ${a} in ${pick(['0', '0', '1'])}..${pick(['n', `len(${b}) / ${w}`, `len(${b}) / ${w}`, `len(${b}) - ${w - 1}`, v()])} { ${steps(0, 1)}; ${bytes(b, (c, wide) => pick([`${w} * ${a}`, `${w} * ${a}`, a, `${w} * ${a} + ${rnd(4)}`]))} }`; }); },
      () => { const a = name('i'), l = xs(); return within(() => { ints.push(a); inLoop = true; return `for ${a} in ${pick(['0', '0', '1'])}..${pick(['n', `len(${l})`, `len(${l}) - 1`, v()])} { ${steps(d - 1, 1 + rnd(2))}; ${l}[${pick([a, a, `${a} - 1`])}] = ${easy()} }`; }); },
      () => { const a = name('k'), l = xs(); return `var ${a} = ${pick([v(), '0', `len(${l}) - 1`])}\nwhile ${a} > 0 {\nlet up${a} = (${a} - 1) / 2\nif ${l}[up${a}] <= ${l}[${a}] { break }\nlet x${a} = ${l}[up${a}]; ${l}[up${a}] = ${l}[${a}]; ${l}[${a}] = x${a}\n${a} = up${a}\n}`; },
      () => { const a = name('k'), l = xs(); return `var ${a} = ${pick(['0', '0', v()])}\nwhile true {\nvar c${a} = 2 * ${a} + 1\nif c${a} >= len(${l}) { break }\nif c${a} + 1 < len(${l}) && ${l}[c${a} + 1] < ${l}[c${a}] { c${a} += 1 }\nif ${l}[${a}] <= ${l}[c${a}] { break }\nlet x${a} = ${l}[c${a}]; ${l}[c${a}] = ${l}[${a}]; ${l}[${a}] = x${a}\n${a} = c${a}\n}`; },
      () => `try {\n${steps(d - 1)}\n} else { ${steps(0, 1)} }`] : [])])()).join('\n'));
  const leave = () => pick([...(inLoop ? ['break', 'continue'] : []), 'return t', ...(canFail ? ['fail'] : [])]);
  function act(d) {
    const l = xs(), i = v(), deep = d > 0 ? [
      () => { const a = name('i'), hi = pick(['n', `len(${l})`, `len(${l}) - 1`, 'n - 1', v(), '3']); const lo = pick(['0', '0', '0', '1', v()]); return within(() => { ints.push(a); inLoop = true; return `for ${a} in ${lo}..${hi} {\n${block(d - 1, undefined, () => uses(pick([l, l, xs()]), pick([a, a, `${a} - 1`, `${a} + 1`])))}\n}`; }); },
      () => { const a = name('k'), up = rnd(2), hi = pick(['n', `len(${l})`, `len(${l}) - 1`]), step = pick(['1', '1', '2']); return `var ${a} = ${up ? pick(['0', '0', '1', v()]) : pick([hi, `len(${l}) - 1`])}\nwhile ${up ? `${a} < ${hi}` : `${a} > ${pick(['0', '0', '1'])}`} {\n${within(() => { ints.push(a); inLoop = false; return block(d - 1, undefined, () => uses(l, pick([a, `${a} - 1`]))); })}\n${a} ${up ? '+' : '-'}= ${step}\n}`; },
      () => { const a = name('k'), b = name('k'), m = name('i'); return `var ${a} = 0\nvar ${b} = ${pick([`len(${l})`, `len(${l}) - 1`, 'n'])}\nwhile ${a} < ${b} {\n let ${m} = (${a} + ${b}${pick(['', '', ' + 1'])}) / 2\n if (${l}[${m}] or 0) > ${num()} { ${a} = ${m} + 1 } else { ${b} = ${m}${rnd(9) ? '' : ' - 1'} }\n${within(() => { ints.push(a, b, m); inLoop = false; return rnd(2) ? uses(l, pick([a, b, m])) : ''; })}\n fuel -= 1; if fuel < 0 { ${pick(['return t', 'break'])} }\n}`; },
      () => { let c = cond(); while (c.includes('[')) c = cond(); return within(() => { inLoop = true; return `while ${c} && fuel > 0 {\n fuel -= 1\n${block(d - 1)}\n}`; }); },
      () => `if ${cond()} {\n${block(d - 1)}\n}${rnd(2) ? ` else {\n${block(d - 1)}\n}` : ''}`,
      () => `if ${cond()} {\n${block(d - 1)}\n}`,
      () => { const a = v(); return `if ${a} >= 0 && ${a} ${pick(['< len(' + l + ')', `< len(${l}) - 1`, `<= len(${l}) - 1`])} {\n${block(rnd(2) ? d - 1 : 0, 1 + rnd(2), () => uses(l, pick([a, a, `${a} + 1`])))}\n}`; },
      ...Array(3).fill(() => { const was = canFail; canFail = true; const b = block(d - 1, 2 + rnd(3), rnd(2) ? null : () => `if ${cond()} { fail }`); canFail = was; return `try {\n${b}\n} else {\n${block(d - 1, 1)}\n}`; }),
      ...Array(2).fill(() => `try {\n${steps(d - 1)}\n} else {\n${steps(0, 1)}\n}`),
      () => { const a = name('i'); return `if let ${a} = ${l}[${ix(l)}] {\n${within(() => { ints.push(a); return block(d - 1); })}\n} else {\n${block(d - 1, 1)}\n}`; },
      ...Array(2).fill(() => { const a = name('i'), b = raw(), w = pick([1, 4, 4, 8]), more = () => bytes(b, (c, wide) => pick([`${w} * ${a}`, `${w} * ${a}`, a, `${w} * ${a} + ${rnd(4)}`, `len(${c}) - ${wide || 1} - ${a}`])); return within(() => { ints.push(a); inLoop = true; return `for ${a} in ${pick(['0', '0', '0', '1', v()])}..${pick(['n', `len(${b}) / ${w}`, `len(${b}) / ${w}`, `len(${b}) - ${w - 1}`, `len(${b})`, v()])} {\n${rnd(2) ? more() : block(d - 1, 1 + rnd(2), more)}\n}`; }); }),
      () => { const a = v(), b = raw(), w = pick([1, 4, 8]); return `if ${a} >= 0 && ${pick([`${a} + ${w} <= len(${b})`, `${a} < len(${b}) - ${w - 1}`, `${w} * ${a} + ${w} <= len(${b})`])} {\n${bytes(b, () => pick([a, a, `${w} * ${a}`, `${a} + 1`]))}\n}`; },
    ] : [];
    return pick([...Array(3).fill(() => bytes()), () => uses(l, ix(l)), () => uses(l, ix(l)), () => uses(l, i), () => sum(val()), () => newInt('let', rnd(3) ? ix(l) : `len(${l}) - 1`), () => newInt('var', rnd(3) ? ix(l) : `len(${l})`), newList, newList,
      () => (vars.length ? `${pick(vars)} ${pick(['+=', '-=', '='])} ${pick(['1', '1', v(), num()])}` : 't += 1'), () => (vars.length ? `${pick(vars)} = ${ix(l)}` : 't += 1'), () => (owned.length ? `${pick(owned)} = ${xs()}` : 't += 2'), () => { if (owned.length < 2) return 't += 3'; const a = pick(owned), b = pick(owned), c = name('l'); return `let ${c} = ${a}; ${a} = ${b}; ${b} = ${c}`; },
      () => `if len(${l}) < 40 { push(${l}, ${val()} % 50) }`, () => `if let x = pop(${l}) { ${sum('x')} }`, () => `t += pop(${l})`, () => `if ${cond()} { ${leave()} }`, () => `if ${v()} >= len(${l}) { ${leave()} }`, () => `if len(${l}) == 0 { ${leave()} }`,
      ...Array(2).fill(() => {       // lists that grow and shrink in the middle of an expression
        const odd = () => pick([() => `pop(${l})`, () => `(pop(${l}) or ${num()})`, ...Array(2).fill(() => `(if ${cond(0)} { push(${l}, ${num()}); ${v()} } else { ${rnd(3) ? `push(${l}, ${num()}); ` : ''}${num()} })`), val])(), a = name('s'), b = name('i'), e = [odd(), odd()];
        const s = `let ${b} = len(${l})\nif ${b} > 40 { return t }\n${pick([`let ${a} = G { w: ${e[0]}, h: ${e[1]} }; t += ${a}.w`, `let ${a} = G { h: ${e[0]}, w: ${e[1]} }; t += ${a}.w`, `let ${a} = [${e[0]}, ${e[1]}]; t += ${a}[1]`, ...Array(2).fill(`let ${a} = ${b}; ${l}[${pick([`len(${l}) - 1`, `len(${l}) - 1`, `len(${xs()}) - 2`, `${a} - 1`, ix(l)])}] ${pick(['=', '=', '+='])} ${e[0]} + ${e[1]}`), `let ${a} = max(${e[0]}, ${e[1]}); t += ${a}`])}`; ints.push(b); return `${s}\n${uses(l, pick([b, `${b} + 1`, `${b} + 1`, `${b} - 1`, `${b} - 2`]))}`; }),
      () => (before.length ? sum(`(${call()} or 7)`) : 't += 4'), () => (before.length ? sum(call()) : 't += 5'), () => `${pick(structs)}.${pick(['w', 'h'])} ${pick(['=', '+='])} ${pick(['1', 'n', v()])}`, () => { const a = name('s'), e = pick([`G { w: ${v()}, h: ${num()} }`, pick(structs)]); structs.push(a); return `var ${a} = ${e}`; },
      ...(!wild ? [] : [() => pick([`keep = ${l}`, `box.xs = ${l}`, `push(all, ${l})`, `cur = ${v()}`, `cur += 1`, `poke(${l})`, `print(${l}[${ix(l)}])`]), () => `t += slice(${l}, ${num()}, ${pick([v(), `len(${l})`])})[0]`, () => `t += cur; if cur >= 0 && cur < len(${l}) { ${uses(l, 'cur')} }`]), () => `t += ${v()} ${pick(['/', '%'])} ${pick([v(), `len(${l})`])}`,
      () => (rnd(3) ? sum(`${l}[${ix(l)}]`) : `sort(${l})`), ...deep, ...deep])();
  }
  function program() {
    before = []; names = 0;
    const src = ['struct G { w: int, h: int }', 'struct Box { xs: [int] }', 'var keep = [1, 2, 3]', 'var box = Box { xs: [4, 5] }', 'var all = [[1], [2, 3]]', 'var cur = 1',
      'fn poke(a: [int]) <fails> { if len(a) > 2 { a[1] = 7 } else { push(a, 6); fail } }', 'fn make(k: int) -> [int] <fails> { let a = array(k, 2); if k > 1 { a[1] = k } else { fail }; a }'];
    for (let k = 0; k < 6; k++) {
      ints = ['i', 'n', 'w', 'g.w', 'g.h', 't']; vars = []; lists = ['xs', 'ys', 'xs', 'ys']; owned = []; structs = ['g']; inLoop = false; canFail = true;
      wild = !rnd(4); const body = Array.from({ length: 2 + rnd(3) }, () => act(3));
      if (rnd(3)) { const a = name('l'), m = pick(['n', 'len(xs)', 'w * n', '5']); body.unshift(`let ${a} = array(max(${m}, 1), 0)`); }
      src.push(`fn f${k}(xs: [int], ys: [int], bs: bytes, cs: bytes, n: int, w: int, g: inout G) -> int <fails> {\nvar t = 0\nvar fuel = 60\nlet i = ${pick(['0', 'n - 1', 'w', 'len(xs) / 2'])}\n${body.join('\n')}\n${pick(['t', 't', 't + len(xs)', 'xs[0] + t', 't + g.w'])}\n}`); before.push({ name: `f${k}` });
    }
    src.push('fn show(a: [int], b: [int], c: bytes, d: bytes, g: G) { print(a, b, c, d, g.w, g.h, keep, box.xs, all, cur) }', 'fn filled(n: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * 37 } else { } }; b }');
    for (let k = 0; k < 6; k++) for (let j = 0; j < 4; j++) {
      const len = () => pick([0, 1, 2, 3, 4, 5, 6, 8]), list = () => `[${Array.from({ length: len() }, () => rnd(7)).join(', ')}]`, n = pick(['len(a)', 'len(a)', 'min(len(a), len(b))', '2', '0', '4']), same = !rnd(6);
      src.push(`fn go${k}_${j}() {\nvar a: [int] = ${list()}\nvar b: [int] = ${same ? 'a' : list()}\nlet c = filled(${pick([0, 3, 4, 8, 16, 20, 33])})\nlet d = ${pick(['c', `filled(${pick([4, 8, 16, 24])})`, `filled(${pick([4, 8, 16, 24])})`, 'slice(c, len(c) / 4, len(c)) or c', 'slice(c, 0, len(c) / 2) or c'])}\nvar g = G { w: ${rnd(4)}, h: ${rnd(4)} }\nprint("f${k}", f${k}(a, b, ${pick(['c, d', 'c, d', 'd, c'])}, ${n}, ${pick(['1', '2', 'len(b)'])}, &g) or -1)\nshow(a, b, c, d, g)\nkeep = [1, 2, 3]\nbox.xs = [4, 5]\nall = [[1], [2, 3]]\ncur = 1\n}\ngo${k}_${j}()`);
    }
    return src.join('\n');
  }
  (async () => {
    const native = process.env.NATIVE !== '0', memory = !!process.env.VALGRIND, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-')), exe = path.join(dir, 'p'), show = (l) => l.join('\n').trim();
    let bad = 0, skipped = 0, fine = 0, failed = 0, onWasm = 0, off = 0, long = 0, tests = 0; const planTry = S.planTry, vouched = new Set(); S.planTry = (e, o) => { const p = planTry(e, o); if (p && !S.mustHold) { tests++; vouched.add(e.line); } return p; };
    // (where only one of a copy's two places needs a test, there has to be one)
    const ahead = (k, src, what) => { if (k !== -2) return; for (const f of ['twoPlaces', 'copiedTwice', 'copiedTwiceFrom']) if (!vouched.has(src.split('\n').findIndex((l) => l.startsWith(`fn ${f}(`)) + 1)) { bad++; console.log(`no test in front of the \`try\` in ${f} (${what})`); } vouched.clear(); };
    for (let k = -3; k < N; k++) {
      let src = k === -3 ? handed() : k === -2 ? tested() : k < 0 ? fixed() : program(); const tells = (e) => !!e && !/declared but never used/.test(e.message);
      // leave out the functions that don't compile (and whatever calls them)
      for (let more = true; more;) { more = false; const c = S.compile(src, { wasm: false }), e = c.errors.filter(tells)[0]; if (!e) break; const at = src.split('\n').slice(0, e.line).join('\n').match(/fn (f\d|go\d_\d)\((?![\s\S]*\nfn )/); if (!at) { console.log(`not a program: ${e.message} (line ${e.line})`); if (process.env.SHOW) console.log(src); src = null; break; }
        const f = at[1].slice(0, at[1][0] === 'f' ? 2 : 9), gone = f[0] === 'f' ? f : f; if (process.env.SHOW) console.log(`${gone}: ${e.message}: ${src.split('\n')[e.line - 1]}`);
        src = src.split(/\n(?=fn |go\d)/).map((p) => (new RegExp(`^fn ${gone}\\(`).test(p) ? `fn ${gone}(xs: [int], ys: [int], bs: bytes, cs: bytes, n: int, w: int, g: inout G) -> int <fails> { if n > 2 { xs[n] = 1 }; n }` : p)).join('\n'); skipped++; more = true; }
      if (!src) continue;
      const run = async (o) => { const L = []; let stop = ''; try { await S.run(src, { ...o, out: (s) => L.push(s) }); } catch (e) { stop = String(e && e.message || e); } return show(L) + '|' + stop; };
      const report = (what, got, want) => { bad++; const file = path.join(os.tmpdir(), `places_${what.replace(/\W/g, '')}_${bad}.spr`); fs.writeFileSync(file, src); if (bad > 6) return; const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((x, j) => x !== b[j]); console.log(`${what}: ${file}\n  JavaScript  ${(a[i] || '').slice(0, 200)}\n  ${what}  ${(b[i] || '').slice(0, 200)}`); };
      // the reference: JavaScript, stopped when a program goes on for too long
      const c0 = S.compile(src, { wasm: false, steps: 3e5 }), L = []; let stop = '';
      try { await new Function('$out', '$host', '$fs', c0.js)((x) => L.push(x), { $tooLong() { throw new Error('too long'); } }, { read: () => null }); } catch (e) { stop = String(e && e.message || e); }
      if (stop === 'too long') { long++; if (process.env.SHOW) console.log('too long:', L.slice(-1)[0], src); continue; }
      const want = show(L) + '|' + stop; if (/places\.js was wrong/.test(want)) { report('claim', want.slice(want.lastIndexOf('\n', want.lastIndexOf('|')) + 1), ''); continue; }
      fine += (want.match(/^f\d (?!-1$)/gm) || []).length; failed += (want.match(/^f\d -1$/gm) || []).length;
      vouched.clear(); const w = S.compile(src, { wasm: 'always' }).wasm; ahead(k, src, 'WebAssembly'); if (w.error) { report('generator', w.error, ''); continue; } onWasm += w.fns.length; off += w.skipped.length; if (process.env.SHOW) for (const s of w.skipped) console.log('on JavaScript:', s.name || s, s.reason || '');
      const got = await run({ wasm: 'always' }); if (got !== want) report('WebAssembly', got, want);
      if (!native) continue;
      const rep = S.nativeReport(S.compile(src, { wasm: false }).ast); ahead(k, src, 'native'); if (!rep.ok) { report('native', rep.reason, ''); continue; }
      buildNative(S, rep, exe, { portable: memory, check: memory });
      const x = memory ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', exe], { encoding: 'utf8' }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 });
      const out = x.stdout.trim() + '|' + (memory && x.status === 9 ? 'memory: ' : '') + x.stderr.trim(); if (out !== want) report('native', out, want);
    }
    fs.rmSync(dir, { recursive: true, force: true }); say();
    console.log(`places: ${N} programs (${skipped} functions left out, ${long} programs that went on for too long), ${fine} calls gave a result and ${failed} failed; ${onWasm} functions in WebAssembly, ${off} not; ${tests} times a \`try\` with a test in front; ${bad} wrong`);
    process.exit(bad ? 1 : 0);
  })();
}
