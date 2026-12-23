function make(n, k) { const a = []; for (let i = 0; i < n * n; i++) a.push(((i * k + 1) % 97) / 7); return a; }
function mul(a, b, n) { const c = new Array(n * n).fill(0); for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { const x = a[i * n + k]; for (let j = 0; j < n; j++) c[i * n + j] += x * b[k * n + j]; } return c; }
const n = 500, c = mul(make(n, 3), make(n, 5), n); let t = 0; for (const x of c) t += x; console.log(Math.floor(t));
