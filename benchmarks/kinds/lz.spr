# Packs two million bytes by pointing back at what was there before (LZ77), and unpacks them again.
fn pack(b: bytes) -> [int] <fails> {
  let heads: [int] = array(65536, -1)
  let out: [int] = []
  let n = len(b)
  var i = 0
  while i < n {
    var best = 0
    if i + 3 < n {
      let h = ((b[i] * 2654435 + b[i + 1] * 40503 + b[i + 2] * 257) >> 6) & 65535
      let at = heads[h]
      heads[h] = i
      if at >= 0 {
        while i + best < n && best < 255 && (b[at + best] or 0) == (b[i + best] or 0) { best += 1 }
        if best >= 4 { push(out, 256 + best); push(out, i - at) }
      }
    }
    if best < 4 { push(out, b[i]); i += 1 } else { i += best }
  }
  out
}
fn unpack(p: [int], n: int) -> bytes <fails> {
  let out = new_bytes(n)
  var o = 0
  var i = 0
  while i < len(p) {
    let x = p[i]
    if x < 256 { out[o] = x; o += 1; i += 1 } else {
      let back = p[i + 1]
      for k in 0..x - 256 { out[o + k] = out[o + k - back] }
      o += x - 256
      i += 2
    }
  }
  out
}
fn run(n: int, rounds: int) -> int {
  let b = new_bytes(n)
  var s = 7
  var sum = 0
  try {
    for i in 0..n { s = (s * 16807) % 2147483647; b[i] = if i > 1000 && s % 16 != 0 { b[i - 1 - s % 3 * 300] } else { s % 251 } }
    for r in 0..rounds {
      b[r] = r
      let p = pack(b)
      let u = unpack(p, n)
      sum += len(p) + u[n - 1 - r]
    }
  } else { return -1 }
  sum
}
print(run(2000000, 8))
