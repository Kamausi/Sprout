# The seven programs of ../programs in Julia: julia -O3 bench.jl NAME [inside]
# Hot loops use @inbounds, as fast Julia code does. With "inside", also says on stderr how long the best of 5
# calls took, without starting Julia or compiling.
using Printf
fib(n::Int) = n < 2 ? n : fib(n - 1) + fib(n - 2)
function sieve(n::Int)
    f = fill(true, n); c = 0
    @inbounds for i in 2:n
        if f[i]; c += 1; j = i * i; while j <= n; f[j] = false; j += i; end; end
    end
    c
end
function mandelbrot()
    n = 0
    for py in 0:999, px in 0:999
        cx = px * 3.0 / 1000 - 2; cy = py * 2.0 / 1000 - 1; x = 0.0; y = 0.0; k = 0
        while k < 200 && x * x + y * y <= 4.0; t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k += 1; end
        n += k == 200
    end
    n
end
function energy(m, x, y, z, vx, vy, vz)
    e = 0.0
    @inbounds for i in 1:5
        e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i])
        for j in i+1:5; a = x[i] - x[j]; b = y[i] - y[j]; c = z[i] - z[j]; e -= m[i] * m[j] / sqrt(a * a + b * b + c * c); end
    end
    e
end
function advance!(m, x, y, z, vx, vy, vz, steps, dt)
    @inbounds for s in 1:steps
        for i in 1:5, j in i+1:5
            a = x[i] - x[j]; b = y[i] - y[j]; c = z[i] - z[j]; d = a * a + b * b + c * c; g = dt / (d * sqrt(d))
            vx[i] -= a * m[j] * g; vy[i] -= b * m[j] * g; vz[i] -= c * m[j] * g
            vx[j] += a * m[i] * g; vy[j] += b * m[i] * g; vz[j] += c * m[i] * g
        end
        for i in 1:5; x[i] += dt * vx[i]; y[i] += dt * vy[i]; z[i] += dt * vz[i]; end
    end
end
function nbody()
    SM = 4.0 * 3.141592653589793 * 3.141592653589793; D = 365.24
    m = [1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451] .* SM
    x = [0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165]
    y = [0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641]
    z = [0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181]
    vx = [0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322] .* D
    vy = [0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295] .* D
    vz = [0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870] .* D
    px = 0.0; py = 0.0; pz = 0.0
    for i in 1:5; px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i]; end
    vx[1] = -px / SM; vy[1] = -py / SM; vz[1] = -pz / SM
    a = energy(m, x, y, z, vx, vy, vz); advance!(m, x, y, z, vx, vy, vz, 2000000, 0.01); b = energy(m, x, y, z, vx, vy, vz)
    @sprintf("[%d, %d]", floor(Int, a * 1e9 + 0.5), floor(Int, b * 1e9 + 0.5))
end
function numbers()
    a = Vector{Int}(undef, 3000000); s = 42
    @inbounds for i in eachindex(a); s = s * 16807 % 2147483647; a[i] = s; end
    a
end
function check(a)
    c = 0
    @inbounds for i in 1:1000:length(a); c = (c + a[i]) % 1000000007; end
    issorted(a) ? c : error("not sorted")
end
function qs!(a::Vector{Int}, l::Int, h::Int)
    @inbounds while l < h
        p = a[(l + h) >> 1]; i = l; j = h
        while i <= j
            while a[i] < p; i += 1; end
            while a[j] > p; j -= 1; end
            if i <= j; a[i], a[j] = a[j], a[i]; i += 1; j -= 1; end
        end
        if j - l < h - i; qs!(a, l, j); l = i; else; qs!(a, i, h); h = j; end
    end
end
quicksort() = (a = numbers(); qs!(a, 1, length(a)); check(a))
sorting() = (a = numbers(); sort!(a); check(a))
function words()
    v = split("time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact")
    c = Dict{String,Int}(); s = 7
    for _ in 1:2000000; s = s * 16807 % 2147483647; w = string(v[s % length(v) + 1], s % 97); c[w] = get(c, w, 0) + 1; end
    length(c) * 100000 + maximum(values(c))
end
const P = Dict("fib" => () -> fib(32), "sieve" => () -> sieve(20000000), "mandelbrot" => mandelbrot, "nbody" => nbody, "quicksort" => quicksort, "sort" => sorting, "words" => words)
function main()
    f = P[ARGS[1]]
    println(f())
    if length(ARGS) > 1; @printf(stderr, "inside: %.1f ms\n", minimum(@elapsed(f()) for _ in 1:5) * 1000); end
end
main()
