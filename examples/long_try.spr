# A `try` can go on for as long as it likes. What it needs for putting everything back has to do with how much there is to put back,
# not with how often it was changed: a million writes to a list of a hundred numbers take room for a hundred numbers.
struct Shop { name: str, stock: [int], sold: int }
var visits = 0
fn visit(k: int) { visits = (visits + k) % 1000003 }

# Every kind of place is written to, again and again, also by functions and in a `try` of its own. Then it fails, or not.
fn busy(xs: [int], names: [str], shops: [Shop], seen: map[int], data: bytes, rounds: int, fails: bool) -> int {
  var t = 0
  var last = "none"
  try {
    for r in 0..rounds {
      xs[r * 7 % len(xs)] += r
      if r % 3 == 0 { push(xs, r) } else if r % 3 == 1 { pop(xs) }
      names[r % len(names)] = "name " + str(r % 100)
      shops[r % len(shops)].sold += r
      shops[r % len(shops)].stock[r % 2] = r
      try { shops[0].name = names[r % 2]; seen["bad"] = r; xs[0] = -1; if r % 2 == 0 { fail } } else { t += 1 }
      seen["k" + str(r)] = r
      if r > 9 { remove(seen, "k" + str(r - 10)) }
      seen["often"] = (seen["often"] or 0) + 1
      data[r % 50] = r % 256
      visit(r)
      last = names[r % len(names)]
      t = (t + xs[r % len(xs)]) % 1000003
      if r % 1000 == 999 { sort(xs); shops[1] = Shop { name: last, stock: [r, r, r], sold: 0 } }
    }
    if fails { fail }
  } else { print("it failed, after", rounds, "rounds:", t, last); return -1 }
  print("it went well:", last)
  t
}

fn show(xs: [int], names: [str], shops: [Shop], seen: map[int], data: bytes) {
  var sum = 0
  for i in 0..len(data) { sum += (data[i] or 0) * (i + 1) }
  print(len(xs), xs[0] or 0, xs[len(xs) - 1] or 0, names, shops, keys(seen), values(seen), sum, visits)
}

let xs = array(100, 1)
let names = ["ann", "bob", "cid"]
let shops = [Shop { name: "corner", stock: [1, 2], sold: 0 }, Shop { name: "market", stock: [3, 4, 5], sold: 7 }]
let seen: map[int] = dict()
seen["first"] = 1
seen["often"] = 5
let data = bytes_of(repeat("a", 60))
show(xs, names, shops, seen, data)
print(busy(xs, names, shops, seen, data, 20, true))
show(xs, names, shops, seen, data)
print(busy(xs, names, shops, seen, data, 20000, true))
show(xs, names, shops, seen, data)
print(busy(xs, names, shops, seen, data, 20000, false))
show(xs, names, shops, seen, data)
print(busy(xs, names, shops, seen, data, 7000, true))
show(xs, names, shops, seen, data)

# Many lists, one after another
fn each(rows: [[int]], rounds: int) -> int {
  try { for k in 0..len(rows) { for r in 0..rounds { rows[k][r % 10] += r } }; fail } else { return len(rows) }
  0
}
let rows: [[int]] = []
for i in 0..30 { push(rows, array(10, i)) }
print(each(rows, 3000), rows[0] or [], rows[29] or [])

# A million rounds
fn long(xs: [int], m: map[int], n: int) -> int {
  var j = 0
  try { for r in 0..n { j = (j * 31 + 7) % len(xs); xs[j] = (xs[j] + r) % 1000003; m["n"] = xs[j]; visit(1) }; if xs[0] >= 0 { fail } } else { return j }
  0
}
let few: map[int] = dict()
print(long(xs, few, 1000000), xs[7] or 0, len(few), visits)

# A slice of bytes is a window on them: what's written through it is put back too, however often
fn windows(data: bytes, rounds: int) -> int {
  try { let part = slice(data, 5, 45); for r in 0..rounds { part[r % 40] = r % 200; data[r % 60] = r % 100; part[3] = r % 7 }; fail } else { return len(data) }
  0
}
let raw = bytes_of("some bytes, sixty of them, changed directly and through a sl")
print(windows(raw, 10), windows(raw, 50000), text(raw))
