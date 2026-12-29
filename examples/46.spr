# As in 45, when the change comes through a function value, or while the function waits.
struct Box { x: int }
var home = Box { x: 1 }
fn through(b: Box, f: fn() -> int) -> int { let a = f(); a * 0 + b.x }
print(through(home, fn() -> int { home.x += 1; home.x }), home.x)

fn waits(b: Box) -> int <suspends> { sleep(0.01); b.x }
fn changes() -> int <suspends> { home.x += 1; home.x }
let both = sync { waits(home); changes() }
print(both, home.x)
