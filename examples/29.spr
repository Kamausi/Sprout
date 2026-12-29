# sort(xs): in place, smallest first.
var xs = [5, -3, 9, 0, -3, 7]
sort(xs)
print(xs)
var fs = [2.5, -1.0, 0.0, 1.0e300, -1.0e300, 0.25]
sort(fs)
print(fs)
var words = ["pear", "apple", "fig", "apple pie", "", "Zebra", "éclair"]
sort(words)
print(words)
var flags = [true, false, true, false]
sort(flags)
print(flags)

fn many(n: int) -> [int] {
  var out: [int] = []
  var seed = 42
  for i in 0..n { seed = seed * 16807 % 2147483647; push(out, (seed - 1073741823) * (if i % 9 == 0 { 4000000000 } else { 1 })) }
  out
}
fn in_order(xs: [int]) -> bool { for i in 1..len(xs) { if (xs[i - 1] or 0) > (xs[i] or 0) { return false } }; true }
fn sum(xs: [int]) -> int { var t = 0; for x in xs { t = wrap_add(t, x) }; t }
var big = many(5000)
let before = sum(big)
sort(big)
print(in_order(big), sum(big) == before, big[0] or 0, big[4999] or 0)

# a sort inside a failed try is undone
var keep = [3, 1, 2]
var names = ["c" + "1", "a" + "1", "b" + "1"]
try { sort(keep); sort(names); print(keep, names); names[0] = "new"; fail } else { print("undone") }
print(keep, names)
try { sort(names) } else { }
print(names)
var strs: [str] = []
for x in many(300) { push(strs, str(x % 1000)) }
sort(strs)
print(strs[0] or "", strs[150] or "", strs[299] or "")
