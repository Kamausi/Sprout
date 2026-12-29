# A search tree: random numbers put in one by one, then looked for. Pieces in lists, linked by their numbers.
struct Node { key: int, left: int, right: int }
fn insert(ns: [Node], key: int) {
  if len(ns) == 0 { push(ns, Node { key: key, left: -1, right: -1 }); return }
  var at = 0
  while true {
    if let n = ns[at] {
      if key == n.key { return }
      let next = if key < n.key { n.left } else { n.right }
      if next < 0 {
        push(ns, Node { key: key, left: -1, right: -1 })
        try { if key < n.key { ns[at].left = len(ns) - 1 } else { ns[at].right = len(ns) - 1 } } else { }
        return
      }
      at = next
    } else { return }
  }
}
fn has(ns: [Node], key: int) -> int {
  var at = 0
  var steps = 0
  while at >= 0 {
    if let n = ns[at] {
      steps += 1
      if key == n.key { return steps }
      at = if key < n.key { n.left } else { n.right }
    } else { return 0 }
  }
  0
}
fn run(n: int) -> int {
  let ns: [Node] = []
  var seed = 7
  for i in 0..n { seed = (seed * 16807) % 2147483647; insert(ns, seed % 1000000) }
  var total = 0
  for k in 0..1000000 { total += has(ns, k) }
  total + len(ns)
}
print(run(200000))
