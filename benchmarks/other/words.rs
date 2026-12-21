use std::collections::HashMap;
fn main() {
    let vocab: Vec<&str> = "time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact".split(' ').collect();
    let mut counts: HashMap<String, i64> = HashMap::new(); let mut seed: i64 = 7;
    for _ in 0..2000000 { seed = (seed * 16807) % 2147483647; let w = format!("{}{}", vocab[(seed % vocab.len() as i64) as usize], seed % 97); *counts.entry(w).or_insert(0) += 1; }
    let best = counts.values().copied().max().unwrap_or(0);
    println!("{}", counts.len() as i64 * 100000 + best);
}
