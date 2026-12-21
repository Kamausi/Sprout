fn qs(a: &mut [i64], lo: i64, hi: i64) {
    let (mut l, mut h) = (lo, hi);
    while l < h {
        let p = a[((l + h) / 2) as usize]; let (mut i, mut j) = (l, h);
        while i <= j { while a[i as usize] < p { i += 1; } while a[j as usize] > p { j -= 1; } if i <= j { a.swap(i as usize, j as usize); i += 1; j -= 1; } }
        if j - l < h - i { qs(a, l, j); l = i; } else { qs(a, i, h); h = j; }
    }
}
fn main() {
    let n = 3000000usize; let mut a = vec![0i64; n]; let mut seed: i64 = 42;
    for i in 0..n { seed = (seed * 16807) % 2147483647; a[i] = seed; }
    qs(&mut a, 0, n as i64 - 1);
    let mut check = 0i64; for i in 0..n { if i % 1000 == 0 { check = (check + a[i]) % 1000000007; } }
    for i in 1..n { if a[i - 1] > a[i] { std::process::exit(1); } }
    println!("{}", check);
}
