# New lists where every element starts out the same, in memory that was used before
struct Spot { at: int, weight: float, open: bool }

fn used(n: int) -> int <fails> {          # leaves other numbers behind
  let a = array(n, -1); let b = array(n, 0.1); let c = array(n, true)
  var s = 0
  for i in 0..n { a[i] = i - 7; b[i] = float(i) + 0.5; if c[i] { s += 1 } }
  s
}
fn ints(n: int) -> int <fails> {
  let z = array(n, 0); let k = array(n, 12345678901)
  var s = 0
  for i in 0..n { if z[i] != 0 { s += 1 }; if k[i] != 12345678901 { s += 1000000 }; z[i] = 5; k[i] = 6 }
  s
}
fn floats(n: int) -> int <fails> {
  let z = array(n, 0.0); let k = array(n, 2.25)
  var s = 0
  for i in 0..n { if z[i] != 0.0 { s += 1 }; if k[i] != 2.25 { s += 1000000 }; z[i] = 5.0; k[i] = 6.0 }
  s
}
fn flags(n: int) -> int <fails> {
  let z = array(n, false); let k = array(n, true)
  var s = 0
  for i in 0..n { if z[i] { s += 1 }; if !k[i] { s += 1000000 }; z[i] = true; k[i] = false }
  s
}
fn spots(n: int) -> int <fails> {
  let k = array(n, Spot { at: -3, weight: 0.75, open: true }); let z = array(n, Spot { at: 0, weight: 0.0, open: false })
  var s = 0
  for i in 0..n {
    if k[i].at != -3 || k[i].weight != 0.75 || !k[i].open { s += 1000000 }
    if z[i].at != 0 || z[i].weight != 0.0 || z[i].open { s += 1 }
    k[i].at = 1; z[i] = Spot { at: 9, weight: 9.5, open: true }
  }
  s
}
# several of them, dropped and made again in the same place
fn again(n: int) -> int <fails> {
  var s = 0
  for r in 0..4 { let z = array(n + r, 0); for i in 0..n + r { if z[i] != 0 { s += 1 }; z[i] = r + 1 }; let y = array(3 * n, 0); for i in 0..3 * n { if y[i] != 0 { s += 1000 }; y[i] = -r - 1 } }
  s
}

# many short ones that all stay
fn rows(n: int) -> int <fails> {
  var all: [[int]] = []; var on: [[bool]] = []
  for i in 0..n { push(all, array(i % 9, i)); push(on, array(i % 40, i % 3 == 0)) }
  var s = 0
  for i in 0..n { for x in all[i] { if x != i { s += 1 } }; for b in on[i] { if b != (i % 3 == 0) { s += 1 } }; s += len(all[i]) - i % 9 + len(on[i]) - i % 40 }
  s
}

var wrong = rows(9000) or 1
# a little more every time: sooner or later, a list starts in memory that was used and ends in memory that's new
for k in 1..60 { wrong += again(k * 350 + 16000) or 1 }
for n in [0, 1, 2, 3, 4, 5, 7, 8, 15, 16, 17, 18, 31, 32, 33, 34, 47, 63, 64, 65, 127, 128, 129, 500, 1023, 1024, 1025, 4096, 5000, 20000, 70000] {
  let full = used(n / 2 + 3) or -1
  let counts = [ints(n) or -1, floats(n) or -1, flags(n) or -1, spots(n) or -1, again(n) or -1]
  if full != n / 2 + 3 { wrong += 1 }
  for c in counts { if c != 0 { wrong += 1; print("wrong at", n, counts) } }
}
print("wrong:", wrong)
print(ints(-1) or -1, floats(-5) or -1, flags(-1) or -1)
