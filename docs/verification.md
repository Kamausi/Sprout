# Contracts and proofs

A contract is a fact about your code that Sprout checks. It is checked at runtime by default.
Run `sprout verify` (the Proofs tab in the playground, or `bin/sprout-verify file.sp`) and
it is proven for every input instead. A proven clause's runtime check is then left out of
the build, so a proven program is as fast as one without contracts.

## The clauses

```
fn clamp(x: int, lo: int, hi: int) -> int
    requires lo <= hi                         # the caller's side
    ensures lo <= result && result <= hi {    # the function's side; `result` is the return value
  if x < lo { return lo }
  if x > hi { return hi }
  x
}
```

- **`requires`** must hold when the function is called. Each call site is proven to meet it.
- **`ensures`** must hold whenever the function returns. A path that fails promises nothing.
- **`invariant`** goes on a `while` or `for` loop. It must hold when the loop starts and stay
  true after every iteration.
- **`assert e`** must hold at that point.
- **`decreases e`** goes on a loop or a recursive function. `e` stays at 0 or above and goes
  down every time round, which proves the loop or recursion ends. Without it, a result is only
  proven correct if the code finishes.

Contracts are pure: they can't change anything, call functions that aren't `<pure>`, or fail.

## Specs about arrays

```
fn largest(xs: [int]) -> int requires len(xs) > 0
    ensures forall i in 0..len(xs): xs[i] <= result
    ensures exists i in 0..len(xs): xs[i] == result { ... }

fn fill(xs: [int], v: int)
    ensures len(xs) == len(old(xs))
    ensures forall i in 0..len(xs): xs[i] == v { ... }
```

- **`forall i in lo..hi: cond`** and **`exists i in lo..hi: cond`** range over a half-open
  range, like `for`. They work only in contracts. At runtime they run as loops.
- **`old(e)`** in an `ensures` is `e` as it was when the function started. At runtime the
  parameters are copied on entry, arrays included.
- **`xs[i]`** in a contract must be inside the array. The prover proves this, taking `&&`,
  `||` and the quantifier's range into account. At runtime, a read outside the array makes
  the contract count as broken. `(xs[i] or 0)` also works when a default is what you mean.

## What the prover knows

- **Integers are mathematical integers in specs.** Every `+ - * /` and negation the program
  runs must also be proven to fit in 64 bits.
- **Each function is proven on its own.** A call is reasoned about through the callee's
  `requires` and `ensures`, not its body.
- **Arrays are shared references.** `var b = a` shares, and a callee can change the arrays you
  pass it. The prover tracks which arrays a call or a loop may change. Everything else keeps
  what was known about it.
- **A new array differs from every existing one.** That covers `[]`, `[a, b]`, `array(n, v)`,
  and a function that returns an array it made itself.
- **`try { a } else { b }`.** The `else` branch runs only when something in `a` can fail, and
  starts from the state before the `try`, because failure undoes `a`'s writes.
- **`x or d`.** When every way `x` can fail is known (bounds, division by zero, `pop` on an
  empty array), `d` is used exactly when one of them happens.

Not verifiable yet: strings, maps, floats, structs and function values. A function that uses
them keeps its contracts as runtime checks, and the report says why.

## Reading a report

```
  ✓  largest: 24 obligations proven, and it always terminates
error: can't prove `ensures result == xs[0]` of 'first_or_zero'
   = help: counterexample: xs = [], result = 0
```

- **A counterexample** is an input that breaks the clause, and it has been checked against the
  exact formula before being shown. Its values are shrunk to the plainest ones that still
  work.
- **"Possible counterexample"** means the solver found one but `forall`/`exists` made it
  impossible to confirm. Treat it as a strong hint.
- **"Gave up"** means it ran out of time or budget. The clause stays a runtime check. A
  stronger invariant usually helps.

## The solver

`src/smt.js` decides the queries `src/verify.js` produces, in plain JavaScript:

- **CDCL search** with watched literals and 1UIP clause learning over the boolean structure.
- **Exact rational simplex** with branch-and-bound for the integer arithmetic.
- **Incremental linearization** for products: McCormick envelopes, secants for squares, and
  order lemmas between products.
- **Quantifiers** become placeholders, each with a witness for its false case and instances at
  the indexes the function reads. Every axiom is valid, so a proof is sound.
- **Each query starts small.** First come the facts connected to the goal, and if those don't
  prove it, everything.

`bin/sprout-verify --z3` sends the same queries to Z3 instead, if it's installed. The two agree
on every example in this repository.
