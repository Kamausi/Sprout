# A variable that only looks at what somebody else has: `let row = grid[i]`. Natively it needs no share of its own in that row,
# as long as nobody takes the row out of the grid while it's still used. If somebody does, the variable must keep what it had.

fn word(k: int) -> str { "word " + k + ", long enough to need a place of its own" }
struct Card { name: str, tags: [str], n: int }
fn card(k: int) -> Card { Card { name: word(k), tags: [word(k + 1), word(k + 2)], n: k } }
enum Tree { Leaf, Word(s: str), Two(l: Tree, r: Tree) }
fn tree(k: int) -> Tree { if k < 2 { Tree.Word(word(k)) } else { Tree.Two(tree(k - 1), tree(k - 2)) } }

var shelf = [card(1), card(2), card(3)]
fn swap(k: int) -> int { try { shelf[0] = card(k) } else { }; k }

# somebody puts another card there, right away or further down
fn first() -> int { let c = shelf[0] or card(0); let name = c.name; let n = swap(10); print(name, c.tags, n); c.n }
print(first(), shelf[0].name or "")
fn each() { for c in shelf { let n = swap(c.n + 20); print(c.name, n) } }
each()

# a card is what it was, also when the one on the shelf changes
fn was() { let c = shelf[1] or card(0); try { shelf[1].n = 99 } else { }; print(c.n, shelf[1].n or 0) }
was()

# taken off a list, while something in it is used
fn take(xs: [str]) -> str { pop(xs) or "" }
fn last(xs: [str]) -> int { let a = xs[1] or ""; let b = take(xs); let c = word(7); print(a, b, c); len(xs) }
print(last([word(4), word(5)]))

# what's used in the next round, or only when something fails
fn rounds() { let name = shelf[0].name or ""; for i in 0..3 { print(i, name); let n = swap(i + 30) } }
rounds()
fn fails(k: int) -> int { let xs = [word(1), word(2)]; let a = xs[1] or ""; try { let b = pop(xs); print(len(b), xs[k]) } else { print("failed:", a) }; len(a) }
print(fails(5))

# the parts of a tree that's gone
var all = tree(3)
fn grow(k: int) -> int { all = tree(k); k }
fn parts() -> int { match all { Two(l, r) => { let n = grow(2); print(l, r); n }, Word(s) => 1, Leaf => 0 } }
print(parts(), all)

# a loop down a tree: each step stands on the one before
fn down(t: Tree) -> int { var at = t; var n = 0; while n < 50 { n += 1; match at { Two(l, r) => { at = l }, Word(s) => { print(s); return n }, Leaf => { return 0 } } }; n }
print(down(tree(12)))
