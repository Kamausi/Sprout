// The seven programs of ../programs in Swift: ./bench NAME
import Foundation
func fib(_ n: Int) -> Int { n < 2 ? n : fib(n - 1) + fib(n - 2) }
func sieve() -> Int { let n = 20000000; var f = [Bool](repeating: true, count: n + 1), c = 0; for i in 2...n where f[i] { c += 1; var j = i * i; while j <= n { f[j] = false; j += i } }; return c }
func mandelbrot() -> Int { var n = 0; for py in 0..<1000 { for px in 0..<1000 { let cx = Double(px) * 3 / 1000 - 2, cy = Double(py) * 2 / 1000 - 1; var x = 0.0, y = 0.0, k = 0; while k < 200 && x * x + y * y <= 4 { let t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k += 1 }; if k == 200 { n += 1 } } }; return n }
func energy(_ m: [Double], _ x: [Double], _ y: [Double], _ z: [Double], _ vx: [Double], _ vy: [Double], _ vz: [Double]) -> Double { var e = 0.0; for i in 0..<5 { e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]); for j in (i + 1)..<max(5, i + 1) { let a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j]; e -= m[i] * m[j] / (a * a + b * b + c * c).squareRoot() } }; return e }
func nbody() -> String {
  let SM = 4 * 3.141592653589793 * 3.141592653589793, dt = 0.01; let m = [1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451].map { $0 * SM }; var x = [0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165], y = [0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641], z = [0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181]
  var vx = [0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322].map { $0 * 365.24 }, vy = [0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295].map { $0 * 365.24 }, vz = [0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870].map { $0 * 365.24 }; var px = 0.0, py = 0.0, pz = 0.0
  for i in 0..<5 { px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i] }
  vx[0] = -px / SM; vy[0] = -py / SM; vz[0] = -pz / SM; let e0 = energy(m, x, y, z, vx, vy, vz)
  for _ in 0..<2000000 {
    for i in 0..<5 { var j = i + 1; while j < 5 { let a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j], d = a * a + b * b + c * c, g = dt / (d * d.squareRoot()); vx[i] -= a * m[j] * g; vy[i] -= b * m[j] * g; vz[i] -= c * m[j] * g; vx[j] += a * m[i] * g; vy[j] += b * m[i] * g; vz[j] += c * m[i] * g; j += 1 } }
    for i in 0..<5 { x[i] += dt * vx[i]; y[i] += dt * vy[i]; z[i] += dt * vz[i] } }
  return "[\(Int((e0 * 1e9 + 0.5).rounded(.down))), \(Int((energy(m, x, y, z, vx, vy, vz) * 1e9 + 0.5).rounded(.down)))]" }
func numbers() -> [Int] { var a = [Int](repeating: 0, count: 3000000), s = 42; for i in 0..<a.count { s = s * 16807 % 2147483647; a[i] = s }; return a }
func check(_ a: [Int]) -> Int { var c = 0; for i in stride(from: 0, to: a.count, by: 1000) { c = (c + a[i]) % 1000000007 }; for i in 1..<a.count where a[i - 1] > a[i] { exit(1) }; return c }
func qs(_ a: inout [Int], _ lo: Int, _ hi: Int) { var l = lo, h = hi; while l < h { let p = a[(l + h) / 2]; var i = l, j = h; while i <= j { while a[i] < p { i += 1 }; while a[j] > p { j -= 1 }; if i <= j { a.swapAt(i, j); i += 1; j -= 1 } }; if j - l < h - i { qs(&a, l, j); l = i } else { qs(&a, i, h); h = j } } }
func words() -> Int { let v = ["time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"]; var c: [String: Int] = [:], s = 7; for _ in 0..<2000000 { s = s * 16807 % 2147483647; c[v[s % v.count] + String(s % 97), default: 0] += 1 }; return c.count * 100000 + c.values.max()! }
switch CommandLine.arguments[1] {
case "fib": print(fib(32)); case "sieve": print(sieve()); case "mandelbrot": print(mandelbrot()); case "nbody": print(nbody()); case "words": print(words())
case "quicksort": var a = numbers(); qs(&a, 0, a.count - 1); print(check(a)); default: var a = numbers(); a.sort(); print(check(a)) }
