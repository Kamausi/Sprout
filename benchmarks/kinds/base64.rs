const L: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn encode(b: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; (b.len() + 2) / 3 * 4];
    for (c, o) in b.chunks_exact(3).zip(out.chunks_exact_mut(4)) { let v = (c[0] as u32) << 16 | (c[1] as u32) << 8 | c[2] as u32; o[0] = L[(v >> 18) as usize]; o[1] = L[(v >> 12 & 63) as usize]; o[2] = L[(v >> 6 & 63) as usize]; o[3] = L[(v & 63) as usize]; }
    out
}
fn decode(b: &[u8], back: &[u8; 256]) -> Vec<u8> {
    let mut out = vec![0u8; b.len() / 4 * 3]; let of = |x: u8| back[x as usize] as u32;
    for (c, o) in b.chunks_exact(4).zip(out.chunks_exact_mut(3)) { let v = of(c[0]) << 18 | of(c[1]) << 12 | of(c[2]) << 6 | of(c[3]); o[0] = (v >> 16) as u8; o[1] = (v >> 8) as u8; o[2] = v as u8; }
    out
}
fn main() {
    let mut back = [0u8; 256]; for i in 0..64 { back[L[i] as usize] = i as u8; }
    let (mut s, mut sum) = (7i64, 0i64); let mut b = vec![0u8; 1_500_000]; for x in b.iter_mut() { s = s * 16807 % 2147483647; *x = (s % 256) as u8; }
    for r in 0..40 { b = decode(&encode(&b), &back); sum += b[r] as i64; }
    for &x in &b { sum += x as i64; } println!("{}", sum);
}
