fn main() {
    let n = 500; let mut s = 7i64; let mut d = vec![0i64; n * n]; for x in d.iter_mut() { s = s * 16807 % 2147483647; *x = if s % 5 == 0 { 1 + s % 1000 } else { 1000000 }; } for i in 0..n { d[i * n + i] = 0; }
    for k in 0..n { let row = d[k * n..(k + 1) * n].to_vec(); for r in d.chunks_exact_mut(n) { let a = r[k]; for (x, &y) in r.iter_mut().zip(&row) { if a + y < *x { *x = a + y; } } } }
    println!("{}", d.iter().sum::<i64>());
}
