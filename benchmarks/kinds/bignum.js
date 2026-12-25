const d = [1]; for (let f = 2; f <= 8000; f++) { let carry = 0; for (let i = 0; i < d.length; i++) { const t = d[i] * f + carry; d[i] = t % 1e9; carry = Math.floor(t / 1e9); } while (carry) { d.push(carry % 1e9); carry = Math.floor(carry / 1e9); } }
let sum = 0; for (const x of d) for (let y = x; y; y = Math.floor(y / 10)) sum += y % 10; console.log(sum * 10000 + d.length);
