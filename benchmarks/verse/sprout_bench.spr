# The same four programs, at the same sizes, as sprout_bench_device.verse. Each runs once cold,
# like the Verse version, then 200 times, printing milliseconds per run.
fn fib(n: int) -> int <pure> { if n < 2 { n } else { fib(n - 1) + fib(n - 2) } }

fn sieve(n: int) -> int <fails> {
  var flags = array(n + 1, true)
  var count = 0
  for i in 2..n + 1 {
    if flags[i] {
      count += 1
      var j = i * i
      while j <= n { flags[j] = false; j += i }
    }
  }
  count
}

fn mandelbrot(size: int, iters: int) -> int {
  var inside = 0
  let scale = float(size)
  for py in 0..size {
    for px in 0..size {
      let cx = (float(px) * 3.0 / scale) - 2.0
      let cy = (float(py) * 2.0 / scale) - 1.0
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

fn lcg(n: int) -> int {
  var seed = 42
  for i in 0..n { seed = seed * 16807 % 2147483647 }
  seed
}

fn run(which: int) -> int <fails> {
  if which == 0 { fib(20) } else { if which == 1 { sieve(5000) } else { if which == 2 { mandelbrot(60, 50) } else { lcg(50000) } } }
}

let names = ["fib 20", "sieve 5000", "mandelbrot 60x60x50", "lcg 50000"]
for w in 0..4 {
  let t0 = now()
  let answer = run(w) or -1
  let cold = (now() - t0) * 1000.0
  let t1 = now()
  var same = true
  for r in 0..200 { if (run(w) or -1) != answer { same = false } }
  print(names[w] or "?", "=", answer, " first run", round(cold * 1000.0) / 1000.0, "ms, then", round((now() - t1) * 5000.0) / 1000.0, "ms each", same)
}
