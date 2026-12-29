# Bytes to base64 and back, forty times.
fn encode(b: bytes, letters: bytes) -> bytes <fails> {
  let n = len(b)
  let out = new_bytes((n + 2) / 3 * 4)
  var o = 0
  var i = 0
  while i + 2 < n {
    let v = b[i] * 65536 + b[i + 1] * 256 + b[i + 2]
    out[o] = letters[v / 262144]
    out[o + 1] = letters[(v / 4096) % 64]
    out[o + 2] = letters[(v / 64) % 64]
    out[o + 3] = letters[v % 64]
    i += 3
    o += 4
  }
  out
}
fn decode(b: bytes, back: [int]) -> bytes <fails> {
  let n = len(b)
  let out = new_bytes(n / 4 * 3)
  var o = 0
  var i = 0
  while i + 3 < n {
    let v = back[b[i]] * 262144 + back[b[i + 1]] * 4096 + back[b[i + 2]] * 64 + back[b[i + 3]]
    out[o] = v / 65536
    out[o + 1] = (v / 256) % 256
    out[o + 2] = v % 256
    i += 4
    o += 3
  }
  out
}
fn run(n: int, rounds: int) -> int {
  let letters = bytes_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")
  let back: [int] = array(256, 0)
  try { for i in 0..64 { back[letters[i]] = i } } else { }
  var b = new_bytes(n)
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; try { b[i] = s % 256 } else { } }
  var sum = 0
  try { for r in 0..rounds { b = decode(encode(b, letters), back); sum += b[r] } } else { return -1 }
  for x in b { sum += x }
  sum
}
print(run(1500000, 40))
