# Enums that hold themselves: trees and linked lists. They're values, so putting something in gives a new one,
# which shares whatever stays the same with the old one.
enum Tree { Leaf, Node(left: Tree, value: int, right: Tree) }
enum Row { End, Piece(word: str, n: int, next: Row) }

fn insert(t: Tree, v: int) -> Tree {
  match t {
    Leaf => Tree.Node(Tree.Leaf, v, Tree.Leaf)
    Node(l, x, r) => if v < x { Tree.Node(insert(l, v), x, r) } else { if v > x { Tree.Node(l, x, insert(r, v)) } else { t } }
  }
}
fn sum(t: Tree) -> int { match t { Leaf => 0 Node(l, v, r) => sum(l) + v + sum(r) } }
fn depth(t: Tree) -> int { match t { Leaf => 0 Node(l, v, r) => 1 + max(depth(l), depth(r)) } }

# Every round leaves most of the way down to the new number behind. The loop cleans up after itself.
fn grow(n: int) -> str {
  var t: Tree = Tree.Leaf
  var early: Tree = Tree.Leaf
  for i in 0..n {
    t = insert(t, i * 7919 % 100003)
    if i == 99 { early = t }
  }
  str(sum(t)) + " " + str(depth(t)) + ", early on " + str(sum(early)) + " " + str(depth(early))
}
print(grow(100), "|", grow(20000))

# A long row: made, walked and compared without a call for each piece of it.
fn row(n: int) -> Row {
  var r: Row = Row.End
  for i in 0..n { r = Row.Piece("piece " + str(i % 10), i, r) }
  r
}
fn total(from: Row) -> int {
  var r = from
  var all = 0
  var more = true
  while more {
    match r {
      End => { more = false }
      Piece(word, n, next) => { all += n + len(word); r = next }
    }
  }
  all
}
fn both(n: int) -> str { let a = row(n); str(total(a)) + (if a == row(n) { " same" } else { " different" }) + (if a == row(n + 1) { " same" } else { " different" }) }
print(both(5), "|", both(50000))

# Taken apart and put back while something fails halfway: what was there before comes back.
fn careful(n: int) -> int <fails> {
  var t: Tree = Tree.Leaf
  var kept = 0
  for i in 0..n {
    try {
      t = insert(t, i)
      if i % 3 == 2 { fail "not this one" }
      kept += 1
    } else { t = insert(t, 0 - i) }
  }
  if depth(t) > 30 { fail "too deep" }
  sum(t) * 100 + kept
}
print(careful(10) or -1, careful(100) or -1)
