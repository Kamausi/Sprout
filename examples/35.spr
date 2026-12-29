# The math library: random numbers that replay, statistics, and matrices.
import rand
import stats
import matrix

let r = rand.seeded(42)
var rolls: [float] = []
for i in 0..10000 { push(rolls, float(rand.between(r, 1, 7))) }
print("dice:", stats.histogram(rolls, 1.0, 7.0, 6), stats.mean(rolls), stats.median(rolls))

var heights: [float] = []
for i in 0..5000 { push(heights, rand.normal(r, 170.0, 10.0)) }
print("heights:", stats.mean(heights), stats.stdev(heights), stats.quantile(heights, 0.9))

let deck = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
rand.shuffle(r, deck)
print(deck, rand.unit(r), rand.chance(r, 0.5), rand.exponential(r, 2.0))
print(stats.sum([1e100, 1.0, -1e100]), 1e100 + 1.0 - 1e100)

if let line = stats.fit([1.0, 2.0, 3.0, 4.0], [2.1, 3.9, 6.2, 7.8]) { print(line.slope, line.start, line.r) }
print(if let line = stats.fit([1.0, 1.0], [2.0, 3.0]) { "a line" } else { "no line" })

let a = matrix.of([[2.0, 1.0, -1.0], [-3.0, -1.0, 2.0], [-2.0, 1.0, 2.0]]) or matrix.identity(3)
print(matrix.solve(a, [8.0, -11.0, -3.0]) or [], matrix.det(a))
if let back = matrix.inverse(a) { print(matrix.mul(a, back).data) }
print(matrix.solve(matrix.zeros(2, 2), [1.0, 2.0]) or [], matrix.transpose(a).data, matrix.at(a, 0, 3) or -1.0)
