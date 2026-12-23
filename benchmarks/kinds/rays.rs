#[derive(Clone, Copy)] struct V { x: f64, y: f64, z: f64 }
fn add(a: V, b: V) -> V { V { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z } }
fn sub(a: V, b: V) -> V { V { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z } }
fn mul(a: V, k: f64) -> V { V { x: a.x * k, y: a.y * k, z: a.z * k } }
fn dot(a: V, b: V) -> f64 { a.x * b.x + a.y * b.y + a.z * b.z }
fn norm(a: V) -> V { mul(a, 1.0 / dot(a, a).sqrt()) }
struct Ball { at: V, r: f64, shine: f64 }
fn hit(b: &Ball, from: V, dir: V) -> f64 {
    let o = sub(b.at, from); let along = dot(o, dir); let d = dot(o, o) - along * along; let rr = b.r * b.r;
    if along < 0.0 || d > rr { return -1.0; }
    let h = along - (rr - d).sqrt(); if h > 0.001 { h } else { -1.0 }
}
fn trace(balls: &[Ball], from: V, dir: V, depth: i32) -> f64 {
    let mut best = 1000000.0; let mut which = None;
    for b in balls { let t = hit(b, from, dir); if t > 0.0 && t < best { best = t; which = Some(b); } }
    let Some(b) = which else { return 0.5 + 0.5 * dir.y };
    let p = add(from, mul(dir, best)); let n = norm(sub(p, b.at)); let light = norm(V { x: 1.0, y: 1.0, z: -1.0 });
    let mut c = dot(n, light).max(0.0) * (1.0 - b.shine);
    if depth > 0 && b.shine > 0.0 { let r = sub(dir, mul(n, 2.0 * dot(dir, n))); c += b.shine * trace(balls, p, r, depth - 1); }
    c
}
fn main() {
    let w = 700; let balls: Vec<Ball> = (0..8).map(|i| Ball { at: V { x: (i % 3) as f64 * 2.0 - 2.0, y: (i / 3) as f64 * 2.0 - 2.0, z: 5.0 + (i % 2) as f64 }, r: 0.9, shine: (i % 4) as f64 * 0.25 }).collect();
    let mut sum = 0.0;
    for y in 0..w { for x in 0..w { let dir = norm(V { x: x as f64 / w as f64 - 0.5, y: 0.5 - y as f64 / w as f64, z: 0.7 }); sum += trace(&balls, V { x: 0.0, y: 0.0, z: -1.0 }, dir, 3); } }
    println!("{}", (sum * 1000.0).floor() as i64);
}
