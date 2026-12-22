# The seven programs of ../programs in R: Rscript bench.R NAME
fib <- function(n) if (n < 2) n else fib(n - 1) + fib(n - 2)
sieve <- function() { n <- 20000000L; f <- rep(TRUE, n); k <- 0L; for (i in 2:n) if (f[i]) { k <- k + 1L; if (i <= 4472L) { j <- i * i; while (j <= n) { f[j] <- FALSE; j <- j + i } } }; k }
mandelbrot <- function() { n <- 0; for (py in 0:999) for (px in 0:999) { cx <- px * 3 / 1000 - 2; cy <- py * 2 / 1000 - 1; x <- 0; y <- 0; k <- 0; while (k < 200 && x * x + y * y <= 4) { t <- x * x - y * y + cx; y <- 2 * x * y + cy; x <- t; k <- k + 1 }; if (k == 200) n <- n + 1 }; n }
energy <- function(m, x, y, z, vx, vy, vz) { e <- 0; for (i in 1:5) { e <- e + 0.5 * m[i] * (vx[i]^2 + vy[i]^2 + vz[i]^2); if (i < 5) for (j in (i + 1):5) e <- e - m[i] * m[j] / sqrt((x[i] - x[j])^2 + (y[i] - y[j])^2 + (z[i] - z[j])^2) }; e }
nbody <- function() { SM <- 4 * 3.141592653589793 * 3.141592653589793; dt <- 0.01
  m <- c(1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451) * SM; x <- c(0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165); y <- c(0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641); z <- c(0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181); vx <- c(0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322) * 365.24; vy <- c(0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295) * 365.24; vz <- c(0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870) * 365.24
  add <- function(v) { s <- 0; for (i in 1:5) s <- s + v[i] * m[i]; s }; vx[1] <- -add(vx) / SM; vy[1] <- -add(vy) / SM; vz[1] <- -add(vz) / SM; e0 <- energy(m, x, y, z, vx, vy, vz)
  for (s in 1:2000000) {
    for (i in 1:4) for (j in (i + 1):5) { a <- x[i] - x[j]; b <- y[i] - y[j]; c <- z[i] - z[j]; d <- a * a + b * b + c * c; g <- dt / (d * sqrt(d)); vx[i] <- vx[i] - a * m[j] * g; vy[i] <- vy[i] - b * m[j] * g; vz[i] <- vz[i] - c * m[j] * g; vx[j] <- vx[j] + a * m[i] * g; vy[j] <- vy[j] + b * m[i] * g; vz[j] <- vz[j] + c * m[i] * g }
    for (i in 1:5) { x[i] <- x[i] + dt * vx[i]; y[i] <- y[i] + dt * vy[i]; z[i] <- z[i] + dt * vz[i] } }
  sprintf('[%.0f, %.0f]', floor(e0 * 1e9 + 0.5), floor(energy(m, x, y, z, vx, vy, vz) * 1e9 + 0.5)) }
numbers <- function() { a <- numeric(3000000); s <- 42; for (i in seq_along(a)) { s <- (s * 16807) %% 2147483647; a[i] <- s }; a }
check <- function(a) { if (is.unsorted(a)) quit(status = 1); k <- 0; for (i in seq(1, length(a), 1000)) k <- (k + a[i]) %% 1000000007; k }
quicksort <- function() { a <- numbers()
  qs <- function(l, h) { while (l < h) { p <- a[(l + h) %/% 2]; i <- l; j <- h; while (i <= j) { while (a[i] < p) i <- i + 1; while (a[j] > p) j <- j - 1; if (i <= j) { t <- a[i]; a[i] <<- a[j]; a[j] <<- t; i <- i + 1; j <- j - 1 } }; if (j - l < h - i) { qs(l, j); l <- i } else { qs(i, h); h <- j } } }
  qs(1, length(a)); check(a) }
words <- function() { v <- c("time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"); w <- character(2000000); s <- 7; for (i in seq_along(w)) { s <- (s * 16807) %% 2147483647; w[i] <- paste0(v[s %% 25 + 1], s %% 97) }; k <- table(w); length(k) * 100000 + max(k) }
p <- commandArgs(TRUE)[1]; r <- switch(p, fib = fib(32), sieve = sieve(), mandelbrot = mandelbrot(), nbody = nbody(), quicksort = quicksort(), sort = check(sort(numbers())), words = words())
cat(if (is.character(r)) r else sprintf('%.0f', r), '\n')
