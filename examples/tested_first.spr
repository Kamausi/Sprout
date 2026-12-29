# A `try` that writes in several places has to put all of it back when it fails halfway. Where a test beforehand can tell that every
# place it needs is there, a copy of it runs that keeps no notes at all. Either way it does exactly the same.

# A queue that hands out the smallest key first: a heap in two lists
fn put(keys: [int], jobs: [str], key: int, job: str) {
  push(keys, key)
  push(jobs, job)
  var i = len(keys) - 1
  try {
    while i > 0 {
      let up = (i - 1) / 2
      if keys[up] <= keys[i] { break }
      let k = keys[up]; keys[up] = keys[i]; keys[i] = k
      let j = jobs[up]; jobs[up] = jobs[i]; jobs[i] = j
      i = up
    }
  } else { print("never") }
}
fn take(keys: [int], jobs: [str]) -> str {
  if len(keys) == 0 { return "nothing" }
  let first = jobs[0] or "?"
  let k = pop(keys) or 0
  let j = pop(jobs) or "?"
  let n = len(keys)
  if n == 0 { return first }
  try {
    keys[0] = k
    jobs[0] = j
    var i = 0
    while true {
      var c = 2 * i + 1
      if c >= n { break }
      if c + 1 < n && keys[c + 1] < keys[c] { c += 1 }
      if keys[i] <= keys[c] { break }
      let a = keys[c]; keys[c] = keys[i]; keys[i] = a
      let b = jobs[c]; jobs[c] = jobs[i]; jobs[i] = b
      i = c
    }
  } else { return "never" }
  first
}
let keys: [int] = []
let jobs: [str] = []
for x in split("walk eat sleep read write think sing cook", " ") { put(keys, jobs, len(x) * 10 + len(keys) % 3, x) }
print(keys, jobs)
for _ in 0..9 { print(take(keys, jobs)) }

# The second list is shorter than the first one says: halfway, this fails, and nothing has changed
struct Spot { x: int, name: str }
fn swap(spots: [Spot], names: [str], i: int, j: int) -> bool {
  try {
    let s = spots[i]; spots[i] = spots[j]; spots[j] = s
    let n = names[i]; names[i] = names[j]; names[j] = n
    true
  } else { false }
}
let spots = [Spot { x: 1, name: "one" }, Spot { x: 2, name: "two" }, Spot { x: 3, name: "three, a longer one" }]
let names = ["a", "b, which is longer than most"]
print(swap(spots, names, 0, 1), spots, names)
print(swap(spots, names, 0, 2), spots, names)
print(swap(spots, names, -1, 0), swap(spots, names, 0, 3), spots, names)

# What a number is when the `try` begins, not what it becomes in it
fn fill(xs: [int], from: int) -> int {
  var i = from
  try { xs[i] = 1; i += 1; xs[i] = 2; i += 1; xs[i] = 3; i } else { i * 100 }
}
let xs = [0, 0, 0, 0]
print(fill(xs, 1), xs, fill(xs, 2), fill(xs, -1), fill(xs, 9), xs)

# Two of these at once: the inner one fails and puts back what it wrote, the outer one goes on
fn nested(xs: [int], ys: [int], i: int) -> str {
  var r = ""
  for k in 0..3 {
    try {
      xs[k] = 7
      try { ys[0] = k; ys[i + k] = 8; r += "y" } else { r += "-" }
      xs[k + 1] = 9
      r += "x"
    } else { r += "!" }
  }
  r
}
let ys = [0, 0]
print(nested(xs, ys, 0), xs, ys, nested([1, 2], ys, 1), ys)
