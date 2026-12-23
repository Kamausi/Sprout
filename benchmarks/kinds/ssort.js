const n = 300000, xs = []; let s = 7, t = 0; for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; xs.push('k' + (s % 1000000) + '-' + (i % 10)); }
xs.sort(); for (let i = 0; i < n; i += 100) { const d = xs[i].slice(1, 3), v = /^\d+$/.test(d) ? Number(d) : 0; t = (t * 31 + v + xs[i].length) % 1000000007; } console.log(t);
