# What happens when code changes, replaces or removes something while it's being used. A place (`xs[i].a = ...`, `&xs[i]`) is worked
# out left to right and looked up when it's needed; a struct is a value; a loop over a list goes on for as long as the list is.
struct P { a: int, b: float }
struct Box { ps: [P], best: P, n: int }
struct T { name: str, tags: [str], inside: P }
enum Shape { Dot, At(p: P, r: float) }

# ---- index code that replaces the list or map it indexes
var xs = [1, 2, 3]
var ws = ["a" + str(1), "b" + str(2)]
var m: map[int] = dict()
var ts = [T { name: "x", tags: ["t"], inside: P { a: 1, b: 1.0 } }]
fn gone() -> int { xs = [9, 9]; return 1 }
fn goneWords() -> int { ws = ["c" + str(3)]; return 1 }
fn goneMap() -> str { m = dict(); return "k" + str(1) }
fn goneT() -> int { ts = [T { name: "y" + str(1), tags: [], inside: P { a: 7, b: 7.0 } }]; return 0 }
try { xs[gone()] = 5 } else { print("no") }
try { xs[gone()] += 5 } else { print("no") }
try { ws[goneWords()] = "z" + str(4) } else { print("no") }
m["k1"] = 4
m[goneMap()] = 5
try { ts[goneT()].inside.a = 5 } else { print("no") }
try { ts[goneT()].name = "z" + str(5) } else { print("no") }
print(xs, ws, m, ts)
fn at(k: int) -> int <fails> { xs[gone()] = k; return xs[gone()] + k }
print(at(1) or -1, xs)

# ---- the fields of a struct, in the order they're written
var n = 0
fn next(k: int) -> int { n += 1; return n * 10 + k }
fn made() -> int { let p = P { b: float(next(1)), a: next(3) }; return p.a * 1000 + int(p.b) }
print(made(), T { tags: ["t" + str(next(1))], inside: P { a: next(2), b: 0.5 }, name: "n" + str(next(3)) })

# ---- a loop over a list that gets shorter or longer
fn grow(xs: [int]) -> int { var t = 0; for x in xs { t = t * 10 + x; if len(xs) < 6 { push(xs, x + 1) } }; return t }
fn growing() -> int { var xs = [1, 3, 5]; let t = grow(xs); return t * 100 + len(xs) }
fn shrink(xs: [P]) -> int { var t = 0; for x in xs { t = t * 10 + x.a; if len(xs) > 1 { let q = pop(xs) or P { a: 0, b: 0.0 }; t += q.a * 0 } }; return t }
fn shrinking() -> int { var ps = [P { a: 1, b: 2.0 }, P { a: 3, b: 4.0 }, P { a: 5, b: 6.0 }, P { a: 7, b: 6.0 }]; return shrink(ps) }
fn words(xs: [str]) -> str { var t = ""; for x in xs { t += x; if len(xs) > 1 { let q = pop(xs) or ""; if q == "zz" { t += q } } }; return t }
fn wordy() -> str { var xs = ["a" + str(1), "b" + str(2), "c" + str(3)]; return words(xs) }
print(growing(), shrinking(), wordy())
var left = ["p" + str(1), "p" + str(2), "p" + str(3)]
for x in left { print(x, pop(left) or "none") }
var more = [1, 2]
for x in more { if len(more) < 5 { push(more, x * 10) } else { print(x) } }

# ---- places in lists, maps and globals, and what a later part does to them
var g = P { a: 1, b: 0.5 }
var gl = [P { a: 1, b: 1.5 }, P { a: 2, b: 2.5 }]
var gm: map[P] = dict()
gm["x"] = P { a: 10, b: 0.25 }
fn popPush(xs: [P]) -> int { let q = pop(xs) or P { a: 0, b: 0.0 }; push(xs, P { a: q.a + 100, b: 9.0 }); return q.a }
fn chg(p: inout P) -> P { p.a += 1000; return p }
fn chgInt(p: inout P) -> int { p.a += 1000; return p.a }
fn show(p: P, xs: [P]) { let k = popPush(xs); print(p, k, xs) }
fn loops(xs: [P]) { for x in xs { let k = popPush(xs); print(x, k) } }
fn sw(xs: [Shape]) -> int { try { xs[0] = Shape.At(P { a: 77, b: 7.0 }, 1.0) } else { }; return 1 }
fn matched(xs: [Shape]) <fails> { match xs[0] { At(p, r) => { let k = sw(xs); print(p, r, k) }, _ => { print("no") } } }
fn two(b: inout P, c: P) -> int { b.a += c.a; return b.a }
fn repG() -> int { g = P { a: 5, b: 5.0 }; return 1 }
fn repGl() -> int { gl = [P { a: 50, b: 50.0 }]; return 1 }
fn repGm() -> int { gm["x"] = P { a: 60, b: 6.0 }; return 1 }
fn newGm() -> int { gm = dict(); return 1 }
var bs = [P { a: 1, b: 1.0 }, P { a: 2, b: 2.0 }]
try { print(bs[1], popPush(bs)); show(bs[1], bs) } else { print("no") }
loops(bs)
var sh = [Shape.At(P { a: 1, b: 1.0 }, 2.0), Shape.Dot]
matched(sh) or print("failed")
print(sh)
var p = P { a: 1, b: 1.0 }
print(p == chg(&p), chg(&p) == p, p)
print(p, chgInt(&p), p, chgInt(&p))
var bx = Box { n: 1, ps: [P { a: 1, b: 1.0 }, P { a: 2, b: 2.0 }], best: P { a: 3, b: 3.0 } }
var bxs = [bx, Box { ps: [], best: P { a: 4, b: 4.0 }, n: 2 }]
try { bxs[0].ps[1].a = popPush(bxs[0].ps); bxs[1].best.a += chgInt(&bxs[1].best); bxs[1].best = P { a: bxs[1].best.a, b: 1.0 } } else { print("oops") }
print(bxs, bx)
try { print(two(&bxs[0].ps[0], bxs[0].ps[0]), two(&bxs[0].best, bxs[0].ps[1])) } else { print("oops") }
try { gl[1].a = repGl() } else { print("gone", gl) }
try { gl[0].a += repGl(); print(gl) } else { print("gone", gl) }
try { gm["x"].a = repGm(); print(gm) } else { print("gone", gm) }
try { gm["x"].a += repGm(); print(gm) } else { print("gone", gm) }
try { gm["x"].a = newGm(); print(gm) } else { print("gone", gm) }
gm["y"] = P { a: 1, b: 1.0 }
try { print(two(&gm["y"], g), two(&g, gm["y"]), gm, g) } else { print("gone") }
try { print(two(&g, P { a: repG(), b: 1.0 }), g) } else { print("gone") }
try { print(two(&gm["y"], P { a: newGm(), b: 1.0 }), gm) } else { print("gone", gm) }
fn retag(t: inout T) -> str { t.name = "new" + str(len(t.tags)); t.tags = ["z" + str(1)]; return "r" + str(t.inside.a) }
fn names(a: T, s: str, b: T) -> str { return a.name + s + b.name + str(len(a.tags)) + str(len(b.tags)) }
var t = T { tags: ["a" + str(1)], inside: P { b: 1.0, a: 2 }, name: "n" + str(2) }
t.name = retag(&t)
print(t)
t.name += retag(&t)
print(t, names(t, retag(&t), t))
fn put(xs: [P], i: int) -> int <fails> { xs[i].a = popPush(xs); return xs[i].a }
print(put(bs, 0) or -1, put(bs, 1) or -1, put(bs, 2) or -1, bs)

# ---- a struct or an enum value is no more than what's in it: with a NaN there it isn't equal to anything
let nan = sqrt(-1.0)
let na = P { a: 1, b: nan }
let nb = [na]
let nc = Shape.At(na, 1.0)
print(na == na, nb == nb, nb == [na], nc == nc, nc == Shape.At(na, 1.0), bx == bx, bx.best == bx.best)
