use std::fmt::Write;
struct Reader<'a> { b: &'a [u8], at: usize }
impl<'a> Reader<'a> {
    fn number(&mut self) -> i64 { let mut n = 0; while self.at < self.b.len() && self.b[self.at].is_ascii_digit() { n = n * 10 + (self.b[self.at] - b'0') as i64; self.at += 1; } n }
    fn factor(&mut self) -> i64 { if self.b[self.at] == b'(' { self.at += 1; let v = self.sum(); self.at += 1; return v; } self.number() }
    fn term(&mut self) -> i64 { let mut v = self.factor(); while self.b[self.at] == b'*' { self.at += 1; v = v * self.factor() % 1000003; } v }
    fn sum(&mut self) -> i64 { let mut v = self.term(); while self.b[self.at] == b'+' || self.b[self.at] == b'-' { let plus = self.b[self.at] == b'+'; self.at += 1; let w = self.term(); v = if plus { v + w } else { v - w }; } v }
}
fn main() {
    let (mut s, mut total) = (7i64, 0i64); let mut t = String::new(); for _ in 0..200000 { s = s * 16807 % 2147483647; write!(t, "{}+{}*({}-{})-{};", s % 100, s % 17, s % 1000, s % 31, s % 5).unwrap(); }
    for _ in 0..10 { let mut r = Reader { b: t.as_bytes(), at: 0 }; while r.at < r.b.len() { total = (total + r.sum()) % 1000000007; r.at += 1; } } println!("{}", total);
}
