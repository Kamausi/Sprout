const n = 20000000, f = new Uint8Array(n + 1).fill(1); let count = 0;
for (let i = 2; i <= n; i++) if (f[i]) { count++; for (let j = i * i; j <= n; j += i) f[j] = 0; }
console.log(count);
