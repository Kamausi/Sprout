const vocab = "time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact".split(' ');
const counts = new Map(); let seed = 7;
for (let i = 0; i < 2000000; i++) { seed = (seed * 16807) % 2147483647; const w = vocab[seed % vocab.length] + String(seed % 97); counts.set(w, (counts.get(w) || 0) + 1); }
let best = 0; for (const v of counts.values()) if (v > best) best = v;
console.log(counts.size * 100000 + best);
