# A byte keeps the lowest 8 bits of whatever number it gets, however large that is.
fn power(n: int) -> int {
  var x = 1
  for i in 0..n { x = x * 2 }
  x
}
fn show(b: bytes) {
  var all = ""
  for x in b { all += str(x) + " " }
  print(trim(all))
}
let b = new_bytes(6)
try {
  b[0] = 300
  b[1] = -1
  b[2] = power(60) + 7
  b[3] = -power(62) - 1
  b[4] = 200
  b[4] += 100
  b[5] = 9007199254740993
  b[5] += power(61)
} else { print("out of range") }
show(b)
show(bytes_from([power(61) + 5, 256, -2, 9007199254740995]))

# what a failure puts back is what was there
try {
  b[2] = power(55) + 9
  show(b)
  fail
} else { show(b) }
