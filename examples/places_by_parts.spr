# Places in lists that are worked out by shifting, masking and dividing: whether they're there is looked at once, before anything is written
fn put(x: [float], flags: [int], id: int, v: float) { try { x[id] = v; flags[id >> 6] = 1 } else { } }
fn count(flags: [int], id: int) { try { flags[(id >> 3) & 7] += 1; flags[id / 64] += 10; flags[id % 5] += 100 } else { } }
let x = array(200, 0.0)
let flags = array(4, 0)
for id in [0, 5, 63, 64, 128, 199, 200, 255, 256, -1, -64, 4294967296] { put(x, flags, id, float(id)) }
print(flags, x[0] or -1.0, x[5] or -1.0, x[199] or -1.0)
let c = array(8, 0)
for id in [0, 5, 63, 64, 128, 199, 511, 512, -1, -64, 2147483648, 4294967299] { count(c, id) }
print(c)

# (`>>` and `&` look at the lowest 32 bits of a number only)
fn tally(xs: [int], n: [int], m: int) { for i in 0..m { try { let k = xs[i]; n[k & 15] += 1; n[(k >> 4) & 15] += 100; n[i % 16] += 10000 } else { } } }
let xs: [int] = []
for i in 0..100 { push(xs, i * 37 - 500) }
let n = array(16, 0)
tally(xs, n, 100)
print(n)
tally(xs, n, 120)
print(n)
let short = array(10, 0)
tally(xs, short, 100)
print(short)

fn blocks(x: [int], f: [int], n: int) -> int { var s = 0; for i in 0..n { try { f[i >> 6] += 1; s += (f[i / 64] or 0) + x[i] } else { s -= 1 } }; s }
let g = array(3, 0)
print(blocks(xs, g, 100), g, blocks(xs, g, 150), g, blocks(xs, array(1, 0), 100))
