-- The seven programs of ../programs in Lua: lua bench.lua NAME
local floor, sqrt = math.floor, math.sqrt
local function show(x) return string.format('%.0f', x) end
local function fib(n) if n < 2 then return n end return fib(n - 1) + fib(n - 2) end
local P = {}
function P.fib() return show(fib(32)) end
function P.sieve() local n, f, c = 20000000, {}, 0; for i = 1, n do f[i] = true end; for i = 2, n do if f[i] then c = c + 1; for j = i * i, n, i do f[j] = false end end end; return show(c) end
function P.mandelbrot() local n = 0; for py = 0, 999 do for px = 0, 999 do local cx, cy, x, y, k = px * 3.0 / 1000 - 2, py * 2.0 / 1000 - 1, 0.0, 0.0, 0; while k < 200 and x * x + y * y <= 4 do local t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k = k + 1 end; if k == 200 then n = n + 1 end end end; return show(n) end
local m, x, y, z, vx, vy, vz = {1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451}, {0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165}, {0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641}, {0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181}, {0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322}, {0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295}, {0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870}
local function energy() local e = 0.0; for i = 1, 5 do e = e + 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]); for j = i + 1, 5 do local a, b, c = x[i] - x[j], y[i] - y[j], z[i] - z[j]; e = e - m[i] * m[j] / sqrt(a * a + b * b + c * c) end end; return e end
function P.nbody() local SM, px, py, pz, dt = 4 * 3.141592653589793 * 3.141592653589793, 0.0, 0.0, 0.0, 0.01
  for i = 1, 5 do m[i] = m[i] * SM; vx[i] = vx[i] * 365.24; vy[i] = vy[i] * 365.24; vz[i] = vz[i] * 365.24; px = px + vx[i] * m[i]; py = py + vy[i] * m[i]; pz = pz + vz[i] * m[i] end
  vx[1] = -px / SM; vy[1] = -py / SM; vz[1] = -pz / SM; local e0 = energy()
  for s = 1, 2000000 do
    for i = 1, 5 do for j = i + 1, 5 do local a, b, c = x[i] - x[j], y[i] - y[j], z[i] - z[j]; local d = a * a + b * b + c * c; local g = dt / (d * sqrt(d)); vx[i] = vx[i] - a * m[j] * g; vy[i] = vy[i] - b * m[j] * g; vz[i] = vz[i] - c * m[j] * g; vx[j] = vx[j] + a * m[i] * g; vy[j] = vy[j] + b * m[i] * g; vz[j] = vz[j] + c * m[i] * g end end
    for i = 1, 5 do x[i] = x[i] + dt * vx[i]; y[i] = y[i] + dt * vy[i]; z[i] = z[i] + dt * vz[i] end end
  return '[' .. show(floor(e0 * 1e9 + 0.5)) .. ', ' .. show(floor(energy() * 1e9 + 0.5)) .. ']' end
local function numbers() local a, s = {}, 42; for i = 1, 3000000 do s = s * 16807 % 2147483647; a[i] = s end; return a end
local function check(a) local c = 0; for i = 1, #a, 1000 do c = (c + a[i]) % 1000000007 end; for i = 2, #a do if a[i - 1] > a[i] then os.exit(1) end end; return show(c) end
local function qs(a, l, h) while l < h do local p, i, j = a[floor((l + h) / 2)], l, h; while i <= j do while a[i] < p do i = i + 1 end; while a[j] > p do j = j - 1 end; if i <= j then a[i], a[j] = a[j], a[i]; i = i + 1; j = j - 1 end end; if j - l < h - i then qs(a, l, j); l = i else qs(a, i, h); h = j end end end
function P.quicksort() local a = numbers(); qs(a, 1, #a); return check(a) end
function P.sort() local a = numbers(); table.sort(a); return check(a) end
function P.words() local v, c, s, k, b = {"time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"}, {}, 7, 0, 0; for i = 1, 2000000 do s = s * 16807 % 2147483647; local w = v[s % #v + 1] .. show(s % 97); c[w] = (c[w] or 0) + 1 end; for _, n in pairs(c) do k = k + 1; if n > b then b = n end end; return show(k * 100000 + b) end
print(P[arg[1]]())
