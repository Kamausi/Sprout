enum Op { Load(usize, i64), Add(usize, usize, usize), Mul(usize, usize, usize), Mod(usize, usize, i64), Less(usize, usize, usize), Jump(usize), Unless(usize, usize), Stop }
use Op::*;
fn run(code: &[Op]) -> i64 {
    let mut r = vec![0i64; 8]; let (mut pc, mut steps) = (0usize, 0i64);
    loop { let op = &code[pc]; pc += 1; steps += 1;
        match *op { Load(d, v) => r[d] = v, Add(d, a, b) => r[d] = r[a] + r[b], Mul(d, a, b) => r[d] = r[a] * r[b], Mod(d, a, m) => r[d] = r[a] % m, Less(d, a, b) => r[d] = (r[a] < r[b]) as i64, Jump(to) => pc = to, Unless(c, to) => if r[c] == 0 { pc = to }, Stop => return r[1] * 100 + steps % 100 } }
}
fn main() { let code = std::hint::black_box(vec![Load(0, 0), Load(1, 7), Load(2, 5000000), Load(3, 1), Load(4, 16807), Less(5, 0, 2), Unless(5, 11), Mul(1, 1, 4), Mod(1, 1, 2147483647), Add(0, 0, 3), Jump(5), Stop]); println!("{}", run(&code)); }
