# A big text with rows of fields (csv): written, then taken apart and added up.
fn write(rows: int) -> str {
  let out: [str] = []
  var s = 7
  for i in 0..rows {
    s = (s * 16807) % 2147483647
    push(out, "item" + str(s % 500) + "," + str(s % 1000) + "," + str(i) + ",note " + str(i % 13))
  }
  join(out, "\n")
}
fn read(text: str) -> int {
  let sums: map[int] = dict()
  var total = 0
  for line in split(text, "\n") {
    let f = split(line, ",")
    let name = f[0] or ""
    let n = to_int(f[1] or "0") or 0
    sums[name] = (sums[name] or 0) + n
    total += (to_int(f[2] or "0") or 0) % 10
  }
  var best = 0
  for k in sums { best = max(best, sums[k] or 0) }
  total * 1000 + best % 1000 + len(sums)
}
print(read(write(300000)))
