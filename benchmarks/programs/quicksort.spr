# Quicksort of 3 million pseudo-random ints: recursion and array swaps.
fn qsort(a: [int], lo: int, hi: int) <fails> {
  var l = lo
  var h = hi
  while l < h {
    let p = a[(l + h) / 2]
    var i = l
    var j = h
    while i <= j {
      while (a[i] or p) < p { i += 1 }
      while (a[j] or p) > p { j -= 1 }
      if i <= j { let t = a[i]; a[i] = a[j]; a[j] = t; i += 1; j -= 1 }
    }
    if j - l < h - i { qsort(a, l, j); l = i } else { qsort(a, i, h); h = j }
  }
}
fn run(n: int) -> int <fails> {
  var a = array(n, 0)
  var seed = 42
  for i in 0..n { seed = (seed * 16807) % 2147483647; a[i] = seed }
  qsort(a, 0, n - 1)
  var check = 0
  for i in 0..n { if i % 1000 == 0 { check = (check + a[i]) % 1000000007 } }
  for i in 1..n { if a[i - 1] > a[i] { fail } }
  check
}
print(run(3000000) or -1)
