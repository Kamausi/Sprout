const out = []; let s = 7; for (let i = 0; i < 300000; i++) { s = (s * 16807) % 2147483647; out.push(`item${s % 500},${s % 1000},${i},note ${i % 13}`); }
const text = out.join('\n'), sums = new Map(); let total = 0;
for (const line of text.split('\n')) { const f = line.split(','); sums.set(f[0], (sums.get(f[0]) || 0) + Number(f[1])); total += Number(f[2]) % 10; }
console.log(total * 1000 + (Math.max(...sums.values()) % 1000) + sums.size);
