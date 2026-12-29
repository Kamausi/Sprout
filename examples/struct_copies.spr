# A struct is a value, wherever it is: a slice of a list, two lists joined, or the values of a map have copies of the structs in them.
# (Lists inside the structs are still the same lists.)
struct V { x: int, y: float }
struct B { at: V, tag: str, ks: [int] }
enum E { None, One(b: B) }
fn cut(xs: [V], a: int, b: int) -> [V] <fails> { let ys = slice(xs, a, b); for &y in ys { y.x += 100 }; ys }
fn both(xs: [B], ys: [B]) -> [B] { var r = concat(xs, ys); for &b in r { b.at.x += 1; b.tag = b.tag + "!"; push(b.ks, 7) }; r }
let v0 = V { x: 1, y: 1.5 }
let xs = [v0, V { x: 2, y: 2.5 }, V { x: 3, y: 3.5 }]
try { let ys = cut(xs, 0, 2); ys[0].y = 9.0; print(xs, ys) } else { print("failed") }
let b0 = B { at: v0, tag: "a", ks: [1] }
let bs = [b0]
print(both(bs, bs), bs)
let m: map[B] = dict()
m["p"] = b0
m["q"] = B { at: V { x: 5, y: 0.5 }, tag: "q", ks: [] }
let vs = values(m)
for &v in vs { v.at.x = 77; push(v.ks, 1) }
print(vs, m)
let es = [E.One(b0), E.None]
print(concat(es, es), slice(es, 0, 1) or [])
try { let zs = slice(xs, 1, 3); try { zs[0].x = 50; xs[1].x = 60; fail } else { }; print(zs, xs); xs[1].x = 5; zs[0].x = 6; print(zs, xs) } else { }
print(concat(xs, []), concat([], xs), slice(xs, 1, 9) or [], slice([1, 2, 3], 0, 2) or [])

# ---- two structs or enum values are equal if all that's in them is. A NaN isn't equal to anything, so nothing with one in it is,
# not even to itself. A list is always equal to itself.
enum Num { None, One(x: float), Two(a: int, b: float) }
struct F { x: float, e: Num }
struct W { a: int, v: F }
fn same(e: Num) -> bool { e == e }
fn sameL(es: [Num]) -> bool { try { es[0] == es[0] } else { false } }
fn sameV(v: F) -> bool { v == v }
fn sameW(a: W, b: W) -> bool { a == b }
fn otherW(a: W, b: W) -> bool { a != b }
let n = 0.0 / 0.0
let na = Num.One(n)
let nb = Num.One(1.0)
print(same(na), na == na, same(nb), nb == nb)
let ns = [na, nb]
print(sameL(ns), ns[0] == ns[0] or false, ns == ns, [na] == [na], [Num.One(n)] == [Num.One(n)])
let v = F { x: 1.0, e: na }
print(sameV(v), v == v, sameV(F { x: 1.0, e: nb }), sameV(F { x: n, e: nb }))
let w = W { a: 1, v: F { x: 2.0, e: nb } }
print(sameW(w, w), otherW(w, w), sameW(w, W { a: 1, v: F { x: 2.0, e: nb } }), otherW(w, W { a: 1, v: F { x: 2.0, e: na } }), w == w)
