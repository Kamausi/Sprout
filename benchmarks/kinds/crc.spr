# CRC-32 of a hundred million bytes, with a table.
fn table() -> [int] {
  let t: [int] = []
  for n in 0..256 {
    var c = n
    for k in 0..8 { c = if (c & 1) == 1 { ((c >> 1) & 2147483647) ^ -306674912 } else { (c >> 1) & 2147483647 } }
    push(t, c)
  }
  t
}
fn crc(b: bytes, t: [int]) -> int {
  var c = -1
  for i in 0..len(b) { c = (t[(c ^ (b[i] or 0)) & 255] or 0) ^ ((c >> 8) & 16777215) }
  c ^ -1
}
fn run(n: int, rounds: int) -> int {
  let b = new_bytes(n)
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; try { b[i] = s & 255 } else { } }
  let t = table()
  var x = 0
  for r in 0..rounds { try { b[r] = r & 255 } else { }; x = x ^ crc(b, t) }
  x
}
print(run(1000000, 100))
