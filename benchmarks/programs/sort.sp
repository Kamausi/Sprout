# Sort 3 million pseudo-random ints with the language's own sort.
fn run(n: int) -> int <fails> {
  var a = array(n, 0)
  var seed = 42
  for i in 0..n { seed = (seed * 16807) % 2147483647; a[i] = seed }
  sort(a)
  var check = 0
  for i in 0..n { if i % 1000 == 0 { check = (check + a[i]) % 1000000007 } }
  for i in 1..n { if a[i - 1] > a[i] { fail } }
  check
}
print(run(3000000) or -1)
