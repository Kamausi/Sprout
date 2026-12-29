# The fast Fourier transform of 2^18 numbers, there and back, five times.
fn fft(re: [float], im: [float], cs: [float], sn: [float], way: float) <fails> {
  let n = len(re)
  var j = 0
  for i in 1..n {
    var bit = n / 2
    while (j & bit) != 0 { j = j ^ bit; bit = bit / 2 }
    j = j ^ bit
    if i < j {
      let a = re[i]; re[i] = re[j]; re[j] = a
      let b = im[i]; im[i] = im[j]; im[j] = b
    }
  }
  var size = 2
  while size <= n {
    let half = size / 2
    let step = n / size
    var at = 0
    while at < n {
      for k in 0..half {
        let c = cs[k * step]
        let s = sn[k * step] * way
        let p = at + k
        let q = p + half
        let x = re[q] * c - im[q] * s
        let y = re[q] * s + im[q] * c
        re[q] = re[p] - x
        im[q] = im[p] - y
        re[p] = re[p] + x
        im[p] = im[p] + y
      }
      at += size
    }
    size = size * 2
  }
}
fn run(n: int, rounds: int) -> float {
  let re: [float] = []
  let im = array(n, 0.0)
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; push(re, float(s % 1000) / 1000.0) }
  let cs: [float] = []
  let sn: [float] = []
  for i in 0..n / 2 { let a = -2.0 * PI * float(i) / float(n); push(cs, cos(a)); push(sn, sin(a)) }
  try {
    for r in 0..rounds {
      fft(re, im, cs, sn, 1.0)
      fft(re, im, cs, sn, -1.0)
      for i in 0..n { re[i] = re[i] / float(n); im[i] = im[i] / float(n) }
    }
  } else { return -1.0 }
  var sum = 0.0
  for x in re { sum += x }
  sum
}
print(round(run(262144, 5) * 1000.0))
