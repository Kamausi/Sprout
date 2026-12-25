fn main() {
    let mut d = vec![1i64];
    for f in 2..=8000 { let mut carry = 0; for x in d.iter_mut() { let t = *x * f + carry; *x = t % 1_000_000_000; carry = t / 1_000_000_000; } while carry != 0 { d.push(carry % 1_000_000_000); carry /= 1_000_000_000; } }
    let mut sum = 0; for &x in &d { let mut y = x; while y != 0 { sum += y % 10; y /= 10; } } println!("{}", sum * 10000 + d.len() as i64);
}
