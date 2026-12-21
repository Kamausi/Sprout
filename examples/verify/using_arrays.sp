# Using the proven arrays module: its guarantees cost nothing at runtime, and this file's
# own contracts are proven on top of them.
import arrays

# The spread between the largest and smallest values can't be negative.
fn spread(xs: [int]) -> int requires len(xs) > 0
    requires forall i in 0..len(xs): -1000000 <= xs[i] && xs[i] <= 1000000
    ensures result >= 0 {
  arrays.largest(xs) - arrays.smallest(xs)
}

let readings = [12, -3, 40, 7, 7]
print("spread:", spread(readings), " has 40:", arrays.contains(readings, 40), " sevens:", arrays.count(readings, 7))
let sorted = [1, 3, 5, 7, 9, 11]
print("sorted:", arrays.is_sorted(sorted), " 7 at:", arrays.binary_search(sorted, 7), " reversed:", arrays.reversed(sorted))
var buf = arrays.copy(sorted)
arrays.swap(buf, 0, 5)
print("swapped:", buf, " sum:", arrays.sum(readings))
