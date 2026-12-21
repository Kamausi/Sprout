fn walk(n: i64, step: i64) -> i64 { let mut i = 0; let mut steps = 0; while i < n { i += step; steps += 1; } steps }
fn main() { println!("{}", walk(10, std::env::args().count() as i64 - 1)); }
