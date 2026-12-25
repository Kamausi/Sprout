# Which of a million islands hang together? Two million bridges, one after the other.
fn find_root(up: [int], x: int) -> int <fails> {
  var at = x
  while (up[at] or at) != at {
    up[at] = up[up[at]]
    at = up[at]
  }
  at
}
fn run(n: int, bridges: int) -> int {
  let up: [int] = []
  for i in 0..n { push(up, i) }
  let size: [int] = array(n, 1)
  var groups = n
  var s = 7
  try {
    for b in 0..bridges {
      s = (s * 16807) % 2147483647
      let a = find_root(up, s % n)
      s = (s * 16807) % 2147483647
      let c = find_root(up, s % n)
      if a != c {
        if size[a] < size[c] { up[a] = c; size[c] = size[c] + size[a] } else { up[c] = a; size[a] = size[a] + size[c] }
        groups -= 1
      }
    }
  } else { return -1 }
  groups
}
print(run(1000000, 2000000))
