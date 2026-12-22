average <- function(a, b) (a + b) %/% 2L
last <- function(xs) xs[length(xs) + 1]
mean_of <- function(total, count) total %/% count
walk <- function(n, step) { i <- 0L; steps <- 0L; while (i < n) { i <- i + step; steps <- bitwXor(steps, 1L) }; steps }
v <- commandArgs(TRUE); zero <- length(v) - 1L; big <- 2000000000L + zero   # R's ints have 32 bits
print(switch(v[1], overflow = average(big, big), bounds = last(1:3), divzero = mean_of(10L, zero), walk(10L, zero)))
