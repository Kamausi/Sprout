function chain(n) { let steps = 0; while (n !== 1) { n = n % 2 === 0 ? n / 2 : 3 * n + 1; steps++; } return steps; }
let best = 0, at = 0; for (let i = 1; i < 2000000; i++) { const s = chain(i); if (s > best) { best = s; at = i; } } console.log(at * 1000 + best);
