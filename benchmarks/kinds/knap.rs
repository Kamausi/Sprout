fn main() {
    let (room, mut s) = (100000usize, 7i64); let mut best = vec![0i64; room + 1];
    for _ in 0..400 {
        s = s * 16807 % 2147483647; let w = (100 + s % 900) as usize; s = s * 16807 % 2147483647; let v = 1 + s % 1000;
        for j in (w..=room).rev() { let x = best[j - w] + v; if x > best[j] { best[j] = x; } }
    }
    println!("{}", best[room]);
}
