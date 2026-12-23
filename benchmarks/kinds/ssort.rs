fn main() {
    let n = 300000usize; let mut s = 7i64; let mut xs: Vec<String> = (0..n).map(|i| { s = s * 16807 % 2147483647; format!("k{}-{}", s % 1000000, i % 10) }).collect();
    xs.sort_unstable(); let mut t = 0i64; for i in (0..n).step_by(100) { t = (t * 31 + xs[i][1..3].parse::<i64>().unwrap_or(0) + xs[i].len() as i64) % 1000000007; } println!("{}", t);
}
