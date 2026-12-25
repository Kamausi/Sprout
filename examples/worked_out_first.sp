# What stands first is worked out first, also when what comes after it changes what it was worked out from.

struct P { x: int }
fn add(p: inout P, n: int) -> int { p.x += n; p.x }

# The last place is 2. Then two of them go, and there's no place 2 any more.
fn lastPlace(xs: [int]) -> str {
  if len(xs) < 3 { return "too short" }
  try { xs[len(xs) - 1] = (pop(xs) or 0) + (pop(xs) or 0); "written" } else { "no such place" }
}
fn lastPlaceAdds(xs: [int]) -> str {
  if len(xs) < 3 { return "too short" }
  try { xs[len(xs) - 1] += (pop(xs) or 0) + (pop(xs) or 0); "written" } else { "no such place" }
}
fn lastStruct(ps: [P]) -> str {
  if len(ps) < 3 { return "too short" }
  try { ps[len(ps) - 1].x = { let a = pop(ps); let b = pop(ps); a.x + b.x }; "written" } else { "no such place" }
}
fn handedOver(ps: [P]) -> str {
  if len(ps) < 3 { return "too short" }
  try { str(add(&ps[len(ps) - 1], { let a = pop(ps); let b = pop(ps); a.x + b.x })) } else { "no such place" }
}

# Place -3 isn't one, however long ys is afterwards.
fn before(xs: [int], ys: [int]) -> str {
  if len(xs) < 5 || len(ys) != 1 { return "other lengths" }
  try { xs[len(ys) - 4] = { push(ys, 2); push(ys, 3); push(ys, 4); 5 }; "written" } else { "no such place" }
}

# From 0 on, not from 1.
fn bounds(ys: [int]) -> [int] {
  let seen: [int] = []
  for i in len(ys) - 1..{ push(ys, 7); len(ys) + 1 } { push(seen, i) }
  seen
}

let xs = [1, 2, 3]
let ps = [P { x: 1 }, P { x: 2 }, P { x: 3 }]
let ys = [1]
print(lastPlace(xs), xs, lastPlaceAdds(xs), xs)
print(lastStruct(ps), ps, handedOver(ps), ps)
print(before([1, 2, 3, 4, 5], ys), ys)
print(bounds(ys), ys)
