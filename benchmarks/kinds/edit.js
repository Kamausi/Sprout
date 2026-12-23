function word(n, s) { const a = []; for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; a.push(s % 4); } return a; }
function distance(a, b) {
  const m = b.length; let prev = [], cur = new Array(m + 1).fill(0); for (let j = 0; j <= m; j++) prev.push(j);
  for (let i = 0; i < a.length; i++) { cur[0] = i + 1; for (let j = 0; j < m; j++) cur[j + 1] = Math.min(prev[j + 1] + 1, cur[j] + 1, prev[j] + (a[i] === b[j] ? 0 : 1)); [prev, cur] = [cur, prev]; }
  return prev[m];
}
console.log(distance(word(6000, 7), word(6000, 11)));
