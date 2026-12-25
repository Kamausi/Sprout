fn fft(re: &mut [f64], im: &mut [f64], cs: &[f64], sn: &[f64], way: f64) {
    let n = re.len(); let mut j = 0;
    for i in 1..n { let mut bit = n / 2; while j & bit != 0 { j ^= bit; bit /= 2; } j ^= bit; if i < j { re.swap(i, j); im.swap(i, j); } }
    let mut size = 2;
    while size <= n {
        let (half, step) = (size / 2, n / size);
        for (r, m) in re.chunks_exact_mut(size).zip(im.chunks_exact_mut(size)) {
            let ((r0, r1), (m0, m1)) = (r.split_at_mut(half), m.split_at_mut(half));
            for k in 0..half { let (c, s) = (cs[k * step], sn[k * step] * way); let (x, y) = (r1[k] * c - m1[k] * s, r1[k] * s + m1[k] * c); r1[k] = r0[k] - x; m1[k] = m0[k] - y; r0[k] += x; m0[k] += y; }
        }
        size *= 2;
    }
}
fn main() {
    let n = 262144usize; let mut s = 7i64; let mut re = vec![0f64; n]; let mut im = vec![0f64; n];
    for x in re.iter_mut() { s = s * 16807 % 2147483647; *x = (s % 1000) as f64 / 1000.0; }
    let angle = |i: usize| -2.0 * std::f64::consts::PI * i as f64 / n as f64; let cs: Vec<f64> = (0..n / 2).map(|i| angle(i).cos()).collect(); let sn: Vec<f64> = (0..n / 2).map(|i| angle(i).sin()).collect();
    for _ in 0..5 { fft(&mut re, &mut im, &cs, &sn, 1.0); fft(&mut re, &mut im, &cs, &sn, -1.0); for x in re.iter_mut() { *x /= n as f64; } for x in im.iter_mut() { *x /= n as f64; } }
    println!("{}", (re.iter().sum::<f64>() * 1000.0).round() as i64);
}
