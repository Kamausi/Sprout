fn main() {
    let n: usize = 20000000; let mut f = vec![true; n + 1]; let mut count = 0i64;
    let mut i = 2; while i <= n { if f[i] { count += 1; let mut j = i * i; while j <= n { f[j] = false; j += i; } } i += 1; }
    println!("{}", count);
}
