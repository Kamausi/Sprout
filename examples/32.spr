# The order things happen in, when one part of a line changes what another part is reading.
# Left to right, always: the target and its index, then the value, then the check and the store.
fn say(x: int) -> int { print("say", x); x }
fn grow(b: [int]) -> int { for i in 0..100 { push(b, i) }; 42 }
fn growb(b: [bool]) -> bool { for i in 0..1000 { push(b, true) }; false }
fn growx(b: [[int]]) -> [int] { for i in 0..100 { push(b, [i]) }; [42] }
fn a1(b: [int]) -> int <fails> { b[say(0) - 1] = say(5); 1 }
fn a2(b: [int]) -> int <fails> { b[say(0) - 1] += say(5); 1 }
fn a3(b: [[int]]) -> int <fails> { b[say(7)][say(1)] = say(5); 1 }
fn a5(b: [float]) -> int <fails> { b[9] = float(say(5)); 1 }
fn a7(b: [bool]) -> int <fails> { b[say(9)] = say(5) > 2; 1 }
fn a8(b: [[int]]) -> int <fails> { b[say(9)] = [say(5)]; 1 }
fn g1(b: [int]) -> int <fails> { b[0] = grow(b); b[0] }
fn g2(b: [int]) -> int <fails> { b[1] += grow(b); b[1] }
fn g3(b: [bool]) -> bool <fails> { b[0] = growb(b); b[0] }
fn g4(b: [[int]]) -> int <fails> { b[0] = growx(b); b[0][0] }
fn g5(b: [int]) -> int <fails> { b[5] = grow(b); b[5] }
print(a1([1]) or -77)
print(a2([1]) or -77)
print(a3([[1]]) or -77)
print(a5([1.0]) or -77)
print(a7([true]) or -77)
print(a8([[1]]) or -77)
print(g1([1, 2, 3]) or -77)
print(g2([1, 2, 3]) or -77)
print(g3([true, true]) or true)
print(g4([[1], [2]]) or -77)
print(g5([1, 2, 3]) or -77)
fn shrink(b: [int]) -> int <fails> { while len(b) > 1 { pop(b) }; 9 }
fn h1(b: [int]) -> int <fails> { b[2] = shrink(b); 1 }
fn h2(b: [int]) -> int <fails> { b[2] += shrink(b); 1 }
fn h3(b: [int]) -> int <fails> { b[0] += shrink(b); b[0] }
let q = [1, 2, 3]
print(h1(q) or -77, q)
let q2 = [1, 2, 3]
print(h2(q2) or -77, q2)
let q3 = [5, 2, 3]
print(h3(q3) or -77, q3)
struct P { xs: [int], name: str, n: int }
fn clear(p: inout P) -> int { p.xs = [0]; p.name = "gone " + str(p.n); 5 }
fn s1(p: inout P) -> int <fails> { p.xs[2] = clear(&p); 1 }
var p = P { xs: [1, 2, 3], name: "a", n: 1 }
print(s1(&p) or -77, p.xs, p.name)
var g = [[1, 2, 3], [4]]
fn drop() -> int <fails> { g[0] = [7]; g = [[8]]; 6 }
fn s2() -> int <fails> { g[0][1] = drop(); 1 }
print(s2() or -77, g)
var ps = [P { xs: [1], name: "x" + str(1), n: 1 }]
fn dropp() -> int { ps = [P { xs: [2], name: "y" + str(2), n: 2 }]; 6 }
fn dropn() -> str <fails> { ps[0].name = "z" + str(2); "tail" }
fn s3() -> int <fails> { ps[0].n = dropp(); 1 }
fn s4() -> int <fails> { ps[0].name += dropn(); 1 }
fn s5() -> int <fails> { ps[0].n += dropp(); 1 }
print(s3() or -77, ps[0].n or 0)
print(s4() or -77, ps[0].name or "")
print(s5() or -77, ps[0].n or 0)
var ss = ["a" + str(1), "b" + str(2)]
fn drops() -> str <fails> { ss[0] = "new" + str(3); "tail" }
fn s6() -> int <fails> { ss[0] += drops(); 1 }
print(s6() or -77, ss)
var t1 = "one" + str(1)
fn dropt() -> str { t1 = "two" + str(2); "!" }
t1 += dropt()
print(t1)
print(t1 + dropt() + t1)
fn see(a: str, n: int) -> str { t1 = "three" + str(n); a + "." + str(n) }
print(see(t1, 7))
fn two(a: str, b: str) -> str { a + "/" + b }
print(two(t1, dropt()))
print([t1, dropt(), t1])
print(t1, dropt(), t1)
print(g == g, [t1] == [t1])
fn sees(a: [int]) -> int { g = [[len(a), 9, 9, 9]]; len(a) }
print(sees(g[0] or [1]))
fn idx() -> int { g = [[5, 6, 7]]; 0 }
print((g[idx()] or [0])[2] or -1, len(g[0] or []) + sees(g[0] or []))
print(ps[dropp() - 6].name or "none")
var m: map[str] = dict()
m["k" + str(1)] = "v" + str(1)
fn dropm() -> str { m = dict(); m["new" + str(1)] = "w" + str(1); "tail" }
fn m1() -> int <fails> { m["k1"] += dropm(); 1 }
fn m2() -> int <fails> { m["new1"] = dropm(); 1 }
fn m3() -> int <fails> { m["n" + str(5)] = dropm(); 1 }
fn m4() -> int <fails> { for i in 0..200 { m["g" + str(i)] = "x" + str(i) }; m["g1"] += growm(); 1 }
fn growm() -> str { for i in 0..900 { m["h" + str(i)] = "x" + str(i) }; "tail" }
print(m1() or -77, m)
print(m2() or -77, m)
print(m3() or -77, m)
print(m4() or -77, m["g1"] or "?", len(m))
var mi: map[int] = dict()
mi["a"] = 1
fn growi() -> int { for i in 0..900 { mi["h" + str(i)] = i }; 5 }
fn m5() -> int <fails> { mi["a"] += growi(); mi["b"] = growi(); mi["a"] }
print(m5() or -77, len(mi))
fn lines() -> str { t1 = "four" + str(4); "x" }
let made = P { xs: g[0] or [1], name: t1, n: len(lines()) + len(lines()) }
print(made.xs, made.name, made.n)
if t1 == lines() { print("same") } else { print("not") }
print(t1 < dropt(), find(t1, lines()) or -1, "say {t1} {lines()} {t1}")
