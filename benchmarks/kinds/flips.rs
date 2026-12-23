fn main() {
    let n = 10usize; let mut p: Vec<i64> = (0..n as i64).collect(); let mut q = vec![0i64; n]; let mut count = vec![0usize; n]; let (mut most, mut check, mut r, mut round) = (0i64, 0i64, n, 0);
    loop {
        while r != 1 { count[r - 1] = r; r -= 1; }
        q.copy_from_slice(&p); let mut flips = 0;
        while q[0] != 0 { let k = q[0] as usize; q[..=k].reverse(); flips += 1; }
        most = most.max(flips); if round % 2 == 0 { check += flips } else { check -= flips }
        loop {
            if r == n { println!("{}", check * 100 + most); return; }
            let first = p[0]; for i in 0..r { p[i] = p[i + 1]; } p[r] = first; count[r] -= 1; if count[r] > 0 { break; } r += 1;
        }
        round += 1;
    }
}
