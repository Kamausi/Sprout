# The game of life on a grid whose edges meet.
fn step(a: [int], b: [int], w: int, h: int) {
  for y in 0..h {
    let up = (if y == 0 { h - 1 } else { y - 1 }) * w
    let row = y * w
    let down = (if y == h - 1 { 0 } else { y + 1 }) * w
    for x in 0..w {
      let l = if x == 0 { w - 1 } else { x - 1 }
      let r = if x == w - 1 { 0 } else { x + 1 }
      try {
        let n = a[up + l] + a[up + x] + a[up + r] + a[row + l] + a[row + r] + a[down + l] + a[down + x] + a[down + r]
        b[row + x] = if n == 3 || (n == 2 && a[row + x] == 1) { 1 } else { 0 }
      } else { }
    }
  }
}
fn run(w: int, h: int, rounds: int) -> int {
  var a: [int] = []
  var seed = 7
  for i in 0..w * h { seed = (seed * 16807) % 2147483647; push(a, if seed % 3 == 0 { 1 } else { 0 }) }
  var b = array(w * h, 0)
  for r in 0..rounds { step(a, b, w, h); let t = a; a = b; b = t }
  var alive = 0
  for x in a { alive += x }
  alive
}
print(run(512, 512, 100))
