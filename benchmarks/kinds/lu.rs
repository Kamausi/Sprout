fn solve(a: &mut [f64], b: &mut [f64], n: usize) -> f64 {
    for c in 0..n {
        let mut top = c; for r in c + 1..n { if a[r * n + c].abs() > a[top * n + c].abs() { top = r; } }
        if top != c { for k in 0..n { a.swap(c * n + k, top * n + k); } b.swap(c, top); }
        let (above, below) = a.split_at_mut((c + 1) * n); let row = &above[c * n..]; let bc = b[c];
        for (r, y) in below.chunks_exact_mut(n).zip(b[c + 1..].iter_mut()) { let f = r[c] / row[c]; for (x, &z) in r[c..].iter_mut().zip(&row[c..]) { *x -= f * z; } *y -= f * bc; }
    }
    let mut sum = 0.0; for r in (0..n).rev() { let mut x = b[r]; for k in r + 1..n { x -= a[r * n + k] * b[k]; } b[r] = x / a[r * n + r]; sum += b[r]; } sum
}
fn main() {
    let n = 500; let (mut s, mut total) = (7i64, 0.0); let mut a = vec![0f64; n * n]; let mut b = vec![0f64; n]; let mut next = || { s = s * 16807 % 2147483647; (s % 2000 - 1000) as f64 / 100.0 };
    for _ in 0..4 { for x in a.iter_mut() { *x = next(); } for x in b.iter_mut() { *x = next(); } total += solve(&mut a, &mut b, n); }
    println!("{}", (total * 1000.0).round() as i64);
}
