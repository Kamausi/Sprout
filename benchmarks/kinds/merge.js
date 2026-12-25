const n = 600000; let s = 7, a = [], b = new Array(n), sum = 0; for (let i = 0; i < n; i++) { s = s * 16807 % 2147483647; a.push({ key: s % 100000, at: i, weight: s % 10 }); }
for (let width = 1; width < n; width *= 2) { for (let lo = 0; lo < n; lo += 2 * width) { const mid = Math.min(lo + width, n), hi = Math.min(lo + 2 * width, n); let i = lo, j = mid; for (let k = lo; k < hi; k++) if (i < mid && (j >= hi || a[i].key <= a[j].key)) b[k] = a[i++]; else b[k] = a[j++]; } const t = a; a = b; b = t; }
for (let i = 0; i < n; i++) sum = (sum * 31 + a[i].at) % 1000003; console.log(sum);
