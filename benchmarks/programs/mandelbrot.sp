# Mandelbrot set: float math in nested loops.
fn mandel(size: int, iters: int) -> int {
  var inside = 0
  for py in 0..size {
    for px in 0..size {
      let cx = float(px) * 3.0 / float(size) - 2.0
      let cy = float(py) * 2.0 / float(size) - 1.0
      var x = 0.0
      var y = 0.0
      var k = 0
      while k < iters && x * x + y * y <= 4.0 {
        let t = x * x - y * y + cx
        y = 2.0 * x * y + cy
        x = t
        k += 1
      }
      if k == iters { inside += 1 }
    }
  }
  inside
}
print(mandel(1000, 200))
