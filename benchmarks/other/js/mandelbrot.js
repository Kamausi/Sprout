const size = 1000, iters = 200; let inside = 0;
for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
  const cx = px * 3.0 / size - 2.0, cy = py * 2.0 / size - 1.0; let x = 0, y = 0, k = 0;
  while (k < iters && x * x + y * y <= 4.0) { const t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k++; }
  if (k === iters) inside++;
}
console.log(inside);
