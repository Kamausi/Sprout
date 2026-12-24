# Contracts that ask about every number, or for one, on both sides of 2^53 (see far_counting.sp).
fn all_below(a: int, b: int, top: int) -> bool
  requires forall i in a..b: i < top
{ true }
fn one_is(a: int, b: int, what: int) -> bool
  requires exists i in a..b: i == what
{ true }

let far = 9007199254740991
print(all_below(far - 2, far + 2, far + 2), one_is(far - 2, far + 2, far + 1), one_is(0 - far - 2, 2 - far, 1 - far))
print(all_below(0 - far - 3, 3 - far, 3 - far), all_below(far + 3, far - 3, 0), one_is(-3, 3, -1))
print(all_below(far - 2, far + 2, far + 1))
