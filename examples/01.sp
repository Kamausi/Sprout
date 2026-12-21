# Failure is control flow (from Verse). Things that can fail must be handled.
let scores = [90, 72, 85]

# Indexing can fail. 'if let' runs the branch only when it succeeds.
if let s = scores[5] { print("got", s) } else { print("no score at 5") }

# 'or' gives a fallback value.
print("score 1:", scores[1] or 0, " score 9:", scores[9] or 0)

# Integer division can fail (divide by zero), so it needs handling too.
fn average(xs: [int]) -> int <fails> {
  var sum = 0
  for x in xs { sum += x }
  sum / len(xs)
}
print("average:", average(scores) or -1)
print("average of nothing:", average([]) or -1)

# Transactions: when a failure context fails, its writes are rolled back.
var gold = 100
var inventory: [str] = []
fn buy(item: str, price: int) <fails> {
  gold -= price
  push(inventory, item)
  if gold < 0 { fail }  # not enough money: undo everything above
}
try { buy("sword", 60) } else { print("couldn't buy sword") }
try { buy("castle", 500) } else { print("couldn't buy castle; gold is still", gold) }
print("gold:", gold, "inventory:", inventory)
