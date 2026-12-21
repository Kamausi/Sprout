const n = 3000000, a = new Array(n).fill(0); let seed = 42;
for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed; }
a.sort((x, y) => x - y); let check = 0;
for (let i = 0; i < n; i++) if (i % 1000 === 0) check = (check + a[i]) % 1000000007;
for (let i = 1; i < n; i++) if (a[i - 1] > a[i]) process.exit(1);
console.log(check);
