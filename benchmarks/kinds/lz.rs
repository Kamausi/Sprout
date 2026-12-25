fn pack(b: &[u8]) -> Vec<i32> {
    let n = b.len(); let mut heads = vec![-1i64; 65536]; let mut out = Vec::new(); let mut i = 0;
    while i < n {
        let mut best = 0;
        if i + 3 < n {
            let h = (b[i] as i64 * 2654435 + b[i + 1] as i64 * 40503 + b[i + 2] as i64 * 257) as usize >> 6 & 65535; let at = heads[h]; heads[h] = i as i64;
            if at >= 0 { let at = at as usize; while i + best < n && best < 255 && b[at + best] == b[i + best] { best += 1; } if best >= 4 { out.push(256 + best as i32); out.push((i - at) as i32); } }
        }
        if best < 4 { out.push(b[i] as i32); i += 1; } else { i += best; }
    }
    out
}
fn unpack(p: &[i32], n: usize) -> Vec<u8> { let mut out = Vec::with_capacity(n); let mut i = 0; while i < p.len() { let x = p[i]; if x < 256 { out.push(x as u8); i += 1; } else { let from = out.len() - p[i + 1] as usize; for k in 0..(x - 256) as usize { let y = out[from + k]; out.push(y); } i += 2; } } out }
fn main() {
    let n = 2_000_000usize; let (mut s, mut sum) = (7i64, 0i64); let mut b = vec![0u8; n];
    for i in 0..n { s = s * 16807 % 2147483647; b[i] = if i > 1000 && s % 16 != 0 { b[i - 1 - (s % 3 * 300) as usize] } else { (s % 251) as u8 }; }
    for r in 0..8 { b[r] = r as u8; let p = pack(&b); let u = unpack(&p, n); sum += p.len() as i64 + u[n - 1 - r] as i64; } println!("{}", sum);
}
