fn across(a: &[f64], b: &mut [f64], w: usize) { for (r, o) in a.chunks_exact(w).zip(b.chunks_exact_mut(w)) { for x in 2..w - 2 { o[x] = r[x - 2] * 0.0625 + r[x - 1] * 0.25 + r[x] * 0.375 + r[x + 1] * 0.25 + r[x + 2] * 0.0625; } } }
fn down(a: &[f64], b: &mut [f64], w: usize, h: usize) { for y in 2..h - 2 { let r = |k: usize| &a[(y + k - 2) * w..(y + k - 1) * w]; let (r0, r1, r2, r3, r4) = (r(0), r(1), r(2), r(3), r(4)); let o = &mut b[y * w..(y + 1) * w]; for x in 0..w { o[x] = r0[x] * 0.0625 + r1[x] * 0.25 + r2[x] * 0.375 + r3[x] * 0.25 + r4[x] * 0.0625; } } }
fn main() {
    let (w, h) = (1000, 1000); let mut s = 7i64; let mut a = vec![0f64; w * h]; let mut b = vec![0f64; w * h]; for x in a.iter_mut() { s = s * 16807 % 2147483647; *x = (s % 256) as f64; }
    for _ in 0..10 { across(&a, &mut b, w); down(&b, &mut a, w, h); } println!("{}", a.iter().sum::<f64>().round() as i64);
}
