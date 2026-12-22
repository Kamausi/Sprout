# Counting while loops, which native also checks once up front: up, down, by a variable step,
# and the ones that must keep their checks.
fn primes(n: int) -> int <fails> {
  var flags = array(n + 1, true)
  var i = 2
  var count = 0
  while i <= n {
    if flags[i] { count += 1; var j = i * i; while j <= n { flags[j] = false; j += i } }
    i += 1
  }
  count
}
fn backwards(xs: [int]) -> int <fails> { var t = 0; var i = len(xs) - 1; while i >= 0 { t = t * 10 + xs[i]; i -= 1 }; t }
fn too_far(xs: [int], n: int) -> int <fails> { var t = 0; var i = 0; while i <= n { xs[i] = xs[i] + 1; t += xs[i]; i += 1 }; t }
fn after(xs: [int]) -> int { var i = 0; while i < len(xs) { i += 1 }; xs[i] or -1 }        # i is past the end here
fn near_max(xs: [int], from: int) -> int <fails> { var i = from; var t = 0; while i < 9223372036854775807 { t += xs[i - from]; if t > 5 { return t }; i += 3 }; t }
fn stuck(xs: [int]) -> int <fails> { var i = 0; while i < 4 { if xs[i] == 0 { continue }; i += 1 }; i }
print(primes(1000) or -1, primes(2) or -1)
print(backwards([1, 2, 3]) or -1, after([4, 5]))
var xs = [1, 2, 3]
print(too_far(xs, 2) or -1, xs)
print(too_far(xs, 3) or -1, xs)          # runs off the end: undone
print(near_max([1, 2, 3], 9223372036854775800) or -1)
print(stuck([1, 9, 0, 0]) or -1)         # continue skips the step: this one never ends
