fn place(row: usize, n: usize, cols: &mut [bool], up: &mut [bool], down: &mut [bool]) -> i64 {
    if row == n { return 1; } let mut ways = 0;
    for c in 0..n { let (u, d) = (row + c, row + n - c); if !cols[c] && !up[u] && !down[d] { cols[c] = true; up[u] = true; down[d] = true; ways += place(row + 1, n, cols, up, down); cols[c] = false; up[u] = false; down[d] = false; } }
    ways
}
fn main() { let n = 11; println!("{}", place(0, n, &mut vec![false; n], &mut vec![false; 2 * n], &mut vec![false; 2 * n + 1])); }
