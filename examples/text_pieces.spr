# Texts put together from pieces, taken apart again, and counted in maps: every way of doing it at once has to give what one step at a time does.
fn part(n: int) -> str <fails> { if n > 2 { fail "no" }; "f" + str(n) }
var g = "glob"
fn swap(s: str) -> str { g = s + g; "c" }
fn chars(a: str, i: int, x: float, b: bool) -> str { a + i + x + b + str(i) + str(x) + str(b) + "é" + (a + i) + ("(" + a + ")") + 9223372036854775807 + -5 + a + a + a + a + a + a + a + a }
fn three(a: str, b: str, c: str) -> str { a + b + c }
fn nums(i: int) -> str { "" + i + i + "," + (i * i) + "" + -i }

# at the end of a variable: what it held before must stay as it was for anyone else who has it
fn many(n: int, a: str, b: str) -> str {
  var s = ""
  for i in 0..n {
    s = s + a + i + b; s += "x"; s += str(i); s += a; s = s + "é" + (i * 1000003) + "😀" + b + a
    g += "g" + i; g = g + a + b + "-"
  }
  s
}
fn doubled(n: int) -> str { var s = "s"; for i in 0..n { s = s + s + i; s += s }; s }
fn shared(n: int) -> str {
  var s = "a text that has a good deal of room behind it, once it has grown a little"; var old: [str] = []
  for i in 0..n { s += ","; s += str(i); if i % 40 == 7 { push(old, s) }; if i % 40 == 9 { let t = s; s += "!"; push(old, len(t) + "/" + len(s)) } }
  var all = s; for x in old { all += "|" + len(x) + slice(x, len(x) - 6, len(x)) or "short" }; all
}
fn undone(n: int) -> str { var s = "start of a text that is long enough, and then some"; try { for i in 0..n { s += "," + i; if i == 90 { fail "no" } } } else { s += "?" }; s }
fn one(n: int) -> str { var s = "s"; try { s = s + "a" + part(n) } else { s = s + "!" }; s }
fn two(n: int) -> str { var s = "s"; let xs = ["p", "q"]; try { s = s + "a" + xs[n] } else { s = s + "!" }; s = s + "z" + (part(n) or "none"); s }

print(chars("ab", 12, 1.5, true), chars("", -1, 2.0, false))
print(nums(0), nums(-7), nums(999), nums(1000), nums(999999), nums(99999999), nums(100000000), nums(1000000000), 9223372036854775807 + "" + -9223372036854775807)
print(g + swap("1") + g + swap("2") + g, len("é😀a"), len(""), "" + 5, 5 + "", "x" + "")
let was = "" + g; g = "new"; print(was, g)
for i in 0..5 { print("p" + (part(i) or "none") + "q" + i, one(i), two(i)) }
for n in [3, 60, 200] { let s = shared(n); print(len(s), slice(s, 60, 100) or "", slice(s, len(s) - 40, len(s)) or "") }
print(doubled(3), len(doubled(6)), undone(3), len(undone(100)), undone(100) == undone(200))
let long = "a text of more than sixteen bytes"
let wide = repeat("0123456789", 13)
for a in ["", "a", "sixteen bytes ab", "seventeen bytes a", long, "é", "😀", "\0", wide] { for b in ["", "b", long, "ü", "\u{DE00}"] {
  let s = many(3, a, b); print(len(s), s == many(3, a, b), len(three(a, b, a)), three(a, ",", b) == a + ("," + b), three("\u{D83D}", b, a)); print(slice(s, 0, 60) or s)
} }
print(len(g), slice(g, len(g) - 30, len(g)) or "")

# half of a character on its own, and two that meet
let high = "\u{D83D}"
let low = "\u{DE00}"
print(len(high), len(high + low), high + low, high + low == "\u{D83D}\u{DE00}", high < low, "\u{D83D}" + "\u{DE00}", len("x\u{D83D}" + "\u{DE00}y"))
print(high + "y", [high, low], str([low + "z"]), bytes_of("a" + low), len(str(high)), high + "" == high)
var grown = "sixteen bytes and more of it, " + high; grown += low; grown += high; grown += "."; print(grown, len(grown))

# compared with a text that's known beforehand
for t in ["", "a", "ab", "\0", "a\0", "sixteen bytes ab", "fifteen bytes a", "éé", "12345678", "123456789", "\u{D83D}"] {
  print(t == "", t == "a", t == "a\0", t == "\0", "fifteen bytes a" == t, t == "sixteen bytes ab", t != "éé", t == "12345678", t == "123456789", t == "\u{D83D}")
}

# m[k] = ... m[k] ...: looked up once, but only where that's the same place
struct Bag { counts: map[int], key: str, n: int }
struct Spot { x: int, y: int }
fn calm(xs: [int]) -> int { try { xs[0] += 1 } else { }; 10 }
fn count(ws: [str]) -> map[int] {
  var m: map[int] = dict()
  for w in ws { m[w] = (m[w] or 0) + 1; m[w + "!"] = (m[w + "!"] or 10) + (m[w] or 100); if has(m, w) { m[w] = (m[w] or 0) * 3 } else { m[w] = 7 } }
  m
}
fn texts(ws: [str]) -> map[str] { var m: map[str] = dict(); for i in 0..len(ws) { let w = ws[i] or ""; m[w] = (m[w] or "") + i + w; m[str(i % 3)] = (m[str(i % 3)] or "-") + len(m[w] or "") }; m }
fn bag(ws: [str]) -> Bag { var b = Bag { counts: dict(), key: "k", n: 0 }; for w in ws { b.key = w; b.counts[b.key] = (b.counts[b.key] or 0) + 2; b.n = b.n + 1; b.counts[str(b.n)] = (b.counts[str(b.n)] or 5) + b.n }; b }
fn moved(xs: [int]) -> map[int] {
  var m: map[int] = dict(); for i in 0..9 { m[str(i)] = i * 100 }
  m[str(xs[0] or -1)] = calm(xs) + (m[str(xs[0] or -1)] or 0)
  m[str(xs[0] or -1)] = (m[str(xs[0] or -1)] or 0) + calm(xs)
  m
}
fn dropped(k: str) -> map[int] {
  var m: map[int] = dict(); m[k] = 1
  for i in 0..40 { m[k] = (m[k] or 1000) + i; if i % 9 == 4 { remove(m, k) }; if i % 7 == 2 { m["n" + i] = i } }
  try { m[k] = (m[k] or 0) + 5; m["new"] = (m["new"] or 0) + 1; m[k] = (m[k] or 0) / 0 } else { m["undone"] = m[k] or -1 }
  m
}
fn nested(n: int) -> [map[int]] {
  let even: map[int] = dict()
  let odd: map[int] = dict()
  let ms = [even, odd]
  for i in 0..n { try { ms[i % 2][str(i % 3)] = (ms[i % 2][str(i % 3)] or 0) + (ms[(i + 1) % 2][str(i % 3)] or 1) } else { } }
  ms
}
let ws = split("a b a c b a é a longer than sixteen bytes a longer than sixteen bytes", " ")
print(count(ws)); print(texts(ws)); print(bag(ws)); print(moved([3])); print(dropped("k")); print(dropped("a key that isn't short")); print(nested(20))
var spots: [Spot] = [Spot { x: 1, y: 2 }]
var at: map[int] = dict()
for i in 0..4 { try { at[str(spots[0].x)] = (at[str(spots[0].x)] or 0) + spots[0].y; spots[0].x += i % 2 } else { } }
print(at)

# taken apart in a loop, without making the list
fn some(s: str) -> int { var n = 0; for x in split(s, ",") { if x == "" { continue }; if x == "stop" { break }; n = n * 10 + len(x); for y in split(x, "e") { n += len(y) } }; n }
fn marked(s: str, sep: str) -> str { var r = ""; for x in split(s, sep) { r = r + "<" + x + ">" }; r }
fn first(s: str) -> str { for x in split(s, " ") { if len(x) > 3 { return x } }; "none" }
fn until(n: int) -> str { var r = ""; try { for x in split("a,b,c,d", ",") { r = r + x + part(n + len(r)) } } else { r = r + "!" }; r }
print(marked("a,b,,c", ","), marked("", ","), marked(",", ","), marked("abc", ""), marked("é😀x", ""), marked("a--b---c", "--"), marked("no", ","), marked("a,b,", ","), marked("a\nb", "\n"), marked("", ""))
print(some("ab,,abc,stop,d"), some("eeee,ae"), first("a bb cccc dd"), first("a"), until(0), until(2))
g = "g,h,i"
for x in split(g, ",") { g = "changed" + x; print(x, g) }
g = "p,q"
fn comma(s: str) -> str { g = s + g; "," }
for x in split(g, comma("z,")) { print(x) }
arena { for x in split("arena one,arena two is a longer one,3", ",") { let y = x + "!"; print(y) } }
var last = ""
for x in split("one two three four five", " ") { if len(x) == 5 { last = x } }
print(last, g, split("a,b", ","), split(wide, "9") == split(wide + "", "9"), len(split(repeat("ab,", 1000), ",")))
