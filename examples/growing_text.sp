# Text that grows: what's added goes behind what's there, instead of copying the whole text at every step.
# Each of these goes wrong if one of the rules that makes that safe is left out.
struct Doc { text: str, lines: int }
enum Note { None, Some(s: str, n: int), Two(a: str, b: str) }

fn end(s: str) -> str { str(len(s)) + ":" + (slice(s, max(0, len(s) - 4), len(s)) or "") }

# older versions keep their letters, and two texts can go on from the same one
fn versions() -> str {
  let kept: [str] = []
  var s = repeat("ab", 140)
  for i in 0..60 {
    s += str(i)
    if ends_with(s, "5") { push(kept, s) }
    if i % 20 == 11 {
      let other = s + "?"
      if ends_with(other, "!") { push(kept, "wrong") }
      s += "!"
      if ends_with(s, "!") { push(kept, other) }
    }
  }
  var out = end(s)
  for k in kept { out += " " + end(k) }
  out
}

# in a list, a struct, a map, a struct in a list, and in a struct that's handed over
fn write(d: inout Doc, s: str) { d.text += s; d.lines += len(d.text) % 3 }
fn places(n: int) -> str {
  let xs = ["", "x"]
  let docs = [Doc { text: "", lines: 0 }]
  let m: map[str] = dict()
  var d = Doc { text: "", lines: 0 }
  var seen = 0
  for i in 0..n {
    try {
      xs[0] += "a"
      if ends_with(xs[0], "a") { seen += 1 }
      docs[0].text += "b" + str(i % 10)
      docs[0].lines += len(docs[0].text) % 2
      m["k"] = (m["k"] or "") + "c"
      m["k"] += "d"
      if starts_with(m["k"], "cdc") { seen += 1 }
    } else { seen += 1000000 }
    write(&d, "e")
    let old = d
    write(&d, "f")
    if ends_with(old.text, "f") { seen += 1000000 }
  }
  try { end(xs[0]) + " " + end(docs[0].text) + " " + end(m["k"]) + " " + end(d.text) + " " + str(seen + docs[0].lines + d.lines) } else { "gone" }
}

# what's added can itself change the text it's added to
fn inside(n: int) -> str {
  var s = "s"
  s += { s = "x"; "y" }
  s += (if n > 2 { s } else { "n" })
  s = s + { s += "q"; s } + s
  match Note.Some(s, n) { None => { s += "none" }, Some(a, b) => { s += a; s += str(b); s += str(len(a)) }, Two(a, b) => { s += b } }
  let k = { s += "k"; s }
  k + "|" + s
}
var g = "g"
g += { g = "h"; g += "i"; g } + g

# failures: what was added goes, and what was there before is all still there
fn rounds(xs: [int], ys: [int], n: int) -> str {
  var r = ""
  for i in 0..n {
    try {
      xs[i] = xs[i] + ys[i]
      var s = "start of a longer text"
      s += str(xs[i])
      var t = 0
      for j in 0..n { t += xs[j] * ys[j]; ys[j] = ys[j] + 1 }
      s = s + "," + str(t)
      if xs[i] % 2 == 0 { fail }
      r += s
    } else { r += "!" }
  }
  r
}
fn undone(n: int) -> str {
  let xs = [repeat("-", 300)]
  let kept: [str] = []
  var bad = 0
  for i in 0..n {
    try {
      xs[0] += str(i % 10)
      if !ends_with(xs[0], str(i % 10)) { bad += 1000 }
      push(kept, xs[0])
      if i % 3 == 1 { fail }
      xs[0] += "."
    } else { bad += 1 }
    if ends_with(xs[0] or "", "1") { bad += 1000 }
  }
  var out = end(xs[0] or "") + " " + str(bad)
  for k in kept { out += " " + end(k) }
  out
}

# so many changes that the undo log records all memory between the two lists, where the text's letters are too
fn bump(xs: [int], i: int) <fails> { xs[i % 200] += 1 }
fn between(n: int) -> str <fails> {
  let xs = array(200, 0)
  var s = repeat("ab", 150) + "x"
  var seen = 0
  if ends_with(s, "x") { seen += 1 }
  s = s + "z"
  if ends_with(s, "z") { seen += 1 }
  let ys = array(200, 0)
  let a = s + "1"
  try {
    for i in 0..n { bump(xs, i); bump(ys, i) }
    if ends_with(a, "1") { seen += 1 }
    ys[900] = 1
  } else { seen += 10 }
  let b = s + "2"
  if ends_with(b, "2") { seen += 1 }
  end(a) + " " + end(b) + " " + str(seen) + " " + str(xs[0]) + " " + str(ys[3])
}

print(versions())
print(places(5), places(400))
print(inside(1), inside(3), g)
print(rounds([1, 2, 3, 4], [5, 7, 8, 9], 4), rounds([1, 2, 3, 4], [5, 7, 8, 9], 5))
print(undone(9))
print(between(10) or "failed")
print(between(100000) or "failed")
