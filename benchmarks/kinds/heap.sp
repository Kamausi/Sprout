# The shortest ways through a grid (Dijkstra), with a heap in two lists.
fn put(hk: [int], hv: [int], k: int, v: int) {
  push(hk, k)
  push(hv, v)
  var i = len(hk) - 1
  try {
    while i > 0 {
      let up = (i - 1) / 2
      if hk[up] <= hk[i] { break }
      let a = hk[up]; hk[up] = hk[i]; hk[i] = a
      let b = hv[up]; hv[up] = hv[i]; hv[i] = b
      i = up
    }
  } else { }
}
fn take(hk: [int], hv: [int]) {
  let k = pop(hk) or 0
  let v = pop(hv) or 0
  let n = len(hk)
  if n == 0 { return }
  try {
    hk[0] = k
    hv[0] = v
    var i = 0
    while true {
      var c = 2 * i + 1
      if c >= n { break }
      if c + 1 < n && hk[c + 1] < hk[c] { c += 1 }
      if hk[i] <= hk[c] { break }
      let a = hk[c]; hk[c] = hk[i]; hk[i] = a
      let b = hv[c]; hv[c] = hv[i]; hv[i] = b
      i = c
    }
  } else { }
}
fn run(w: int) -> int {
  let cost: [int] = []
  var s = 7
  for i in 0..w * w { s = (s * 16807) % 2147483647; push(cost, s % 9 + 1) }
  let dist: [int] = array(w * w, 1000000000)
  let hk: [int] = []
  let hv: [int] = []
  try { dist[0] = 0 } else { }
  put(hk, hv, 0, 0)
  while len(hk) > 0 {
    let d = hk[0] or 0
    let at = hv[0] or 0
    take(hk, hv)
    if d > (dist[at] or 0) { continue }
    let x = at % w or 0
    for dir in 0..4 {
      let to = if dir == 0 { at - w } else if dir == 1 { at + w } else if dir == 2 { if x > 0 { at - 1 } else { -1 } } else { if x < w - 1 { at + 1 } else { -1 } }
      if to >= 0 && to < w * w {
        let nd = d + (cost[to] or 0)
        if nd < (dist[to] or 0) { try { dist[to] = nd } else { }; put(hk, hv, nd, to) }
      }
    }
  }
  var t = 0
  for d in dist { t = (t + d) % 1000000007 }
  t
}
print(run(700))
