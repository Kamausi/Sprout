fn root(up: &mut [usize], mut x: usize) -> usize { while up[x] != x { up[x] = up[up[x]]; x = up[x]; } x }
fn main() {
    let (n, mut s) = (1_000_000usize, 7i64); let mut groups = n; let mut up: Vec<usize> = (0..n).collect(); let mut size = vec![1i64; n];
    for _ in 0..2_000_000 {
        s = s * 16807 % 2147483647; let a = root(&mut up, s as usize % n); s = s * 16807 % 2147483647; let c = root(&mut up, s as usize % n);
        if a != c { if size[a] < size[c] { up[a] = c; size[c] += size[a]; } else { up[c] = a; size[a] += size[c]; } groups -= 1; }
    }
    println!("{}", groups);
}
