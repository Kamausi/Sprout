# Strings and maps that stay in WebAssembly's memory, and loops that give back what a round took.
# Each of these goes wrong if one of the rules that makes that safe is left out.
struct Note { title: str, tags: [str] }

# a long string is put together when it's first read: here, inside a loop that gives memory back
fn read_late() -> str {
  var s = ""
  for i in 0..400 { s = s + str(i % 10) }
  var n = 0
  for i in 0..9 { if s[i] == "3" { n += 1 }; let w = "over" + str(i) + "written"; n += len(w) }
  slice(s, 0, 12) or "gone"
}

# the outer round stores a string in an older list; the inner loop must not make it forget that
fn inner(kind: int) -> str {
  let xs: [str] = []
  for i in 0..4 {
    push(xs, "kept" + str(i))
    if kind == 0 { for j in 0..3 { let q = "b" + str(j); if len(q) > 5 { push(xs, q) } } }
    if kind == 1 { for j in 0..3 { let q = "b" + str(j); if q == "b1" { break } } }
    if kind == 2 { try { for j in 0..3 { let q = "b" + str(j); if q == "b1" { fail } } } else { push(xs, "f") } }
    if kind == 3 { let l = early("abc" + str(i)); if l > 9 { push(xs, "no") } }
    if kind == 4 { for c in "xyz" { let q = c + str(i); if q == "y1" { continue }; if len(q) > 5 { push(xs, q) } } }
  }
  join(xs, " ")
}
fn early(s: str) -> int { for c in s { let q = c + "!"; if q == "b!" { return len(q) } }; 0 }

fn undo() -> str {
  var m: map[int] = dict()
  var log = ""
  m["a"] = 1
  try { m["b"] = 2; m["a"] = 5; fail } else { log = log + str(has(m, "b")) + str(m["a"] or 0) }
  try { for i in 0..20 { m["k" + str(i)] = i }; fail } else { log = log + str(has(m, "k3")) + str(len(m)) }
  try { remove(m, "a"); fail } else { log = log + str(has(m, "a")) + str(len(m)) }
  try { remove(m, "a"); m["a"] = 7; m["c"] = 8; fail } else { for k in m { log = log + k + str(m[k] or 0) } }
  m["c"] = 9
  for k in m { log = log + k + str(m[k] or 0) }
  log
}

# keys that come and go while the map is walked
fn walk() -> str {
  var m: map[int] = dict()
  var out = ""
  for i in 0..6 { m["k" + str(i)] = i }
  for k in m {
    out = out + k + " "
    remove(m, "k1"); remove(m, "k3"); remove(m, k)
    if len(k) < 3 { for i in 0..5 { m[k + str(i)] = i } }
    if len(out) > 300 { break }
  }
  out + str(len(m))
}

# working out the new value changes the very entry it's for
fn itself() -> str {
  var m: map[int] = dict()
  m["a"] = 1; m["b"] = 2
  m["a"] = if len(m) == 2 { remove(m, "a"); (m["a"] or 40) + 2 } else { 0 }
  m["a"] = (m["a"] or 7) + (if len(m) == 2 { remove(m, "a"); 1 } else { 0 })
  m["b"] = (m["b"] or 7) * 10 + (if len(m) == 2 { for i in 0..9 { m["y" + str(i)] = i }; 1 } else { 0 })
  m["b"] = if len(m) == 11 { for i in 0..9 { m["x" + str(i)] = i }; (m["b"] or 0) + 10 } else { 0 }
  var out = ""
  for k in m { out = out + k + str(m[k] or 0) + " " }
  out
}

# the undo log outgrows its room within a round
fn long_undo(n: int) -> int {
  let xs: [int] = []
  let keep: [str] = []
  for i in 0..n { push(xs, i) }
  for r in 0..3 {
    let w = "round" + str(r)
    try { for i in 0..n { xs[i] = xs[i] + len(w) }; if r == 1 { fail } } else { push(keep, w) }
    let v = "after" + str(r)
    if len(v) > 60 { push(keep, v) }
  }
  var t = len(keep[0] or "")
  for x in xs { t += x }
  t
}

# strings of every length, up to where the memory ends
fn ends(n: int) -> int {
  let xs: [str] = []
  let base = "abcdefghijklmnopqrstuvwxyz"
  for i in 0..n { let a = slice(base, 0, i % 23) or ""; push(xs, a + "é" + a) }
  var t = 0
  for i in 0..n { if xs[i] == (slice(base, 0, i % 23) or "") + "é" + (slice(base, 0, i % 23) or "") { t += 1 } }
  t
}

fn change(n: inout Note, s: str) { n.title = n.title + s; push(n.tags, s) }
fn notes() -> [Note] {
  let all: [Note] = []
  for i in 0..3 { var n = Note { title: "n" + str(i), tags: [] }; for c in "é😀" { change(&n, c + str(i)) }; push(all, n) }
  all
}

print(read_late())
for k in 0..5 { print(inner(k)) }
print(undo())
print(walk())
print(itself())
print(long_undo(200000))
print(ends(60000))
print(notes())

# a removal that's undone puts the key back where it was, also under a loop that walks over the map
fn put_back() -> str {
  var m: map[int] = dict()
  var out = ""
  for i in 0..5 { m["k" + str(i)] = i }
  try { remove(m, "k1"); remove(m, "k3"); m["k1"] = 9; m["new"] = 1; fail } else { }
  for k in m { out = out + k + str(m[k] or 0) + " " }
  for k in m {
    out = out + k + " "
    try { remove(m, "k1"); if k == "k1" { fail } } else { }
    try { remove(m, k); remove(m, "k2"); remove(m, "k0"); m["n"] = 1; fail } else { }
  }
  for k in m { out = out + k + " " }
  for k in m { out = out + k + " "; remove(m, k); try { remove(m, "k3"); remove(m, "k4"); fail } else { } }
  out + str(len(m))
}
# built-in functions that fail count as failures too
fn unsure(s: str) -> str {
  let xs = ["a"]
  try { xs[0] = "b"; push(xs, str(to_int(s))) } else { }
  try { xs[0] = "c"; push(xs, str(code(s))) } else { }
  try { xs[0] = "d"; push(xs, str(find(s, "z"))) } else { }
  try { xs[0] = "e"; push(xs, slice(s, 3, 9)) } else { }
  try { xs[0] = "f"; push(xs, s[0]) } else { }
  join(xs, ",")
}
print(unsure(""), unsure("12"))
print(put_back())

# the oldest key makes room for a new one: the removed ones may not pile up
fn oldest(n: int) -> int {
  var m: map[int] = dict()
  var t = 0
  for i in 0..n {
    m["k" + str(i)] = i
    if len(m) > 5 { for k in m { t += m[k] or 0; remove(m, k); break } }
    if i % 3 == 0 { try { for k in m { remove(m, k); if len(k) > 2 { fail } } } else { t += 1 } }
  }
  t + len(m)
}
print(oldest(200000))
