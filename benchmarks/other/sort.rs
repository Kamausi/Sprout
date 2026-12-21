fn main() {
    let n = 3000000usize; let mut a = vec![0i64; n]; let mut seed: i64 = 42;
    for i in 0..n { seed = (seed * 16807) % 2147483647; a[i] = seed; }
    a.sort_unstable();
    let mut check = 0i64; for i in 0..n { if i % 1000 == 0 { check = (check + a[i]) % 1000000007; } }
    for i in 1..n { if a[i - 1] > a[i] { std::process::exit(1); } }
    println!("{}", check);
}
