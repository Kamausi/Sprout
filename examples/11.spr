# comptime: run ordinary Sprout functions while compiling, and bake the result into the program.
# Lookup tables, parsed config, precomputed answers: zero cost when the program runs.
fn fib(n: int) -> int { if n < 2 { n } else { fib(n - 1) + fib(n - 2) } }

fn sine_table(n: int) -> [float] {
  var t: [float] = []
  for i in 0..n { push(t, sin(float(i) * 2.0 * PI / float(n))) }
  t
}

struct Level { name: str, width: int, height: int, gravity: float }

let FIB_30 = comptime fib(30)           # computed once, by the compiler
let SINES = comptime sine_table(16)
let START = comptime {
  let w = 40 * 8
  Level { name: "level " + str(w / 40), width: w, height: w * 9 / 16, gravity: 9.81 }
}

print("fib(30) =", FIB_30)
print("sin at 1/8 turn:", SINES[2] or 0.0)
print(START)
# The JS tab shows the result: the program holds 832040, not a call to fib.
