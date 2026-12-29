# Text made by joining, of every length from nothing to 40 letters, and the same text put together in other ways:
# all must be equal, be the same key of a map, and have the right letters. Short text is copied without a loop.
fn word(n: int, from: int) -> str { var s = ""; for i in 0..n { s += char(97 + (from + i * 7) % 26) }; s }

fn letters_ok(s: str, n: int, from: int) -> bool {
  for i in 0..n { if (code(s[i] or "") or 0) != 97 + (from + i * 7) % 26 { return false } }
  true
}

fn joins(most: int) -> int {
  var wrong = 0
  var seen: map[int] = dict()
  for a in 0..most {
    for b in 0..most {
      let left = word(a, 0); let right = word(b, a * 7); let whole = word(a + b, 0)
      let both = left + right; let three = left + "" + right + slice(whole, 0, 0) or "?"
      if both != whole || three != whole || !letters_ok(both, a + b, 0) || len(both) != a + b { wrong += 1 }
      if a > 0 && both == word(a - 1, 0) + "?" + right { wrong += 1 }          # one letter different
      seen[both] = (seen[both] or 0) + 1; seen[whole] = (seen[whole] or 0) + 1
    }
  }
  for a in 0..2 * most - 1 { if (seen[word(a, 0)] or 0) != 2 * min(a + 1, 2 * most - 1 - a) { wrong += 1 } }
  wrong * 1000 + len(seen)
}

# an int after a text, and between two
fn numbers(n: int) -> int {
  var wrong = 0
  var seen: map[int] = dict()
  for i in 0..n {
    var back = 0
    let s = "no. " + str(i)
    for c in slice(s, 4, len(s)) or "" { back = back * 10 + (code(c) or 0) - 48 }
    if back != i { wrong += 1 }
    seen[s] = i
    if (seen["no" + ". " + str(i)] or -1) != i || str(i) + ":" + str(0 - i) != str(i) + (if i == 0 { ":" } else { ":-" }) + str(i) { wrong += 1 }
  }
  wrong * 100000 + len(seen)
}

print(joins(41))
print(numbers(12000))
for v in [0, 7, 10, 99, 100, 9999, 10000, 10001, 99999999, 100000000, 100020003, 9007199254740991, 9223372036854775807, -1, -10000, -9223372036854775807] { print("<" + str(v) + "> " + str(v)) }
print("\0" + str(1) + "\0" == "\0" + "1\0", len("\0\0" + "\0"))
