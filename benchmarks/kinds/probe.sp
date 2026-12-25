# A hash table for numbers, made by hand: two lists, and the next free place when one is taken.
fn place(keys: [int], key: int, mask: int) -> int <fails> {
  var at = ((key * 40503) >> 4) & mask
  while (keys[at] or 0) != 0 && (keys[at] or 0) != key { at = (at + 1) & mask }
  at
}
fn run(n: int, room: int) -> int {
  let keys: [int] = array(room, 0)
  let counts: [int] = array(room, 0)
  let mask = room - 1
  var s = 7
  var sum = 0
  try {
    for i in 0..n {
      s = (s * 16807) % 2147483647
      let key = s % 600000 + 1
      let at = place(keys, key, mask)
      keys[at] = key
      counts[at] = counts[at] + 1
    }
    for key in 1..600001 { sum += counts[place(keys, key, mask)] * (key % 7) }
  } else { return -1 }
  sum
}
print(run(4000000, 1048576))
