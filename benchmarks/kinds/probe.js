const room = 1048576, mask = room - 1, keys = new Array(room).fill(0), counts = new Array(room).fill(0); let s = 7, sum = 0;
function place(key) { let at = ((key * 40503) >> 4) & mask; while (keys[at] !== 0 && keys[at] !== key) at = (at + 1) & mask; return at; }
for (let i = 0; i < 4000000; i++) { s = s * 16807 % 2147483647; const key = s % 600000 + 1, at = place(key); keys[at] = key; counts[at]++; }
for (let key = 1; key <= 600000; key++) sum += counts[place(key)] * (key % 7); console.log(sum);
