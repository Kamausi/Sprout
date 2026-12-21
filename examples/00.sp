# Sprout: untyped when you're sketching, typed when you want speed.
let name = "world"
print("hello, " + name)

fn greet(who) { "hi " + who }  # untyped: works on anything
print(greet("Blake"), greet(42))

fn square(x: int) -> int { x * x }  # typed: checked at compile time
var total: int = 0
for i in 0..10 { total += square(i) }
print("sum of squares 0..9 =", total)

let xs = [3, 1, 4, 1, 5, 9]
for x in xs { if x > 4 { print("big:", x) } }

struct Vec2 { x: float, y: float }
fn add(a: Vec2, b: Vec2) -> Vec2 { Vec2 { x: a.x + b.x, y: a.y + b.y } }
print(add(Vec2 { x: 1.0, y: 2.0 }, Vec2 { x: 0.5, y: 0.5 }))

let twice = fn(f, v) { f(f(v)) }
print(twice(fn(n) { n * 3 }, 2))
