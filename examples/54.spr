# A function handed over must fit: the same arguments, and no effects its holder isn't ready for.
fn go(f: fn()) { f() }
fn go2(f: fn(int) -> float) -> float { f(1) }
fn go3(f: fn() -> int <pure>) -> int <pure> { f() }
fn one(x: int) -> int { x }
fn two(x: int) -> float { float(x) }
fn say() -> int { print("io"); 2 }
fn give(x) { x }
var xs = [1]
go(fn() <fails> { print(xs[5]) })
go(fn() <suspends> { sleep(0.1) })
go(fn(x: int) { print(x) })
print(go2(one))
print(go2(fn(x: str) -> float { 1.0 }))
print(go3(say))
go(fn() { print("fine") })
go(fn() -> int { 3 })
go(fn() { 3 })
print(go2(two))
print(go2(give))
print(go3(fn() -> int <pure> { 3 }))
