# A library function used only inside a function value used to be left out of the program.
import math
import arrays

fn twice(f: fn(int) -> int, x: int) -> int { f(f(x)) }
print(twice(fn(x: int) -> int { math.clamp(x * 10, 0, 50) }, 3))
let sums = fn(xs: [int]) -> int { let inner = fn(ys: [int]) -> int { arrays.sum(ys) }; inner(xs) }
print(sums([1, 2, 3]))
