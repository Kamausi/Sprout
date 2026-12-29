# A function in a variable is looked up before what's handed to it is worked out, even if that puts another one in the variable
fn add(z: int) -> int { z + 1 }
fn triple(z: int) -> int { z * 3 }
var next = add
fn swap(k: int) -> int { next = if k % 2 == 0 { triple } else { add }; k }

print(next(10), next(swap(4)), next(10))
next = add
print(next({ swap(4); let z = 5; z * z }), next(10))
var h = 0
for i in 0..4 { h = h * 100 + next({ let z = swap(i); z * z + 1 }) }
print(h)
