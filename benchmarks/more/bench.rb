# The seven programs of ../programs in Ruby: ruby bench.rb NAME
def fib(n) = n < 2 ? n : fib(n - 1) + fib(n - 2)
def sieve
  n = 20000000; f = Array.new(n + 1, true); c = 0; i = 2
  while i <= n
    if f[i] then c += 1; j = i * i; while j <= n do f[j] = false; j += i end end
    i += 1
  end
  c
end
def mandelbrot
  n = 0; py = 0
  while py < 1000
    px = 0
    while px < 1000
      cx = px * 3.0 / 1000 - 2; cy = py * 2.0 / 1000 - 1; x = 0.0; y = 0.0; k = 0
      while k < 200 && x * x + y * y <= 4 do t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k += 1 end
      n += 1 if k == 200
      px += 1
    end
    py += 1
  end
  n
end
def energy(m, x, y, z, vx, vy, vz)
  e = 0.0
  5.times { |i| e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i])
    (i + 1...5).each { |j| a = x[i] - x[j]; b = y[i] - y[j]; c = z[i] - z[j]; e -= m[i] * m[j] / Math.sqrt(a * a + b * b + c * c) } }
  e
end
def nbody
  sm = 4 * 3.141592653589793 * 3.141592653589793; dt = 0.01
  m = [1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451].map { |v| v * sm }; x = [0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165]; y = [0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641]; z = [0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181]
  vx, vy, vz = [[0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322], [0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295], [0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870]].map { |a| a.map { |v| v * 365.24 } }
  p = [vx, vy, vz].map { |v| s = 0.0; 5.times { |i| s += v[i] * m[i] }; s }
  vx[0] = -p[0] / sm; vy[0] = -p[1] / sm; vz[0] = -p[2] / sm; e0 = energy(m, x, y, z, vx, vy, vz); s = 0
  while s < 2000000
    i = 0
    while i < 5
      j = i + 1
      while j < 5
        a = x[i] - x[j]; b = y[i] - y[j]; c = z[i] - z[j]; d = a * a + b * b + c * c; g = dt / (d * Math.sqrt(d))
        vx[i] -= a * m[j] * g; vy[i] -= b * m[j] * g; vz[i] -= c * m[j] * g
        vx[j] += a * m[i] * g; vy[j] += b * m[i] * g; vz[j] += c * m[i] * g
        j += 1
      end
      i += 1
    end
    i = 0
    while i < 5 do x[i] += dt * vx[i]; y[i] += dt * vy[i]; z[i] += dt * vz[i]; i += 1 end
    s += 1
  end
  "[#{(e0 * 1e9 + 0.5).floor}, #{(energy(m, x, y, z, vx, vy, vz) * 1e9 + 0.5).floor}]"
end
def numbers = (s = 42; Array.new(3000000) { s = s * 16807 % 2147483647 })
def check(a)
  c = 0; (0...a.size).step(1000) { |i| c = (c + a[i]) % 1000000007 }
  (1...a.size).each { |i| exit 1 if a[i - 1] > a[i] }
  c
end
def qs(a, l, h)
  while l < h
    p = a[(l + h) / 2]; i = l; j = h
    while i <= j
      i += 1 while a[i] < p
      j -= 1 while a[j] > p
      if i <= j then a[i], a[j] = a[j], a[i]; i += 1; j -= 1 end
    end
    if j - l < h - i then qs(a, l, j); l = i else qs(a, i, h); h = j end
  end
end
def words
  v = %w(time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact); c = Hash.new(0); s = 7
  2000000.times { s = s * 16807 % 2147483647; c["#{v[s % v.size]}#{s % 97}"] += 1 }
  c.size * 100000 + c.values.max
end
case ARGV[0]
when 'fib' then puts fib(32)
when 'quicksort' then a = numbers; qs(a, 0, a.size - 1); puts check(a)
when 'sort' then a = numbers; a.sort!; puts check(a)
else puts send(ARGV[0]) end
