#[derive(Clone, Copy)] struct Item { key: i64, at: i64, #[allow(dead_code)] weight: f64 }
fn main() {
    let n = 600000usize; let mut s = 7i64; let mut a: Vec<Item> = (0..n).map(|i| { s = s * 16807 % 2147483647; Item { key: s % 100000, at: i as i64, weight: (s % 10) as f64 } }).collect(); let mut b = a.clone();
    let mut width = 1;
    while width < n {
        let mut lo = 0;
        while lo < n { let (mid, hi) = (n.min(lo + width), n.min(lo + 2 * width)); let (mut i, mut j) = (lo, mid); for k in lo..hi { if i < mid && (j >= hi || a[i].key <= a[j].key) { b[k] = a[i]; i += 1; } else { b[k] = a[j]; j += 1; } } lo += 2 * width; }
        std::mem::swap(&mut a, &mut b); width *= 2;
    }
    let mut sum = 0; for x in &a { sum = (sum * 31 + x.at) % 1000003; } println!("{}", sum);
}
