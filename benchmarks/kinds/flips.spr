# Every order of ten numbers: how often must the front be turned round until a 1 is first? (fannkuch)
fn run(n: int) -> int {
  let p: [int] = []
  let q: [int] = array(n, 0)
  let count: [int] = array(n, 0)
  for i in 0..n { push(p, i) }
  var most = 0
  var check = 0
  var r = n
  var round = 0
  try {
    while true {
      while r != 1 { count[r - 1] = r; r -= 1 }
      for i in 0..n { q[i] = p[i] }
      var flips = 0
      var k = q[0]
      while k != 0 {
        var i = 0
        var j = k
        while i < j { let t = q[i]; q[i] = q[j]; q[j] = t; i += 1; j -= 1 }
        flips += 1
        k = q[0]
      }
      if flips > most { most = flips }
      if round % 2 == 0 { check += flips } else { check -= flips }
      while true {
        if r == n { return check * 100 + most }
        let first = p[0]
        for i in 0..r { p[i] = p[i + 1] }
        p[r] = first
        count[r] -= 1
        if count[r] > 0 { break }
        r += 1
      }
      round += 1
    }
  } else { return -1 }
  0
}
print(run(10))
