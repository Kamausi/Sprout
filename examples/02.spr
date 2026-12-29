# Effects: functions declare what they're allowed to do.
fn dist(x: float, y: float) -> float <pure> { sqrt(x * x + y * y) }
print(dist(3.0, 4.0))

# Calling C (or the JS host) is foreign code: it must be fenced in 'unsafe'.
extern fn hypot(a: float, b: float) -> float
let h = unsafe { hypot(6.0, 8.0) }
print("hypot via FFI:", h)
