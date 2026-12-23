const n = 2000000, xs = new Float64Array(n); let s = 7; for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; xs[i] = s / 1000 - 1000000; }
xs.sort(); let t = 0; for (let i = 0; i < n; i += 1000) t += xs[i] * ((i % 7) + 1); console.log(Math.floor(t));
