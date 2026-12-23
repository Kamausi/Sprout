# Binary trees: many small linked pieces, made and thrown away.
enum Tree { Leaf, Node(left: Tree, right: Tree) }
fn build(depth: int) -> Tree { if depth == 0 { Tree.Node(Tree.Leaf, Tree.Leaf) } else { Tree.Node(build(depth - 1), build(depth - 1)) } }
fn count(t: Tree) -> int { match t { Leaf => 0, Node(l, r) => 1 + count(l) + count(r) } }
fn run(depth: int) -> int {
  let long = build(depth)
  var total = 0
  var d = 4
  while d <= depth {
    let rounds = 1 << (depth - d + 4)
    var sum = 0
    for i in 0..rounds { sum += count(build(d)) }
    total = (total * 31 + sum) % 1000000007
    d += 4
  }
  total + count(long)
}
print(run(16))
