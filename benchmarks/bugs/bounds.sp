# Bug 2: reading one past the end.
fn last(xs: [int]) -> int { xs[len(xs)] }
print(last([1, 2, 3]))
