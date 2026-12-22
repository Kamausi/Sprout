local function average(a, b) return (a + b) // 2 end
local function last(xs) return xs[#xs + 1] end
local function mean(total, count) return total // count end
local function walk(n, step) local i, steps = 0, 0; while i < n do i = i + step; steps = steps + 1 end; return steps end
local b, zero = arg[1], #arg - 1; local big = 9000000000000000000 + zero
if b == 'overflow' then print(average(big, big)) elseif b == 'bounds' then print(last({1, 2, 3})) elseif b == 'divzero' then print(mean(10, zero)) else print(walk(10, zero)) end
