def average(a, b) = (a + b) / 2
def last(xs) = xs[xs.size]
def mean(total, count) = total / count
def walk(n, step) = (i = steps = 0; while i < n do i += step; steps += 1 end; steps)
zero = ARGV.size - 1; big = 9000000000000000000 + zero
p({ 'overflow' => -> { average(big, big) }, 'bounds' => -> { last([1, 2, 3]) }, 'divzero' => -> { mean(10, zero) }, 'loop' => -> { walk(10, zero) } }[ARGV[0]].())
