fn step(a: &[i64], b: &mut [i64], w: usize, h: usize) {
    for y in 0..h {
        let (up, row, down) = ((if y == 0 { h - 1 } else { y - 1 }) * w, y * w, (if y == h - 1 { 0 } else { y + 1 }) * w);
        for x in 0..w {
            let (l, r) = (if x == 0 { w - 1 } else { x - 1 }, if x == w - 1 { 0 } else { x + 1 });
            let n = a[up + l] + a[up + x] + a[up + r] + a[row + l] + a[row + r] + a[down + l] + a[down + x] + a[down + r];
            b[row + x] = if n == 3 || (n == 2 && a[row + x] == 1) { 1 } else { 0 };
        }
    }
}
fn main() {
    let (w, h) = (512, 512); let mut seed = 7i64; let mut a: Vec<i64> = (0..w * h).map(|_| { seed = seed * 16807 % 2147483647; (seed % 3 == 0) as i64 }).collect(); let mut b = vec![0i64; w * h];
    for _ in 0..100 { step(&a, &mut b, w, h); std::mem::swap(&mut a, &mut b); }
    println!("{}", a.iter().sum::<i64>());
}
