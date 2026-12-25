const room = 100000, best = new Array(room + 1).fill(0); let s = 7;
for (let t = 0; t < 400; t++) { s = s * 16807 % 2147483647; const w = 100 + s % 900; s = s * 16807 % 2147483647; const v = 1 + s % 1000; for (let j = room; j >= w; j--) { const x = best[j - w] + v; if (x > best[j]) best[j] = x; } }
console.log(best[room]);
