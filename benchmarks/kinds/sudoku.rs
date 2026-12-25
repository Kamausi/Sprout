struct Board { cells: [i64; 81], rows: [i64; 9], cols: [i64; 9], boxes: [i64; 9], tries: i64 }
fn fill(b: &mut Board) -> bool {
    let (mut at, mut few, mut free) = (99usize, 10, 0i64);
    for i in 0..81 { if b.cells[i] == 0 {
        let used = b.rows[i / 9] | b.cols[i % 9] | b.boxes[i / 27 * 3 + i % 9 / 3]; let mut open = !used & 1022; let can = open; let mut n = 0; while open != 0 { open &= open - 1; n += 1; }
        if n < few { few = n; at = i; free = can; if n < 2 { break; } }
    } }
    if at == 99 { return true; } b.tries += 1; let (r, c) = (at / 9, at % 9); let x = at / 27 * 3 + c / 3;
    for d in 1..10 { let bit = 1i64 << d; if free & bit != 0 {
        b.cells[at] = d; b.rows[r] |= bit; b.cols[c] |= bit; b.boxes[x] |= bit; if fill(b) { return true; }
        b.cells[at] = 0; b.rows[r] &= !bit; b.cols[c] &= !bit; b.boxes[x] &= !bit;
    } }
    false
}
fn main() {
    let p = b"800000000003600000070090200050007000000045700000100030001000068008500010090000400"; let (mut sum, mut tries) = (0, 0);
    for _ in 0..300 {
        let mut b = Board { cells: [0; 81], rows: [0; 9], cols: [0; 9], boxes: [0; 9], tries };
        for i in 0..81 { let d = p[i] as i64 - 48; b.cells[i] = d; if d != 0 { let bit = 1 << d; b.rows[i / 9] |= bit; b.cols[i % 9] |= bit; b.boxes[i / 27 * 3 + i % 9 / 3] |= bit; } }
        if fill(&mut b) { sum += b.cells[1] * 10 + b.cells[80]; } tries = b.tries;
    }
    println!("{}", sum * 1000 + tries % 1000);
}
