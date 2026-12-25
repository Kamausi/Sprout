# Reads four million letters of a page of sums, piece by piece, and works them out: "12+3*(4+55)-6;".
struct Reader { at: int }
fn number(b: bytes, r: inout Reader) -> int <fails> {
  var n = 0
  while (b[r.at] or 0) >= 48 && (b[r.at] or 0) <= 57 { n = n * 10 + b[r.at] - 48; r.at += 1 }
  n
}
fn factor(b: bytes, r: inout Reader) -> int <fails> {
  if b[r.at] == 40 { r.at += 1; let v = sum(b, &r); r.at += 1; return v }
  number(b, &r)
}
fn term(b: bytes, r: inout Reader) -> int <fails> {
  var v = factor(b, &r)
  while (b[r.at] or 0) == 42 { r.at += 1; v = v * factor(b, &r) % 1000003 }
  v
}
fn sum(b: bytes, r: inout Reader) -> int <fails> {
  var v = term(b, &r)
  while (b[r.at] or 0) == 43 || (b[r.at] or 0) == 45 {
    let plus = b[r.at] == 43
    r.at += 1
    let w = term(b, &r)
    v = if plus { v + w } else { v - w }
  }
  v
}
fn run(lines: int, rounds: int) -> int {
  let parts: [str] = []
  var s = 7
  for i in 0..lines { s = (s * 16807) % 2147483647; push(parts, str(s % 100) + "+" + str(s % 17) + "*(" + str(s % 1000) + "-" + str(s % 31) + ")-" + str(s % 5) + ";") }
  let b = bytes_of(join(parts, ""))
  var total = 0
  try {
    for q in 0..rounds {
      var r = Reader { at: 0 }
      while r.at < len(b) { total = (total + sum(b, &r)) % 1000000007; r.at += 1 }
    }
  } else { return -1 }
  total
}
print(run(200000, 10))
