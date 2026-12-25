fn crc(t: &[u32; 256], b: &[u8]) -> u32 { let mut c = !0u32; for &x in b { c = t[((c ^ x as u32) & 255) as usize] ^ (c >> 8); } !c }
fn main() {
    let mut t = [0u32; 256]; for n in 0..256u32 { let mut c = n; for _ in 0..8 { c = if c & 1 == 1 { (c >> 1) ^ 0xEDB88320 } else { c >> 1 }; } t[n as usize] = c; }
    let mut s = 7i64; let mut b = vec![0u8; 1_000_000]; for x in b.iter_mut() { s = s * 16807 % 2147483647; *x = (s & 255) as u8; }
    let mut x = 0u32; for r in 0..100 { b[r] = r as u8; x ^= crc(&t, &b); } println!("{}", x as i32);
}
