fn average(a: i64, b: i64) -> i64 { (a + b) / 2 }
fn main() { let a: i64 = std::env::args().count() as i64 * 9000000000000000000; println!("{}", average(a, a)); }
