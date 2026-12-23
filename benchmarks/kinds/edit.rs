fn word(n: usize, mut s: i64) -> Vec<i64> { (0..n).map(|_| { s = s * 16807 % 2147483647; s % 4 }).collect() }
fn distance(a: &[i64], b: &[i64]) -> i64 {
    let m = b.len(); let mut prev: Vec<i64> = (0..=m as i64).collect(); let mut cur = vec![0i64; m + 1];
    for i in 0..a.len() {
        cur[0] = i as i64 + 1;
        for j in 0..m { cur[j + 1] = (prev[j + 1] + 1).min(cur[j] + 1).min(prev[j] + if a[i] == b[j] { 0 } else { 1 }); }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[m]
}
fn main() { println!("{}", distance(&word(6000, 7), &word(6000, 11))); }
