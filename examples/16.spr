# Strings and typed maps compile to native code too (see the "native" pill and the LLVM tab).
# A map[T] has str keys and T values, kept in insertion order.
let text = "the quick brown fox jumps over the lazy dog the fox naps"

var counts: map[int] = dict()
for w in split(text, " ") { counts[w] = (counts[w] or 0) + 1 }
print(counts)

var best = ""
for w in counts { if (counts[w] or 0) > (counts[best] or 0) { best = w } }
print("most common:", best, "x" + str(counts[best] or 0))

# Text behaves exactly as on the JS backend, accents and emoji included.
let name = "Zoë 😀"
print(len(name), upper(name), name[2] or "?", find(name, "😀") or -1)
for c in "née" { print(c, code(c) or 0) }

# Building text in a loop appends in place, so it stays fast.
var line = ""
for i in 0..10 { line = line + str(i * i) + " " }
print(trim(line))

# Maps of arrays and structs work too.
struct Score { who: str, pts: int }
var table: map[[Score]] = dict()
for e in [Score { who: "ann", pts: 31 }, Score { who: "bob", pts: 27 }, Score { who: "ann", pts: 12 }] {
  if !has(table, e.who) { table[e.who] = [] }
  if let list = table[e.who] { push(list, e) }
}
for who in table { print(who, len(table[who] or []), "game(s)") }
