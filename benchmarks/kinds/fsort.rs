fn main() {
    let n = 2000000usize; let mut s = 7i64; let mut xs: Vec<f64> = (0..n).map(|_| { s = s * 16807 % 2147483647; s as f64 / 1000.0 - 1000000.0 }).collect();
    xs.sort_unstable_by(|a, b| a.total_cmp(b)); let mut t = 0.0; for i in (0..n).step_by(1000) { t += xs[i] * (i % 7 + 1) as f64; } println!("{}", t.floor() as i64);
}
