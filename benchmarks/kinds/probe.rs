struct Table { keys: Vec<i64>, counts: Vec<i64>, mask: usize }
impl Table {
    fn place(&self, key: i64) -> usize { let mut at = ((key * 40503) as i32 >> 4) as usize & self.mask; while self.keys[at] != 0 && self.keys[at] != key { at = (at + 1) & self.mask; } at }
}
fn main() {
    let room = 1048576usize; let mut s = 7i64; let mut t = Table { keys: vec![0; room], counts: vec![0; room], mask: room - 1 };
    for _ in 0..4_000_000 { s = s * 16807 % 2147483647; let key = s % 600000 + 1; let at = t.place(key); t.keys[at] = key; t.counts[at] += 1; }
    let mut sum = 0; for key in 1..=600000 { sum += t.counts[t.place(key)] * (key % 7); } println!("{}", sum);
}
