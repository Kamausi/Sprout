fn main() {
    let (size, iters) = (1000, 200); let mut inside = 0i64;
    for py in 0..size { for px in 0..size {
        let cx = px as f64 * 3.0 / size as f64 - 2.0; let cy = py as f64 * 2.0 / size as f64 - 1.0;
        let (mut x, mut y, mut k) = (0.0f64, 0.0f64, 0);
        while k < iters && x * x + y * y <= 4.0 { let t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k += 1; }
        if k == iters { inside += 1; }
    } }
    println!("{}", inside);
}
