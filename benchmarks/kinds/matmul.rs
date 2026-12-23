fn make(n: usize, k: i64) -> Vec<f64> { (0..(n * n) as i64).map(|i| ((i * k + 1) % 97) as f64 / 7.0).collect() }
fn mul(a: &[f64], b: &[f64], n: usize) -> Vec<f64> {
    let mut c = vec![0.0; n * n];
    for i in 0..n { for k in 0..n { let x = a[i * n + k]; for j in 0..n { c[i * n + j] += x * b[k * n + j]; } } }
    c
}
fn main() { let n = 500; let c = mul(&make(n, 3), &make(n, 5), n); let mut t = 0.0; for x in &c { t += x; } println!("{}", t.floor() as i64); }
