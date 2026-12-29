# Conditions that keep an index in range: the loop checks them once, before it starts.
fn spread(from: [int], to: [int], w: int, h: int) <fails> {
  for y in 0..h {
    for x in 0..w {
      let i = y * w + x
      var t = from[i] * 4
      if x > 0 { t += from[i - 1] }
      if x < w - 1 { t += from[i + 1] }
      if y > 0 { t += from[i - w] }
      if y + 1 < h { t += from[i + w] }
      to[i] = t / 8
    }
  }
}
fn heat() -> [int] <fails> {
  var a = array(20, 0)
  var b = array(20, 0)
  a[7] = 80000
  for r in 0..3 { spread(a, b, 5, 4); spread(b, a, 5, 4) }
  a
}
print(heat() or [])

# neighbours in all directions, where some don't exist
fn neighbours(a: [int], w: int, h: int, x: int, y: int) -> int <fails> {
  var n = 0
  for dy in -1..2 {
    for dx in -1..2 {
      let nx = x + dx
      let ny = y + dy
      if nx >= 0 && nx < w && ny >= 0 && ny < h && (dx != 0 || dy != 0) { n += a[ny * w + nx] }
    }
  }
  n
}
let ones = array(12, 1)
print(neighbours(ones, 4, 3, 0, 0) or -1, neighbours(ones, 4, 3, 1, 0) or -1, neighbours(ones, 4, 3, 2, 1) or -1)

# a condition that isn't enough still fails where it should
fn too_far(a: [int]) -> int <fails> {
  var t = 0
  for x in 0..len(a) { if x > 0 { t += a[x - 2] } }
  t
}
print(too_far([1, 2, 3]) or -1)

# a condition that fails takes the else, and has said nothing about x
fn unsaid(a: [int]) -> int <fails> {
  var t = 0
  for x in 0..len(a) { if 10 / x > 100 || x < 1 { t += 1 } else { t += a[x - 1] } }
  t
}
print(unsaid([1, 2, 3]) or -1)

# numbers written past 2^53 are exact everywhere
fn last_digit(a: [int]) -> int <fails> { a[0] + 9007199254740993 % 10 }
let big = 9007199254740993
fn last_digit_too(a: [int]) -> int <fails> { a[0] + big % 10 }
fn below_most(a: [int]) -> bool <fails> { a[0] < 9223372036854775807 }
print(last_digit([1]) or -1, last_digit_too([1]) or -1, below_most([1]) or false)
