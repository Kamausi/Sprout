const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; t[n] = c >>> 0; }
function crc(b) { let c = -1; for (let i = 0; i < b.length; i++) c = t[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c; }
const n = 1000000, b = new Uint8Array(n); let s = 7; for (let i = 0; i < n; i++) { s = s * 16807 % 2147483647; b[i] = s & 255; }
let x = 0; for (let r = 0; r < 100; r++) { b[r] = r; x ^= crc(b); } console.log(x);
