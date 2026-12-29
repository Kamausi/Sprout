# A struct is a value: f(p, g(&p)) gets p as it was, even if g changes it. &p is a place: it's looked up once all the other
# arguments are known, so f(&p, g(&p)) finds what g made of p.
struct P { k: int, y: float }
struct Q { p: P, n: int }
fn g(a: inout P) -> int { a.k += 1; a.k }
fn byref(a: inout P, x: int) -> int { a.k * 100 + x }
fn byref2(x: int, a: inout P, y: int) -> int { x * 10000 + a.k * 100 + y }
fn byval(a: P, x: int) -> int { a.k * 100 + x }
fn keep(a: P, x: int) -> int { let b = a; b.k * 100 + x }
fn inner(q: inout Q, x: int) -> int { q.p.k * 1000 + q.n * 100 + x }
fn elem(xs: [P], a: inout P, x: int) -> int { a.k * 100 + x + len(xs) }
fn both(a: inout P, b: P, x: int) -> int { a.k = 50; b.k * 100 + x }
fn t1() -> int { var p = P { k: 3, y: 0.5 }; byref(&p, g(&p)) }
fn t2() -> int { var p = P { k: 3, y: 0.5 }; byref2(g(&p), &p, g(&p)) }
fn t3() -> int { var p = P { k: 3, y: 0.5 }; byval(p, g(&p)) }
fn t4() -> int { var p = P { k: 3, y: 0.5 }; keep(p, g(&p)) }
fn t5() -> int { var q = Q { p: P { k: 3, y: 0.5 }, n: 7 }; inner(&q, g(&q.p)) }
fn t6() -> int { var q = Q { p: P { k: 3, y: 0.5 }, n: 7 }; byref(&q.p, g(&q.p)) + byval(q.p, g(&q.p)) * 100000 }
fn t7() -> int { var p = P { k: 3, y: 0.5 }; byref(&p, (if p.k == 3 { p.k = 9; 5 } else { 6 })) }
fn t8() -> int { var p = P { k: 3, y: 0.5 }; byval(p, (if p.k == 3 { p.k = 9; 5 } else { 6 })) }
fn t9() -> int { var p = P { k: 3, y: 0.5 }; byref(&p, (if p.k == 3 { p = P { k: 20, y: 1.0 }; 5 } else { 6 })) + p.k }
fn t10() -> int { var p = P { k: 3, y: 0.5 }; byval(p, (if p.k == 3 { p = P { k: 20, y: 1.0 }; 5 } else { 6 })) + p.k }
fn t11() -> int { let xs = [P { k: 3, y: 0.5 }, P { k: 4, y: 0.5 }]; var r = 0; for &p in xs { r = r * 1000 + byref(&p, g(&p)) }; r }
fn t12() -> int { var p = P { k: 3, y: 0.5 }; both(&p, p, g(&p)) + p.k }
fn t13() -> int { var p = P { k: 3, y: 0.5 }; let l = [p, P { k: g(&p), y: 0.0 }]; (l[0] or p).k * 100 + (l[1] or p).k }
fn t14() -> int { var p = P { k: 3, y: 0.5 }; let q = Q { p: p, n: g(&p) }; q.p.k * 100 + q.n }
print(t1(), t2(), t3(), t4(), t5(), t6(), t7(), t8())
print(t9(), t10(), t11(), t12(), t13(), t14())
