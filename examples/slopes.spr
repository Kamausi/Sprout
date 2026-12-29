# Sine, cosine and tangent, natively too: how wide a camera sees from so many degrees.
fn wide(degrees: float, far: float) -> float { 2.0 * far * tan(degrees * 3.141592653589793 / 360.0) }
for d in [30.0, 50.0, 90.0, 120.0] { print(d, round(wide(d, 10.0) * 1000.0)) }
var worst = 0.0
for i in 0..1000 {
  let x = float(i) * 0.0123 - 6.0
  let c = cos(x)
  if abs(c) > 0.001 { worst = max(worst, abs(tan(x) - sin(x) / c) * abs(c)) }
}
print(worst < 0.000000000001, tan(0.0))
