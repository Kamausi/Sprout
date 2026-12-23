const hk = [], hv = [];
function put(k, v) { hk.push(k); hv.push(v); let i = hk.length - 1; while (i > 0) { const up = (i - 1) >> 1; if (hk[up] <= hk[i]) break; let a = hk[i]; hk[i] = hk[up]; hk[up] = a; a = hv[i]; hv[i] = hv[up]; hv[up] = a; i = up; } }
function take() {
  const k = hk.pop(), v = hv.pop(), n = hk.length; if (!n) return; hk[0] = k; hv[0] = v;
  for (let i = 0; ;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[i] <= hk[c]) break; let a = hk[i]; hk[i] = hk[c]; hk[c] = a; a = hv[i]; hv[i] = hv[c]; hv[c] = a; i = c; }
}
const w = 700, cost = [], dist = new Array(w * w).fill(1000000000); let s = 7; for (let i = 0; i < w * w; i++) { s = (s * 16807) % 2147483647; cost.push((s % 9) + 1); }
dist[0] = 0; put(0, 0);
while (hk.length) {
  const d = hk[0], at = hv[0]; take(); if (d > dist[at]) continue; const x = at % w;
  for (let dir = 0; dir < 4; dir++) { const to = dir === 0 ? at - w : dir === 1 ? at + w : dir === 2 ? (x > 0 ? at - 1 : -1) : x < w - 1 ? at + 1 : -1; if (to >= 0 && to < w * w) { const nd = d + cost[to]; if (nd < dist[to]) { dist[to] = nd; put(nd, to); } } }
}
let t = 0; for (const d of dist) t = (t + d) % 1000000007; console.log(t);
