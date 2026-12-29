# Places that are looked up through other places. That `xs[i]` is there says nothing about what's at that place in `ys`:
# natively, once a test had shown the first, the second was read without looking whether it's there.
let k = if now() > 0.0 { 1 } else { 0 }        # (1, but the compiler doesn't know)

fn inOneGo(xs: [int], ys: [int], zs: [int], i: int) -> str {
  try {
    let y = ys[xs[i]]
    zs[i] = y
    zs[i + 1] = y * 2
    "went well"
  } else { "failed" }
}
fn orElse(xs: [int], ys: [int], zs: [int], i: int) -> int {
  try { zs[i] = ys[xs[i]] or 70; zs[i + 1] = zs[i] + 1; zs[i] } else { -1 }
}
fn total(xs: [int], ys: [int]) -> int {
  var t = 0
  for i in 0..len(xs) { try { t += ys[xs[i]] * 2 } else { t -= 7 } }
  t
}
fn again(xs: [int], ys: [int], n: int) -> int <fails> {       # calls itself, with the same lists
  if n <= 0 { return xs[2] }
  let far = ys[xs[0]] or -4
  ys[1] = n
  let r = again(xs, ys, n - 1)
  r * 10 + far
}

let ys = [5 * k, 6, 7]
let xs = [2 * k, 0, 3 * k, -k, 1, 9223372036854775807 * k, 1000 * k]
let zs = array(8, 0)
for i in 0..len(xs) { print(xs[i] or 0, inOneGo(xs, ys, zs, i), orElse(xs, ys, zs, i), zs) }
print(total(xs, ys), total([0, 1, 2], ys), total([3 * k], ys), total([], ys))
print(again([3 * k, 0, 1], ys, 3) or -1, ys)
print(again([2 * k, 0, 1], ys, 3) or -1, ys)

# and through numbers in bytes
fn fromBytes(b: bytes, ys: [int], zs: [int], i: int) -> int {
  try { zs[i] = (ys[b[i]] or 70) * 100 + (ys[read_i32(b, i)] or 80); zs[i + 1] = 1; zs[i] } else { -1 }
}
let b = bytes_from([k, 0, 0, 0, 2, 200, 0, 0])
for i in 0..6 { print(fromBytes(b, ys, zs, i), zs) }
