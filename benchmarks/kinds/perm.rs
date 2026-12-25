fn next(p: &mut [i64]) -> bool {
    let n = p.len(); let mut i = n - 1; while i > 0 && p[i - 1] >= p[i] { i -= 1; } if i == 0 { return false; }
    let mut j = n - 1; while p[j] <= p[i - 1] { j -= 1; } p.swap(i - 1, j); p[i..].reverse(); true
}
fn main() {
    let mut p: Vec<i64> = (0..10).collect(); let mut best = 0;
    loop { let mut sum = 0; for (i, &x) in p.iter().enumerate() { let i = i as i64; sum += x * i * (i % 3 + 1); } if sum > best { best = sum; } if !next(&mut p) { break; } } println!("{}", best);
}
