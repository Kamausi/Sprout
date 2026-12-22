fun average(a: Long, b: Long) = (a + b) / 2
fun last(xs: List<Long>) = xs[xs.size]
fun mean(total: Long, count: Long) = total / count
fun walk(n: Long, step: Long): Long { var i = 0L; var steps = 0L; while (i < n) { i += step; steps++ }; return steps }
fun main(v: Array<String>) { val zero = v.size - 1L; val big = 9000000000000000000 + zero
  println(when (v[0]) { "overflow" -> average(big, big); "bounds" -> last(listOf(1, 2, 3)); "divzero" -> mean(10, zero); else -> walk(10, zero) }) }
