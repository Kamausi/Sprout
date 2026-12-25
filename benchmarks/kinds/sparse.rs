fn times(starts: &[usize], cols: &[usize], vals: &[f64], x: &[f64], out: &mut [f64]) { for (r, o) in out.iter_mut().enumerate() { let mut sum = 0.0; for k in starts[r]..starts[r + 1] { sum += vals[k] * x[cols[k]]; } *o = sum; } }
fn main() {
    let (n, each, mut s) = (200000usize, 20, 7i64); let (mut starts, mut cols, mut vals) = (vec![0usize], vec![], vec![]); let (mut x, mut y) = (vec![1f64; n], vec![0f64; n]);
    for _ in 0..n { for _ in 0..each { s = s * 16807 % 2147483647; cols.push(s as usize % n); vals.push((s % 100) as f64 / 1000.0); } starts.push(cols.len()); }
    for _ in 0..10 { times(&starts, &cols, &vals, &x, &mut y); std::mem::swap(&mut x, &mut y); } println!("{}", (x.iter().sum::<f64>() * 1000.0).round() as i64);
}
