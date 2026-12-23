function step(bs, dt) {
  for (const b of bs) {
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < 0 || b.x > 100) { b.vx = -b.vx; b.hits++; }
    if (b.y < 0 || b.y > 100) { b.vy = -b.vy; b.hits++; }
  }
}
const bs = []; let seed = 7;
for (let i = 0; i < 100000; i++) { seed = (seed * 16807) % 2147483647; const a = (seed % 1000) / 10 + 0.05; seed = (seed * 16807) % 2147483647; bs.push({ x: a, y: (seed % 1000) / 10 + 0.05, vx: (seed % 701) / 97 - 3.6, vy: (seed % 1103) / 101 - 5.4, hits: 0 }); }
for (let r = 0; r < 200; r++) step(bs, 0.0517);
let hits = 0, sum = 0; for (const b of bs) { hits += b.hits; sum += b.x + b.y; }
console.log(hits * 1000 + Math.floor(sum) % 1000);
