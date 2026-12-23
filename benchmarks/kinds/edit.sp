# How many changes turn one long word into another: a table of whole numbers, row by row.
fn word(n: int, seed: int) -> [int] { let out: [int] = []; var s = seed; for i in 0..n { s = (s * 16807) % 2147483647; push(out, s % 4) }; out }
fn distance(a: [int], b: [int]) -> int {
  let m = len(b)
  var prev: [int] = []
  for j in 0..m + 1 { push(prev, j) }
  var cur = array(m + 1, 0)
  for i in 0..len(a) {
    try {
      cur[0] = i + 1
      for j in 0..m {
        let change = prev[j] + (if a[i] == b[j] { 0 } else { 1 })
        cur[j + 1] = min(min(prev[j + 1] + 1, cur[j] + 1), change)
      }
    } else { return -1 }
    let t = prev
    prev = cur
    cur = t
  }
  prev[m] or -1
}
print(distance(word(6000, 7), word(6000, 11)))
