# Rounds that run side by side finish at different times. What each one has when it leaves a loop, or skips
# a block, must be its own: these are the shapes where that matters.

# The value when a loop ends is wanted afterwards, and so is the number of rounds.
fn after(n: int, most: int) -> float {
  var total = 0.0
  for i in 0..n {
    let c = float(i) * 0.03 - 1.7
    var x = 0.0
    var k = 0
    while k < most && x * x < 4.0 { x = x * x + c; k += 1 }
    total += x * 0.001 + float(k)
  }
  total
}

# Set again in the round that leaves, after the last look at it.
fn leaving(n: int) -> float {
  var total = 0.0
  for i in 0..n {
    let c = float(i) * 0.25
    var x = c
    var last = 0.0
    var k = 0
    while k < 30 {
      last = x
      x = x * 0.5 + 1.0
      if x < 2.1 { break }
      last = last * 2.0
      k += 1
    }
    total += last + x
  }
  total
}

# One half of an `if` sets what the other half reads, and what's read after both.
fn halves(n: int) -> float {
  var total = 0.0
  for i in 0..n {
    let c = float(i)
    var x = c * 0.5
    var y = 1.0
    if c < 9.0 { x = 7.0; y = x + 1.0 } else if c < 21.0 { y = x * 3.0 } else { x = y - c }
    total += x * y
  }
  total
}

# Counters that start or stop at different places.
fn counters(n: int) -> float {
  var total = 0.0
  for i in 0..n {
    let c = float(i)
    var a = 0.0
    var k = i % 5
    while k < 12 { a = a * 0.5 + c; k += 1 }
    for j in 0..i % 7 { a += float(j) }
    for j in i % 3..6 { if float(j) > a { break }; a = a - 0.125 }
    total += a + float(k)
  }
  total
}

# Counted again from the start by every round of the loop around it.
fn again(n: int) -> float {
  var total = 0.0
  for i in 0..n {
    let c = float(i) * 0.1
    var a = 0.0
    for j in 0..4 {
      var k = 0
      while k < 6 && a < c * float(j) { a = a + 0.75; k += 1 }
      a = a + float(k) * 0.01
    }
    total += a
  }
  total
}

for n in [0, 1, 7, 8, 9, 37, 160] {
  print(n, after(n, 50), leaving(n), halves(n), counters(n), again(n))
}
