# Rows of a million pieces, each holding the next: made, looked through and let go of. Nothing here may need more room the longer a row gets.
enum Row { End, More(n: int, rest: Row) }
enum Tree { Leaf, Many(kids: [Tree], n: int) }
enum Turn { Stop, Next(back: Back, s: str) }
enum Back { Halt, Then(n: int, turn: Turn) }
enum Left { None, One(rest: Left, v: str) }
enum Named { Nobody, Some(m: map[Named], n: int) }

fn row(n: int) -> Row { var r = Row.End; for i in 0..n { r = Row.More(i, r) }; r }
fn total(r: Row) -> int { var at = r; var t = 0; while true { match at { End => { break }, More(n, rest) => { t += n; at = rest } } }; t }
fn kids(n: int) -> Tree { var t = Tree.Leaf; for i in 0..n { t = Tree.Many([t, Tree.Leaf, t], i) }; t }
fn turns(n: int) -> Turn { var t = Turn.Stop; for i in 0..n { t = Turn.Next(Back.Then(i, t), "piece " + i + " of a long row") }; t }
fn left(n: int) -> Left { var l = Left.None; for i in 0..n { l = Left.One(l, "piece " + i + " of a long row") }; l }
fn named(n: int) -> Named { var x = Named.Nobody; for i in 0..n { var m: map[Named] = dict(); m["next"] = x; x = Named.Some(m, i) }; x }
fn top(t: Tree) -> int { match t { Leaf => 0, Many(ks, n) => n + len(ks) } }
fn say(t: Turn) -> str { match t { Stop => "nothing", Next(b, s) => s } }
fn last(l: Left) -> str { match l { None => "nothing", One(rest, v) => v } }
fn size(x: Named) -> int { match x { Nobody => 0, Some(m, n) => n + len(m) } }

for n in [10, 1000, 1000000] { print(n, total(row(n)), top(kids(n / 5)), say(turns(n / 5)), last(left(n / 5)), size(named(n / 20))) }

# in a `try` they wait until it's over, and go all at once
var none: [int] = []
fn risky(n: int) -> int {
  try { let r = row(n); let t = kids(n); let u = turns(n); let l = left(n); let x = named(n / 5); print(total(r), top(t), say(u), last(l), size(x)); none[3] } else { 0 - 1 }
}
print(risky(200000))

# a row that two have goes with the last of them
fn shared(n: int) -> int { let r = row(n); let a = Row.More(1, r); let b = Row.More(2, r); let c = [a, b, r]; total(a) + total(b) + len(c) }
print(shared(300000))

# made over and over: what's let go of can be used again
fn again(n: int) -> int { var t = 0; for i in 0..n { t += top(kids(20000)) + size(named(5000)) + total(row(20000)) }; t }
print(again(100))

# and in a `try` too, while there's something in it to undo
var notes: [int] = []
fn trying(n: int) -> int { try { var t = 0; for i in 0..n { push(notes, i); t += total(row(20000)) }; t + notes[1] } else { 0 } }
print(trying(500), len(notes))
