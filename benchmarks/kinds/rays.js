const V = (x, y, z) => ({ x, y, z }), add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z), sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z), mul = (a, k) => V(a.x * k, a.y * k, a.z * k);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z, norm = (a) => mul(a, 1 / Math.sqrt(dot(a, a)));
function hit(b, from, dir) { const o = sub(b.at, from), along = dot(o, dir), d = dot(o, o) - along * along, rr = b.r * b.r; if (along < 0 || d > rr) return -1; const h = along - Math.sqrt(rr - d); return h > 0.001 ? h : -1; }
function trace(balls, from, dir, depth) {
  let best = 1000000, which = -1;
  for (let i = 0; i < balls.length; i++) { const t = hit(balls[i], from, dir); if (t > 0 && t < best) { best = t; which = i; } }
  if (which < 0) return 0.5 + 0.5 * dir.y;
  const b = balls[which], p = add(from, mul(dir, best)), n = norm(sub(p, b.at)), light = norm(V(1, 1, -1));
  let c = Math.max(0, dot(n, light)) * (1 - b.shine);
  if (depth > 0 && b.shine > 0) { const r = sub(dir, mul(n, 2 * dot(dir, n))); c += b.shine * trace(balls, p, r, depth - 1); }
  return c;
}
const w = 700, balls = []; for (let i = 0; i < 8; i++) balls.push({ at: V((i % 3) * 2 - 2, Math.floor(i / 3) * 2 - 2, 5 + (i % 2)), r: 0.9, shine: (i % 4) * 0.25 });
let sum = 0; for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) sum += trace(balls, V(0, 0, -1), norm(V(x / w - 0.5, 0.5 - y / w, 0.7)), 3);
console.log(Math.floor(sum * 1000));
