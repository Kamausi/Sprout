function run(n) {
  const p = [], q = new Array(n).fill(0), count = new Array(n).fill(0); for (let i = 0; i < n; i++) p.push(i); let most = 0, check = 0, r = n, round = 0;
  for (;;) {
    while (r !== 1) { count[r - 1] = r; r--; }
    for (let i = 0; i < n; i++) q[i] = p[i];
    let flips = 0; for (let k = q[0]; k !== 0; k = q[0]) { for (let i = 0, j = k; i < j; i++, j--) { const t = q[i]; q[i] = q[j]; q[j] = t; } flips++; }
    if (flips > most) most = flips; check += round % 2 === 0 ? flips : -flips;
    for (;;) { if (r === n) return check * 100 + most; const first = p[0]; for (let i = 0; i < r; i++) p[i] = p[i + 1]; p[r] = first; if (--count[r] > 0) break; r++; }
    round++;
  }
}
console.log(run(10));
