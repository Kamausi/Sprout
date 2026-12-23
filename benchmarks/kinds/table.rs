use std::{collections::HashMap, fmt::Write};
fn main() {
    let mut text = String::new(); let mut s = 7i64;
    for i in 0..300000 { s = s * 16807 % 2147483647; if i > 0 { text.push('\n'); } write!(text, "item{},{},{},note {}", s % 500, s % 1000, i, i % 13).unwrap(); }
    let mut sums: HashMap<&str, i64> = HashMap::new(); let mut total = 0i64;
    for line in text.split('\n') { let mut f = line.split(','); let name = f.next().unwrap_or(""); let n: i64 = f.next().unwrap_or("0").parse().unwrap_or(0); *sums.entry(name).or_insert(0) += n; total += f.next().unwrap_or("0").parse::<i64>().unwrap_or(0) % 10; }
    println!("{}", total * 1000 + sums.values().max().unwrap() % 1000 + sums.len() as i64);
}
