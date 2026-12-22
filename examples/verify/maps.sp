# Maps and strings in contracts.

# After counting a word it's in the map, and every other word's count is as it was.
fn count(m: map[int], word: str, other: str)
    requires (m[word] or 0) >= 0 && (m[word] or 0) < 1000000
    ensures has(m, word) && m[word] == (old(m)[word] or 0) + 1
    ensures other == word || (m[other] or -1) == (old(m)[other] or -1) {
  m[word] = (m[word] or 0) + 1
}

# How many keys: one more for a new key, the same for one that was there.
fn put(m: map[str], key: str, value: str)
    ensures len(m) == len(old(m)) + (if has(old(m), key) { 0 } else { 1 })
    ensures m[key] == value {
  m[key] = value
}
fn drop(m: map[int], key: str)
    ensures !has(m, key) && len(m) <= len(old(m)) && len(m) >= len(old(m)) - 1 {
  remove(m, key)
}

# Two different names are two keys.
fn pair() -> map[int] ensures len(result) == 2 && result["a"] == 1 && result["b"] == 2 {
  let m: map[int] = dict()
  m["a"] = 1
  m["b"] = 2
  m
}

# Every key that keys() lists is there, so nothing is counted for a missing one.
fn missing(m: map[int]) -> int ensures result == 0 {
  var gone = 0
  for k in keys(m) { if !has(m, k) { gone += 1 }; assert has(m, k) }
  if len(m) == 0 { return 0 }
  0
}

# Keys made from numbers: different numbers never share one.
fn cells(m: map[int], i: int, j: int) requires i != j ensures m["cell" + str(i)] == 1 && m["cell" + str(j)] == 2 {
  m["cell" + str(i)] = 1
  m["cell" + str(j)] = 2
}
fn total_is_free(m: map[int], i: int) requires !has(m, "total") ensures !has(m, "total") { m[str(i)] = i }

fn lookup(m: map[int], key: str) -> int ensures !has(m, key) && result == -1 || has(m, key) && result == m[key] {
  if let v = m[key] { return v }
  return -1
}

struct User { name: str, age: int, tags: map[bool] }
fn birthday(users: map[User], id: str) -> bool
    requires has(users, id) && users[id].age < 150
    ensures users[id].age == old(users)[id].age + 1 && users[id].name == old(users)[id].name {
  try { users[id].age += 1 } else { return false }
  true
}
fn greet(name: str) -> str ensures len(result) == len(name) + 7 { "Hello, " + name }

# These are false.
fn overwrites(m: map[int], a: str, b: str) ensures m[a] == 1 { m[a] = 1; m[b] = 2 }
fn shared(a: map[int], b: map[int]) ensures a["x"] == 1 { a["x"] = 1; remove(b, "x") }
fn grows(m: map[int], key: str) ensures len(m) > len(old(m)) { m[key] = 0 }
fn absent(m: map[int], key: str) -> int requires m[key] > 0 { m[key] or 0 }
fn after_loop(m: map[int]) ensures len(m) == len(old(m)) { for i in 0..3 { m[str(i)] = i } }
fn after_keys(m: map[int]) ensures len(m) == len(old(m)) { for k in keys(m) { remove(m, k) } }
fn still_there(m: map[int], gone: str) { for k in keys(m) { remove(m, gone); assert has(m, k) } }
fn added(m: map[int], key: str) requires len(m) == 1 { try { m[key] += 1 } else { }; assert (m[key] or 0) != 0 }
fn removed(m: map[int], key: str) ensures len(m) == len(old(m)) - 1 { remove(m, key) }
fn unchanged(m: map[int], key: str) ensures (m[key] or 0) == (old(m)[key] or 0) { m[key] = 3 }
fn seven(i: int) ensures str(i) != "7" { }
fn same_text(x: float, y: float) requires x == y ensures str(x) == str(y) { }
fn joined(a: str, b: str, c: str, d: str) requires a + b == c + d ensures a == c { }
fn itself(m: map[int]) -> map[int] ensures len(result) == len(m) { m }
fn aliased(m: map[int]) requires len(m) == 0 { let n = itself(m); n["a"] = 1; assert len(m) == 0 }
fn inner(m: map[[int]]) requires has(m, "a") && len(m["a"]) == 0 {
  let xs = m["a"] or []
  push(xs, 1)
  assert len(m["a"]) == 0
}
fn risky(m: map[int]) -> int <fails> { if len(m) > 3 { fail }; 1 }
fn not_missing(m: map[int], key: str) { if let v = m[key] + risky(m) { } else { assert !has(m, key) } }
var title = "a"
fn retitle(m: map[int]) { m[title] = 1; assert has(m, "a") }
fn listed_before(m: map[int], gone: str) { let ks = keys(m); remove(m, gone); assert len(ks) == 0 || has(m, ks[0] or "") }
fn add_one(m: map[int]) { m["new"] = 1 }
fn after_call(m: map[int]) requires len(m) == 0 { add_one(m); assert len(m) == 0 }
fn ending(s: str) requires s + "b" == "ab" { assert s != "a" }
fn padded(i: int) requires i == 1 { assert str(i) != "1" || "01" == "1" }
