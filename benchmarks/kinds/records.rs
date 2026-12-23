struct Body { x: f64, y: f64, vx: f64, vy: f64, hits: i64 }
fn step(bs: &mut [Body], dt: f64) {
    for b in bs.iter_mut() {
        b.x += b.vx * dt; b.y += b.vy * dt;
        if b.x < 0.0 || b.x > 100.0 { b.vx = -b.vx; b.hits += 1; }
        if b.y < 0.0 || b.y > 100.0 { b.vy = -b.vy; b.hits += 1; }
    }
}
fn main() {
    let mut bs = Vec::new(); let mut seed = 7i64;
    for _ in 0..100000 {
        seed = seed * 16807 % 2147483647; let a = (seed % 1000) as f64 / 10.0 + 0.05; seed = seed * 16807 % 2147483647;
        bs.push(Body { x: a, y: (seed % 1000) as f64 / 10.0 + 0.05, vx: (seed % 701) as f64 / 97.0 - 3.6, vy: (seed % 1103) as f64 / 101.0 - 5.4, hits: 0 });
    }
    for _ in 0..200 { step(&mut bs, 0.0517); }
    let hits: i64 = bs.iter().map(|b| b.hits).sum(); let mut sum = 0.0; for b in &bs { sum += b.x + b.y; }
    println!("{}", hits * 1000 + sum.floor() as i64 % 1000);
}
