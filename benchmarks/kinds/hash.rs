fn main() {
    let mut k: Vec<u32> = vec![]; let mut p = 2u32;
    while k.len() < 64 { if (2..).take_while(|d| d * d <= p).all(|d| p % d != 0) { let r = (p as f64).powf(1.0 / 3.0); k.push(((r - r.floor()) * 4294967296.0).floor() as u32); } p += 1; }
    let mut h: [u32; 8] = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]; let mut w = [0u32; 64]; let mut s = 7i64;
    for _ in 0..125000 {
        for i in 0..16 { s = s * 16807 % 2147483647; w[i] = s as u32; }
        for i in 16..64 { let (x, y) = (w[i - 15], w[i - 2]); w[i] = w[i - 16].wrapping_add(x.rotate_right(7) ^ x.rotate_right(18) ^ x >> 3).wrapping_add(w[i - 7]).wrapping_add(y.rotate_right(17) ^ y.rotate_right(19) ^ y >> 10); }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let t1 = hh.wrapping_add(e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25)).wrapping_add((e & f) ^ (!e & g)).wrapping_add(k[i]).wrapping_add(w[i]);
            let t2 = (a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22)).wrapping_add((a & b) ^ (a & c) ^ (b & c));
            hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) { *x = x.wrapping_add(y); }
    }
    println!("{}", (h[0] & 65535) as i64 * 65536 + (h[7] & 65535) as i64);
}
