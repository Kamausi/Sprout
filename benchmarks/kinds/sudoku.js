let tries = 0;
function fill(cells, rows, cols, boxes) { let at = -1, few = 10, free = 0; for (let i = 0; i < 81; i++) if (cells[i] === 0) { const used = rows[(i / 9) | 0] | cols[i % 9] | boxes[((i / 27) | 0) * 3 + ((i % 9 / 3) | 0)]; let open = ~used & 1022, n = 0; const can = open; while (open) { open &= open - 1; n++; } if (n < few) { few = n; at = i; free = can; if (n < 2) break; } }
  if (at < 0) return true; tries++; const r = (at / 9) | 0, c = at % 9, x = ((at / 27) | 0) * 3 + ((c / 3) | 0);
  for (let d = 1; d < 10; d++) { const bit = 1 << d; if (free & bit) { cells[at] = d; rows[r] |= bit; cols[c] |= bit; boxes[x] |= bit; if (fill(cells, rows, cols, boxes)) return true; cells[at] = 0; rows[r] &= ~bit; cols[c] &= ~bit; boxes[x] &= ~bit; } } return false; }
const p = '800000000003600000070090200050007000000045700000100030001000068008500010090000400'; let sum = 0;
for (let q = 0; q < 300; q++) { const cells = [], rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0); for (let i = 0; i < 81; i++) { const d = p.charCodeAt(i) - 48; cells.push(d); if (d) { const bit = 1 << d; rows[(i / 9) | 0] |= bit; cols[i % 9] |= bit; boxes[((i / 27) | 0) * 3 + ((i % 9 / 3) | 0)] |= bit; } } if (fill(cells, rows, cols, boxes)) sum += cells[1] * 10 + cells[80]; }
console.log(sum * 1000 + tries % 1000);
