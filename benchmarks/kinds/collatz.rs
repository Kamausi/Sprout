fn chain(mut n: i64) -> i64 { let mut steps = 0; while n != 1 { n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 }; steps += 1; } steps }
fn main() { let (mut best, mut at) = (0, 0); for i in 1..2000000 { let s = chain(i); if s > best { best = s; at = i; } } println!("{}", at * 1000 + best); }
