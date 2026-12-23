fn put(hk: &mut Vec<i64>, hv: &mut Vec<i64>, k: i64, v: i64) { hk.push(k); hv.push(v); let mut i = hk.len() - 1; while i > 0 { let up = (i - 1) / 2; if hk[up] <= hk[i] { break; } hk.swap(i, up); hv.swap(i, up); i = up; } }
fn take(hk: &mut Vec<i64>, hv: &mut Vec<i64>) {
    let (k, v) = (hk.pop().unwrap(), hv.pop().unwrap()); let n = hk.len(); if n == 0 { return; } hk[0] = k; hv[0] = v; let mut i = 0;
    loop { let mut c = 2 * i + 1; if c >= n { break; } if c + 1 < n && hk[c + 1] < hk[c] { c += 1; } if hk[i] <= hk[c] { break; } hk.swap(i, c); hv.swap(i, c); i = c; }
}
fn main() {
    let w = 700i64; let mut s = 7i64; let cost: Vec<i64> = (0..w * w).map(|_| { s = s * 16807 % 2147483647; s % 9 + 1 }).collect(); let mut dist = vec![1000000000i64; (w * w) as usize]; let (mut hk, mut hv) = (vec![], vec![]);
    dist[0] = 0; put(&mut hk, &mut hv, 0, 0);
    while !hk.is_empty() {
        let (d, at) = (hk[0], hv[0]); take(&mut hk, &mut hv); if d > dist[at as usize] { continue; } let x = at % w;
        for dir in 0..4 { let to = match dir { 0 => at - w, 1 => at + w, 2 => if x > 0 { at - 1 } else { -1 }, _ => if x < w - 1 { at + 1 } else { -1 } };
            if to >= 0 && to < w * w { let nd = d + cost[to as usize]; if nd < dist[to as usize] { dist[to as usize] = nd; put(&mut hk, &mut hv, nd, to); } } }
    }
    println!("{}", dist.iter().fold(0, |t, d| (t + d) % 1000000007));
}
