# Solves a hard sudoku by trying, three hundred times: which digits a row, a column and a box have is kept as bits.
struct Board { left: int, tries: int }
fn fill(cells: [int], rows: [int], cols: [int], boxes: [int], b: inout Board) -> bool <fails> {
  var at = -1
  var few = 10
  var free = 0
  for i in 0..81 {
    if cells[i] == 0 {
      let used = rows[i / 9] | cols[i % 9] | boxes[i / 27 * 3 + i % 9 / 3]
      var open = (used ^ -1) & 1022
      let can = open
      var n = 0
      while open != 0 { open = open & (open - 1); n += 1 }
      if n < few { few = n; at = i; free = can; if n < 2 { break } }
    }
  }
  if at < 0 { return true }
  b.tries += 1
  let r = at / 9
  let c = at % 9
  let x = at / 27 * 3 + c / 3
  for d in 1..10 {
    let bit = 1 << d
    if (free & bit) != 0 {
      cells[at] = d; rows[r] = rows[r] | bit; cols[c] = cols[c] | bit; boxes[x] = boxes[x] | bit
      if fill(cells, rows, cols, boxes, &b) { return true }
      cells[at] = 0; rows[r] = rows[r] & (bit ^ -1); cols[c] = cols[c] & (bit ^ -1); boxes[x] = boxes[x] & (bit ^ -1)
    }
  }
  false
}
fn run(rounds: int) -> int {
  let puzzle = bytes_of("800000000003600000070090200050007000000045700000100030001000068008500010090000400")
  var b = Board { left: 0, tries: 0 }
  var sum = 0
  for q in 0..rounds {
    let cells: [int] = []
    let rows: [int] = array(9, 0)
    let cols: [int] = array(9, 0)
    let boxes: [int] = array(9, 0)
    try {
      for i in 0..81 {
        let d = puzzle[i] - 48
        push(cells, d)
        if d > 0 { let bit = 1 << d; rows[i / 9] = rows[i / 9] | bit; cols[i % 9] = cols[i % 9] | bit; let x = i / 27 * 3 + i % 9 / 3; boxes[x] = boxes[x] | bit }
      }
      if fill(cells, rows, cols, boxes, &b) { sum += cells[1] * 10 + cells[80] }
    } else { return -1 }
  }
  sum * 1000 + b.tries % 1000
}
print(run(300))
