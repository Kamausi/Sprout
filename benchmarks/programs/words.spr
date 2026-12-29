# Word frequencies: strings and a hash map.
fn run(n: int) -> int {
  let vocab = split("time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact", " ")
  var counts: map[int] = dict()
  var seed = 7
  for i in 0..n {
    seed = (seed * 16807) % 2147483647
    let w = (vocab[seed % len(vocab)] or "") + str(seed % 97)
    counts[w] = (counts[w] or 0) + 1
  }
  var best = 0
  for k in counts { if (counts[k] or 0) > best { best = counts[k] or 0 } }
  len(counts) * 100000 + best
}
print(run(2000000))
