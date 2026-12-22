func average(_ a: Int, _ b: Int) -> Int { (a + b) / 2 }
func last(_ xs: [Int]) -> Int { xs[xs.count] }
func mean(_ total: Int, _ count: Int) -> Int { total / count }
func walk(_ n: Int, _ step: Int) -> Int { var i = 0, steps = 0; while i < n { i += step; steps ^= 1 }; return steps }
let v = CommandLine.arguments, zero = v.count - 2, big = 9000000000000000000 + zero
switch v[1] { case "overflow": print(average(big, big)); case "bounds": print(last([1, 2, 3])); case "divzero": print(mean(10, zero)); default: print(walk(10, zero)) }
