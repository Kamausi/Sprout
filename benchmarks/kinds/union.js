const n = 1000000, up = new Array(n), size = new Array(n).fill(1); for (let i = 0; i < n; i++) up[i] = i; let groups = n, s = 7;
function root(x) { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; }
for (let b = 0; b < 2000000; b++) { s = s * 16807 % 2147483647; const a = root(s % n); s = s * 16807 % 2147483647; const c = root(s % n); if (a !== c) { if (size[a] < size[c]) { up[a] = c; size[c] += size[a]; } else { up[c] = a; size[a] += size[c]; } groups--; } }
console.log(groups);
