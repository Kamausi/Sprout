function qs(a, lo, hi) { let l = lo, h = hi;
  while (l < h) { const p = a[Math.trunc((l + h) / 2)]; let i = l, j = h;
    while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
    if (j - l < h - i) { qs(a, l, j); l = i; } else { qs(a, i, h); h = j; } } }
const n = 3000000, a = new Array(n).fill(0); let seed = 42;
for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed; }
qs(a, 0, n - 1); let check = 0;
for (let i = 0; i < n; i++) if (i % 1000 === 0) check = (check + a[i]) % 1000000007;
for (let i = 1; i < n; i++) if (a[i - 1] > a[i]) process.exit(1);
console.log(check);
