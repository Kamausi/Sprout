// The seven programs of ../programs in C#: bench NAME
using System; using System.Collections.Generic;
static class Bench {
  static long Fib(long n) => n < 2 ? n : Fib(n - 1) + Fib(n - 2);
  static long Sieve() { long n = 20000000, c = 0; var f = new bool[n + 1]; Array.Fill(f, true); for (long i = 2; i <= n; i++) if (f[i]) { c++; for (long j = i * i; j <= n; j += i) f[j] = false; } return c; }
  static long Mandelbrot() { long n = 0; for (int py = 0; py < 1000; py++) for (int px = 0; px < 1000; px++) { double cx = px * 3.0 / 1000 - 2, cy = py * 2.0 / 1000 - 1, x = 0, y = 0; int k = 0; while (k < 200 && x * x + y * y <= 4) { double t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k++; } if (k == 200) n++; } return n; }
  static double[] m = {1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451}, x = {0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165}, y = {0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641}, z = {0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181}, vx = {0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322}, vy = {0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295}, vz = {0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870};
  static double Energy() { double e = 0; for (int i = 0; i < 5; i++) { e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]); for (int j = i + 1; j < 5; j++) { double a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j]; e -= m[i] * m[j] / Math.Sqrt(a * a + b * b + c * c); } } return e; }
  static void Advance(int steps, double dt) { double[] m = Bench.m, x = Bench.x, y = Bench.y, z = Bench.z, vx = Bench.vx, vy = Bench.vy, vz = Bench.vz;
    for (int s = 0; s < steps; s++) {
      for (int i = 0; i < 5; i++) for (int j = i + 1; j < 5; j++) { double a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j], d = a * a + b * b + c * c, g = dt / (d * Math.Sqrt(d)); vx[i] -= a * m[j] * g; vy[i] -= b * m[j] * g; vz[i] -= c * m[j] * g; vx[j] += a * m[i] * g; vy[j] += b * m[i] * g; vz[j] += c * m[i] * g; }
      for (int i = 0; i < 5; i++) { x[i] += dt * vx[i]; y[i] += dt * vy[i]; z[i] += dt * vz[i]; } } }
  static string Nbody() { double SM = 4 * 3.141592653589793 * 3.141592653589793, px = 0, py = 0, pz = 0;
    for (int i = 0; i < 5; i++) { m[i] *= SM; vx[i] *= 365.24; vy[i] *= 365.24; vz[i] *= 365.24; px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i]; }
    vx[0] = -px / SM; vy[0] = -py / SM; vz[0] = -pz / SM; double e0 = Energy(); Advance(2000000, 0.01);
    return $"[{(long)Math.Floor(e0 * 1e9 + 0.5)}, {(long)Math.Floor(Energy() * 1e9 + 0.5)}]"; }
  static long[] Numbers() { var a = new long[3000000]; long s = 42; for (int i = 0; i < a.Length; i++) { s = s * 16807 % 2147483647; a[i] = s; } return a; }
  static long Check(long[] a) { long c = 0; for (int i = 0; i < a.Length; i += 1000) c = (c + a[i]) % 1000000007; for (int i = 1; i < a.Length; i++) if (a[i - 1] > a[i]) throw new Exception(); return c; }
  static void Qs(long[] a, long l, long h) { while (l < h) { long p = a[(l + h) / 2], i = l, j = h; while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { long t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } } if (j - l < h - i) { Qs(a, l, j); l = i; } else { Qs(a, i, h); h = j; } } }
  static long Words() { string[] v = {"time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"}; var c = new Dictionary<string, long>(); long s = 7, b = 0; for (int i = 0; i < 2000000; i++) { s = s * 16807 % 2147483647; var w = v[s % v.Length] + (s % 97); c.TryGetValue(w, out long o); c[w] = o + 1; } foreach (var o in c.Values) b = Math.Max(b, o); return c.Count * 100000 + b; }
  static void Main(string[] v) { long[] a; switch (v[0]) {
    case "fib": Console.WriteLine(Fib(32)); break; case "sieve": Console.WriteLine(Sieve()); break; case "mandelbrot": Console.WriteLine(Mandelbrot()); break; case "nbody": Console.WriteLine(Nbody()); break;
    case "quicksort": a = Numbers(); Qs(a, 0, a.Length - 1); Console.WriteLine(Check(a)); break; case "sort": a = Numbers(); Array.Sort(a); Console.WriteLine(Check(a)); break; case "words": Console.WriteLine(Words()); break; } }
}
