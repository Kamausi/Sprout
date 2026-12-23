function step(a, b, w, h) {
  for (let y = 0; y < h; y++) {
    const up = (y === 0 ? h - 1 : y - 1) * w, row = y * w, down = (y === h - 1 ? 0 : y + 1) * w;
    for (let x = 0; x < w; x++) { const l = x === 0 ? w - 1 : x - 1, r = x === w - 1 ? 0 : x + 1, n = a[up + l] + a[up + x] + a[up + r] + a[row + l] + a[row + r] + a[down + l] + a[down + x] + a[down + r]; b[row + x] = n === 3 || (n === 2 && a[row + x] === 1) ? 1 : 0; }
  }
}
const w = 512, h = 512; let a = [], seed = 7; for (let i = 0; i < w * h; i++) { seed = (seed * 16807) % 2147483647; a.push(seed % 3 === 0 ? 1 : 0); }
let b = new Array(w * h).fill(0); for (let r = 0; r < 100; r++) { step(a, b, w, h); [a, b] = [b, a]; }
let alive = 0; for (const x of a) alive += x; console.log(alive);
