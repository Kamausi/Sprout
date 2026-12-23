struct T { l: Option<Box<T>>, r: Option<Box<T>> }
fn build(d: u32) -> Option<Box<T>> { Some(Box::new(if d == 0 { T { l: None, r: None } } else { T { l: build(d - 1), r: build(d - 1) } })) }
fn count(t: &Option<Box<T>>) -> i64 { match t { None => 0, Some(n) => 1 + count(&n.l) + count(&n.r) } }
fn main() {
    let depth = 16; let keep = build(depth); let mut total = 0i64; let mut d = 4;
    while d <= depth { let rounds = 1i64 << (depth - d + 4); let mut sum = 0; for _ in 0..rounds { sum += count(&build(d)); } total = (total * 31 + sum) % 1000000007; d += 4; }
    println!("{}", total + count(&keep));
}
