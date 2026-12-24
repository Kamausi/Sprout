# `int`, `floor` and `round` handed to a function, and values of any type turned into whole numbers:
# always a whole number that fits in 64 bits, or the program stops and says where.
fn each(xs: [float], f: fn(float) -> int) -> [int] {
  let out: [int] = []
  for x in xs { push(out, f(x)) }
  out
}
let xs = [1.5, -0.2, 0.4, -2.5, 9007199254740994.0]
print(each(xs, floor))
print(each(xs, round))
print(each(xs, int))

let h = int
let some: [any] = ["12 apples", 3.7, -3.7, true, false, "9007199254740993", 9007199254740994.0, "-0x10", "none"]
for x in some { print(x, h(x), int(x)) }
print(int(some[5] or 0) + 1, h(some[6] or 0) + 1)
let large: [any] = [9007199254740993, 9007199254740994.0, -4.0]
print(int(large[0] or 0) == 9007199254740993, int(large[1] or 0) == 9007199254740994, h(large[2] or 0) == -4)

let far = floor
print(far(9.2e18))
print(far(1e300))
