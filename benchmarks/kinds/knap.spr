# What's the most valuable that fits into a bag? 400 things, a bag for 100,000.
fn run(things: int, room: int) -> int {
  let best: [int] = array(room + 1, 0)
  var s = 7
  for t in 0..things {
    s = (s * 16807) % 2147483647
    let w = 100 + s % 900
    s = (s * 16807) % 2147483647
    let v = 1 + s % 1000
    try {
      for q in 0..room - w + 1 {
        let j = room - q
        best[j] = max(best[j], best[j - w] + v)
      }
    } else { return -1 }
  }
  best[room] or 0
}
print(run(400, 100000))
