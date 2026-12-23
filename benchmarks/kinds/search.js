const ns = [];
function insert(key) {
  if (!ns.length) { ns.push({ key, left: -1, right: -1 }); return; }
  let at = 0;
  for (;;) {
    const n = ns[at]; if (key === n.key) return;
    const next = key < n.key ? n.left : n.right;
    if (next < 0) { ns.push({ key, left: -1, right: -1 }); if (key < n.key) n.left = ns.length - 1; else n.right = ns.length - 1; return; }
    at = next;
  }
}
function has(key) { let at = 0, steps = 0; while (at >= 0) { const n = ns[at]; steps++; if (key === n.key) return steps; at = key < n.key ? n.left : n.right; } return 0; }
let seed = 7, total = 0;
for (let i = 0; i < 200000; i++) { seed = (seed * 16807) % 2147483647; insert(seed % 1000000); }
for (let k = 0; k < 1000000; k++) total += has(k);
console.log(total + ns.length);
