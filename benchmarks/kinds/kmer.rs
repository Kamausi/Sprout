use std::collections::HashMap;
fn main() {
    let (n, k) = (1_000_000usize, 8usize); let mut s = 7i64; let mut dna = Vec::with_capacity(n); for _ in 0..n { s = s * 16807 % 2147483647; dna.push(b"ACGT"[(s % 1000 * (s % 997) % 4) as usize]); }
    let mut counts: HashMap<&[u8], i64> = HashMap::new(); for piece in dna.windows(k) { *counts.entry(piece).or_insert(0) += 1; }
    println!("{}", counts.values().max().unwrap() * 100000 + counts.len() as i64);
}
