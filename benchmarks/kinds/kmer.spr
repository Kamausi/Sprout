# Which eight letters in a row are the most common in a strand of a million?
fn run(n: int, k: int) -> int {
  let parts: [str] = []
  var s = 7
  let letters = ["A", "C", "G", "T"]
  for i in 0..n { s = (s * 16807) % 2147483647; push(parts, letters[s % 1000 * (s % 997) % 4] or "A") }
  let dna = join(parts, "")
  let counts: map[int] = dict()
  for i in 0..n - k + 1 {
    let part = slice(dna, i, i + k) or ""
    counts[part] = (counts[part] or 0) + 1
  }
  var best = 0
  for w in keys(counts) { best = max(best, counts[w] or 0) }
  best * 100000 + len(counts)
}
print(run(1000000, 8))
