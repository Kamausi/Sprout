# SHA-256 of eight million bytes, by hand: whole numbers of 32 bits turned and mixed.
fn turn(x: int, k: int) -> int { ((x >> k) & ((1 << (32 - k)) - 1)) | (x << (32 - k)) }
fn run(blocks: int) -> int {
  let k: [int] = []
  var p = 2
  while len(k) < 64 {
    var prime = true
    var d = 2
    while d * d <= p { if (p % d or 0) == 0 { prime = false; break }; d += 1 }
    if prime { let r = pow(float(p), 1.0 / 3.0); push(k, floor((r - float(floor(r))) * 4294967296.0) & -1) }
    p += 1
  }
  var h = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]
  let w: [int] = array(64, 0)
  var s = 7
  try {
    for b in 0..blocks {
      for i in 0..16 { s = (s * 16807) % 2147483647; w[i] = s }
      for i in 16..64 {
        let x = w[i - 15]
        let y = w[i - 2]
        let s0 = turn(x, 7) ^ turn(x, 18) ^ ((x >> 3) & 536870911)
        let s1 = turn(y, 17) ^ turn(y, 19) ^ ((y >> 10) & 4194303)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & -1
      }
      var a = h[0]; var bb = h[1]; var c = h[2]; var d = h[3]; var e = h[4]; var f = h[5]; var g = h[6]; var hh = h[7]
      for i in 0..64 {
        let s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)
        let ch = (e & f) ^ ((e ^ -1) & g)
        let t1 = hh + s1 + ch + k[i] + w[i]
        let s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)
        let maj = (a & bb) ^ (a & c) ^ (bb & c)
        hh = g; g = f; f = e; e = (d + t1) & -1
        d = c; c = bb; bb = a; a = (t1 + s0 + maj) & -1
      }
      h[0] = (h[0] + a) & -1; h[1] = (h[1] + bb) & -1; h[2] = (h[2] + c) & -1; h[3] = (h[3] + d) & -1
      h[4] = (h[4] + e) & -1; h[5] = (h[5] + f) & -1; h[6] = (h[6] + g) & -1; h[7] = (h[7] + hh) & -1
    }
  } else { return -1 }
  ((h[0] or 0) & 65535) * 65536 + ((h[7] or 0) & 65535)
}
print(run(125000))
