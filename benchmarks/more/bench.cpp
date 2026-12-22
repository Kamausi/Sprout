// The seven programs of ../programs in C++: ./bench NAME
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std; using I = int64_t;
static I fib(I n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
static I sieve() { I n = 20000000, c = 0; vector<uint8_t> f(n + 1, 1); for (I i = 2; i <= n; i++) if (f[i]) { c++; for (I j = i * i; j <= n; j += i) f[j] = 0; } return c; }
static I mandelbrot() { I in = 0; for (int py = 0; py < 1000; py++) for (int px = 0; px < 1000; px++) { double cx = px * 3.0 / 1000 - 2, cy = py * 2.0 / 1000 - 1, x = 0, y = 0; int k = 0; while (k < 200 && x * x + y * y <= 4) { double t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k++; } if (k == 200) in++; } return in; }
static vector<double> m = {1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451}, x = {0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165}, y = {0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641}, z = {0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181}, vx = {0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322}, vy = {0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295}, vz = {0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870};
static double energy() { double e = 0; for (int i = 0; i < 5; i++) { e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]); for (int j = i + 1; j < 5; j++) { double a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j]; e -= m[i] * m[j] / sqrt(a * a + b * b + c * c); } } return e; }
static void nbody() {
  double SM = 4 * 3.141592653589793 * 3.141592653589793, px = 0, py = 0, pz = 0, dt = 0.01;
  for (int i = 0; i < 5; i++) { m[i] *= SM; vx[i] *= 365.24; vy[i] *= 365.24; vz[i] *= 365.24; px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i]; }
  vx[0] = -px / SM; vy[0] = -py / SM; vz[0] = -pz / SM; double e0 = energy();
  for (int s = 0; s < 2000000; s++) {
    for (int i = 0; i < 5; i++) for (int j = i + 1; j < 5; j++) { double a = x[i] - x[j], b = y[i] - y[j], c = z[i] - z[j], d = a * a + b * b + c * c, g = dt / (d * sqrt(d)); vx[i] -= a * m[j] * g; vy[i] -= b * m[j] * g; vz[i] -= c * m[j] * g; vx[j] += a * m[i] * g; vy[j] += b * m[i] * g; vz[j] += c * m[i] * g; }
    for (int i = 0; i < 5; i++) { x[i] += dt * vx[i]; y[i] += dt * vy[i]; z[i] += dt * vz[i]; } }
  cout << "[" << (I)floor(e0 * 1e9 + 0.5) << ", " << (I)floor(energy() * 1e9 + 0.5) << "]\n"; }
static vector<I> numbers() { vector<I> a(3000000); I s = 42; for (auto &v : a) { s = s * 16807 % 2147483647; v = s; } return a; }
static I check(const vector<I> &a) { I c = 0; for (size_t i = 0; i < a.size(); i += 1000) c = (c + a[i]) % 1000000007; for (size_t i = 1; i < a.size(); i++) if (a[i - 1] > a[i]) exit(1); return c; }
static void qs(vector<I> &a, I l, I h) { while (l < h) { I p = a[(l + h) / 2], i = l, j = h; while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { swap(a[i], a[j]); i++; j--; } } if (j - l < h - i) { qs(a, l, j); l = i; } else { qs(a, i, h); h = j; } } }
static I words() { const vector<string> v = {"time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"}; unordered_map<string, I> c; I s = 7, b = 0; for (int i = 0; i < 2000000; i++) { s = s * 16807 % 2147483647; c[v[s % v.size()] + to_string(s % 97)]++; } for (auto &p : c) b = max(b, p.second); return c.size() * 100000 + b; }
int main(int, char **v) { string p = v[1]; if (p == "nbody") { nbody(); return 0; } I r = 0;
  if (p == "fib") r = fib(32); if (p == "sieve") r = sieve(); if (p == "mandelbrot") r = mandelbrot(); if (p == "words") r = words();
  if (p == "quicksort") { auto a = numbers(); qs(a, 0, a.size() - 1); r = check(a); } if (p == "sort") { auto a = numbers(); sort(a.begin(), a.end()); r = check(a); }
  cout << r << "\n"; }
