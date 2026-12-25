# Sorts 600,000 records by a number in them, by merging, and keeps equal ones in order.
struct Item { key: int, at: int, weight: float }
fn run(n: int) -> int {
  var a: [Item] = []
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; push(a, Item { key: s % 100000, at: i, weight: float(s % 10) }) }
  var b: [Item] = array(n, Item { key: 0, at: 0, weight: 0.0 })
  var width = 1
  try {
    while width < n {
      var lo = 0
      while lo < n {
        let mid = min(lo + width, n)
        let hi = min(lo + 2 * width, n)
        var i = lo
        var j = mid
        for k in lo..hi {
          if i < mid && (j >= hi || a[i].key <= a[j].key) { b[k] = a[i]; i += 1 } else { b[k] = a[j]; j += 1 }
        }
        lo += 2 * width
      }
      let t = a; a = b; b = t
      width = width * 2
    }
  } else { return -1 }
  var sum = 0
  for i in 0..n { sum = (sum * 31 + (a[i].at or 0)) % 1000003 }
  sum
}
print(run(600000))
