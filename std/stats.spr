# stats: everyday statistics on [float], written so rounding doesn't build up. Every function is
# proven by `sprout verify`: nothing here can stop your program, whatever numbers are in the lists.
#
#   import stats
#   let xs = [2.0, 4.0, 4.0, 5.0]
#   print(stats.mean(xs), stats.stdev(xs), stats.median(xs))

# The total, keeping the part each addition rounds away (Neumaier's sum): [1e100, 1.0, -1e100] gives 1.0.
fn sum(xs: [float]) -> float {
  var s = 0.0
  var lost = 0.0
  for x in xs {
    let t = s + x
    if abs(s) >= abs(x) { lost += (s - t) + x } else { lost += (x - t) + s }
    s = t
  }
  if lost == lost { s + lost } else { s }        # an infinity in xs makes `lost` not a number
}

fn mean(xs: [float]) -> float requires len(xs) > 0 { sum(xs) / float(len(xs)) }

# How spread out xs is, as a sample: the squared distances from the mean, over n - 1. The mean is
# itself rounded, so what the distances add up to (it should be zero) corrects the result.
fn variance(xs: [float]) -> float requires len(xs) > 1
    ensures result >= 0.0 || result != result {      # not a number if xs holds one, or an infinity
  let m = mean(xs)
  var squares = 0.0
  var off = 0.0
  for x in xs {
    let d = x - m
    squares += d * d
    off += d
  }
  max(0.0, squares - off * off / float(len(xs))) / float(len(xs) - 1)
}

fn stdev(xs: [float]) -> float requires len(xs) > 1 ensures result >= 0.0 || result != result { sqrt(variance(xs)) }

# The value a share q of the way through xs in order: 0.5 is the median, 0.25 the first quartile.
# Between two values, it's in proportion (as in R, NumPy and Excel).
fn quantile(xs: [float], q: float) -> float requires len(xs) > 0 && 0.0 <= q && q <= 1.0 {
  let ys: [float] = []
  for x in xs { push(ys, x) }
  sort(ys)
  let at = q * float(len(ys) - 1)
  let i = floor(at)
  let a = ys[i] or 0.0
  let b = ys[i + 1] or a
  a + (b - a) * (at - float(i))
}

fn median(xs: [float]) -> float requires len(xs) > 0 { quantile(xs, 0.5) }

fn lowest(xs: [float]) -> float requires len(xs) > 0 { var m = xs[0] or 0.0; for x in xs { if x < m { m = x } }; m }
fn highest(xs: [float]) -> float requires len(xs) > 0 { var m = xs[0] or 0.0; for x in xs { if x > m { m = x } }; m }

struct Line { slope: float, start: float, r: float }

# The straight line closest to the points (least squares): y = slope * x + start. `r` is the
# correlation, from -1.0 to 1.0. Fails when every x is the same.
fn fit(xs: [float], ys: [float]) -> Line <fails> requires len(xs) == len(ys) && len(xs) > 1 {
  let mx = mean(xs)
  let my = mean(ys)
  var xx = 0.0
  var yy = 0.0
  var xy = 0.0
  for i in 0..len(xs) {
    let dx = xs[i] - mx
    let dy = ys[i] - my
    xx += dx * dx
    yy += dy * dy
    xy += dx * dy
  }
  if xx == 0.0 { fail }
  let slope = xy / xx
  Line { slope: slope, start: my - slope * mx, r: if yy == 0.0 { 0.0 } else { xy / (sqrt(xx) * sqrt(yy)) } }
}

# How many of xs fall in each of `bins` equal steps from lo to hi. The last step includes hi;
# anything outside isn't counted.
fn histogram(xs: [float], lo: float, hi: float, bins: int) -> [int]
    requires lo < hi && hi - lo <= 1e300 && bins > 0 && bins <= 1000000000
    ensures len(result) == bins {
  let counts = array(bins, 0)
  for i in 0..len(xs)
      invariant len(counts) == bins && forall j in 0..bins: 0 <= counts[j] && counts[j] <= i {
    let x = xs[i] or lo
    if x >= lo && x <= hi {
      var k = floor((x - lo) / (hi - lo) * float(bins))
      if k >= bins { k = bins - 1 }
      try { counts[k] += 1 } else { }
    }
  }
  counts
}
