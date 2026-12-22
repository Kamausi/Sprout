# Maps: reading with a fallback, counting, undoing, and variables named like JavaScript's own
struct P { a: int }
var log = ""
fn k(s: str) -> str { log = log + s; s }
fn get(m: map[int], s: str) -> int <fails> { m[s] }
let m: map[int] = dict()
m["a"] = 1
m["b"] = 0
print(m["a"] or 9, m["b"] or 9, m["c"] or 9, len(m))
try { m[k("a")] += m[k("b")] + 5 } else { }
if let x = m["b"] { print("has", x) } else { print("none") }
if let x = m["zz"] { print("has", x) } else { print("none") }
try { m["a"] = 100; m["new"] = 1; m["b"] += 7; m["nope"] += 1 } else { print("undone") }
print(m["a"] or -1, m["b"] or -1, has(m, "new"), log)
let ps: map[P] = dict()
ps["x"] = P { a: 1 }
var q = ps["x"] or P { a: 5 }
q.a = 50
if let r = ps["x"] { var z = r; z.a = 70 }
print((ps["x"] or P { a: 9 }).a, q.a, get(m, "q") or -3)
var bs: map[bool] = dict()
bs["f"] = false
if bs["f"] { print("yes") } else { print("no") }
if bs["g"] { print("yes") } else { print("no") }
var big = 9007199254740993
print(str(big) + str(-0) + str(0 - 5), len("héy"), len([1, 2]), len(m))
let String = 4
let undefined = 3
print(str(String), undefined, m["__proto__"] or -2)
let g: map[[int]] = dict()
g["r"] = [1]
try { push(g["r"], 2) } else { }
print(g["r"] or [], len(g["r"] or []))
m[k("c")] = m[k("d")] or len(log)
print(m, log)
let Number = 1
let Object = 2
let Array = 3
let Map = 4
let Error = 5
let Promise = 6
fn total(xs: [int], n: int) -> int requires n >= 0 ensures result >= 0 { var t = 0; for i in 0..n { t += len(xs) }; t }
print(total([1, 2], 3) + Number + Object + Array + Map + Error + Promise)

# a missing key inside `+=` fails, and what the try changed before it is put back
fn attempts(m: map[int], n: int) -> int {
  var t = 0
  for i in 0..n { try { t += 10; m["seen"] = t; m["missing"] += 1 } else { m["failed"] = (m["failed"] or 0) + 1 } }
  t
}
let tries: map[int] = dict()
print(attempts(tries, 4), tries)

# reading the index can fail as well, and the fallback covers that too
fn a(xs: [int], ys: [int], i: int) -> int { xs[ys[i]] or -1 }
fn b(xs: [int], i: int, n: int) -> int { xs[i % n] or -2 }
fn c(xs: [int], ys: [int], i: int) -> int { if let v = xs[ys[i]] { v } else { -3 } }
fn d(xs: [int], i: int, n: int) -> int { if let v = xs[i / n] { v } else { -4 } }
fn e(xss: [[int]], i: int) -> int { xss[i][0] or -5 }
fn f(xs: [bool], i: int, n: int) -> int { if xs[i % n] { 1 } else { -6 } }
let xs = [1, 2]
print(a(xs, xs, 5), b(xs, 1, 0), c(xs, xs, 5), d(xs, 1, 0), e([xs], 7), f([true], 1, 0))
print(a(xs, xs, 0), b(xs, 1, 2), c(xs, xs, 0), d(xs, 1, 1), e([xs], 0), f([true], 1, 1))
