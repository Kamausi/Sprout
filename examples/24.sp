# == on arrays and structs compares by value, all the way down.
struct Point { x: int, y: float }
struct Path { name: str, points: [Point], open: bool }

print([1, 2, 3] == [1, 2, 3], [1, 2, 3] == [1, 2], [1, 2] != [2, 1])
print(["a" + "b", "c"] == ["ab", "c"], [1.5] == [1.5], [true, false] == [true, false])
print([[1], [2, 3]] == [[1], [2, 3]], [[1], [2, 3]] == [[1], [2, 4]])

let p = Point { x: 1, y: 2.5 }
var q = p
print(p == q)
q.x = 9
print(p == q, p != q)

let a = Path { name: "one", points: [p, q], open: true }
print(a == Path { name: "one", points: [p, q], open: true }, a == Path { name: "one", points: [p], open: true })

var xs = [1, 2]
var none: [int] = []
print(xs == [], none == [], [] == none)

var flags: [bool] = []                 # not packed yet, compared with a packed one
print(flags == [true], flags == array(0, true))
push(flags, true)
print(flags == [true])

let nan = 0.0 * (1.0e308 * 10.0)
let ns = [nan]
print(ns == ns, ns == [nan])

# maps: the same keys with equal values, whatever the order they went in
enum Doc { Table(cells: map[int]), Empty }
var m: map[int] = dict()
m["a"] = 1; m["b"] = 2
var n: map[int] = dict()
n["b"] = 2; n["a"] = 1
print(m == n, [m] == [n], Doc.Table(m) == Doc.Table(n))
n["b"] = 3
print(m == n, [m] == [n], Doc.Table(m) == Doc.Table(n), m != n)
remove(n, "b")
n["c"] = 2
print(m == n)
