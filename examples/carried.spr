# Files that a program carries: read by the compiler, and then part of the program on every backend.
fn check(times: int) -> int {
  let b = embed_bytes("data/logo.png")
  var t = 0
  for k in 0..times { for i in 0..len(b) { t = (t * 31 + (b[i] or 0) + k) % 1000003 } }
  t
}
print("a check sum over all of it:", check(1), check(50))

# Each time it's a new copy, so changing one changes no other.
fn changed() -> int {
  let a = embed_bytes("data/logo.png")
  let b = embed_bytes("data/logo.png")
  try { a[1] = 0; write_i32(a, 4, 123456789) } else { }
  (a[1] or -1) + (b[1] or -1) * 1000 + (read_i32(a, 4) or 0) - (read_i32(b, 4) or 0)
}
print(changed(), changed())

# What a failure undoes, it undoes in there, too.
fn undone() -> int {
  let a = embed_bytes("data/logo.png")
  try { a[1] = 0; let x = a[len(a)]; a[2] = x } else { }
  a[1] or -1
}
print(undone())

# A piece of it, and the text of a file: that's a text like any other.
fn piece() -> str { text(slice(embed_bytes("data/logo.png"), 1, 4) or new_bytes(0)) }
fn words() -> int { len(split(embed("data/banner.txt"), " ")) }
print(piece(), words(), len(embed("data/banner.txt")))
