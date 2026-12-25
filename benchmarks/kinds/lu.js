function solve(a, b, n) { for (let c = 0; c < n; c++) { let top = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[top * n + c])) top = r;
    if (top !== c) { for (let k = 0; k < n; k++) { const t = a[c * n + k]; a[c * n + k] = a[top * n + k]; a[top * n + k] = t; } const t = b[c]; b[c] = b[top]; b[top] = t; }
    for (let r = c + 1; r < n; r++) { const f = a[r * n + c] / a[c * n + c]; for (let k = c; k < n; k++) a[r * n + k] -= f * a[c * n + k]; b[r] -= f * b[c]; } }
  let sum = 0; for (let r = n - 1; r >= 0; r--) { let x = b[r]; for (let k = r + 1; k < n; k++) x -= a[r * n + k] * b[k]; b[r] = x / a[r * n + r]; sum += b[r]; } return sum; }
const n = 500; let s = 7, total = 0; for (let q = 0; q < 4; q++) { const a = new Float64Array(n * n), b = new Float64Array(n); for (let i = 0; i < n * n; i++) { s = s * 16807 % 2147483647; a[i] = (s % 2000 - 1000) / 100; } for (let i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = (s % 2000 - 1000) / 100; } total += solve(a, b, n); }
console.log(Math.round(total * 1000));
