fn cell(i: i64, j: i64) -> f64 { 1.0 / ((i + j) * (i + j + 1) / 2 + i + 1) as f64 }
fn times(v: &[f64], out: &mut [f64], turned: bool) { for (i, o) in out.iter_mut().enumerate() { let mut sum = 0.0; for (j, x) in v.iter().enumerate() { sum += (if turned { cell(j as i64, i as i64) } else { cell(i as i64, j as i64) }) * x; } *o = sum; } }
fn main() {
    let n = 2000; let (mut u, mut v, mut t) = (vec![1f64; n], vec![0f64; n], vec![0f64; n]);
    for _ in 0..5 { times(&u, &mut t, false); times(&t, &mut v, true); times(&v, &mut t, false); times(&t, &mut u, true); }
    let (mut a, mut b) = (0.0, 0.0); for i in 0..n { a += u[i] * v[i]; b += v[i] * v[i]; } println!("{}", ((a / b).sqrt() * 1e9).round() as i64);
}
