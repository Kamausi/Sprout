# Failures handled on the spot: `f(x) or y`, `if let`, try. Whatever the failing call changed is put back.
struct Account { money: int, moves: int }

fn find(xs: [int], x: int) -> int <fails> {
  var lo = 0
  var hi = len(xs)
  while lo < hi { let m = (lo + hi) / 2; if xs[m] < x { lo = m + 1 } else { hi = m } }
  if xs[lo] != x { fail }
  lo
}
fn count(xs: [int], n: int) -> int {
  var hits = 0
  for i in 0..n { if let at = find(xs, i) { hits += 1 }; hits += find(xs, i * 100) or 0 }
  hits
}
let evens: [int] = []
for i in 0..500 { push(evens, i * 2) }
print(count(evens, 50000))

fn move(a: [Account], from: int, to: int, amount: int) <fails> {
  a[from].money -= amount
  a[to].money += amount
  a[to].moves += 1
  if a[from].money < 0 { fail }
}
fn trade(a: [Account], n: int) -> int {
  var refused = 0
  for i in 0..n { try { move(a, i % 3, i * 7 % 11, i % 60) } else { refused += 1 } }
  refused
}
let bank = array(11, Account { money: 100, moves: 0 })
print(trade(bank, 5000))
var sum = 0
for b in bank { sum += b.money }
print(sum, bank[0].moves or -1)

# a failure deep inside, handled part of the way up
fn deep(n: int) -> int <fails> { if n == 0 { fail }; if n % 5 == 0 { return deep(n - 1) or 1000 }; deep(n - 1) + 1 }
fn all(n: int) -> int { var t = 0; for i in 0..n { t += deep(i) or -1 }; t }
print(all(40), deep(3) or -7)

# many writes to the same places, then undone
fn smooth(a: [int], rounds: int, limit: int) <fails> {
  for k in 0..rounds { for i in 1..len(a) - 1 { a[i] = (a[i - 1] + a[i + 1]) / 2 + k } }
  if a[1] > limit { fail }
}
fn attempt(a: [int], limit: int) -> bool { for i in 0..1 { try { smooth(a, 200, limit); return true } else { } }; false }
let line: [int] = []
for i in 0..2000 { push(line, i * i % 1000) }
print(attempt(line, 0), line[1] or -1, line[1998] or -1)
print(attempt(line, 1000000), line[1] or -1, line[1998] or -1)

# one struct, reached two ways at once
fn both(ps: [Account], p: inout Account, n: int) <fails> { for i in 0..n { ps[0].money += 10; p.money += 1 } }
fn pair(p: inout Account, q: inout Account, n: int) { for i in 0..n { p.money += 1; q.money = p.money * 2 } }
fn reach(ps: [Account], n: int) -> int <fails> { both(ps, &ps[0], n); pair(&ps[1], &ps[1], n); pair(&ps[1], &ps[2], n); ps[0].money }
let two = array(3, Account { money: 1, moves: 0 })
print(reach(two, 3) or -1)
for p in two { print(p.money) }

# undoing two steps, one inside the other, that changed the same struct
fn bump(p: inout Account, n: int) { for i in 0..n { p.money += 1 } }
fn touch(ps: [Account], n: int) { for i in 0..n { try { ps[0].moves += 1 } else { } } }
try { bump(&two[0], 5); try { touch(two, 3); fail } else { print("inner") }; fail } else { print("outer") }
print(two[0].money or -1, two[0].moves or -1)

# a struct held by reference while a new one takes its place in the list: the held one is no longer in it
fn replace(ps: [Account], n: int) <fails> { for i in 0..n { ps[0] = Account { money: i * 10, moves: i } } }
fn hold(ps: [Account], p: inout Account, n: int) <fails> { replace(ps, n); p.money += 1 }
try { hold(two, &two[0], 3) } else { }
print(two[0].money or -1)
for &x in two { try { replace(two, 5) } else { }; x.money += 100 }
for x in two { print(x.money) }
