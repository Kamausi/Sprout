const build = (d) => (d === 0 ? { l: null, r: null } : { l: build(d - 1), r: build(d - 1) });
const count = (t) => (t === null ? 0 : 1 + count(t.l) + count(t.r));
const depth = 16, keep = build(depth); let total = 0;
for (let d = 4; d <= depth; d += 4) { const rounds = 2 ** (depth - d + 4); let sum = 0; for (let i = 0; i < rounds; i++) sum += count(build(d)); total = (total * 31 + sum) % 1000000007; }
console.log(total + count(keep));
