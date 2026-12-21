fn mean(total: i64, count: i64) -> i64 { total / count }
fn main() { println!("{}", mean(10, std::env::args().count() as i64 - 1)); }
