// Time a program as JavaScript, as WebAssembly without vectors, and as WebAssembly: interleaved, best and median of 12, in ms.
// Extra arguments are other versions of src/wasm.js to compare against.
//   node tools/time_wasm.js file.spr [/tmp/wasm_other.js ...]
const fs = require('fs'), path = require('path'), load = path.join(__dirname, '..', 'src', 'load.js'), src = fs.readFileSync(process.argv[2], 'utf8');
const here = path.join(__dirname, '..', 'src', 'wasm.js'), V = {};
for (const f of [here, ...process.argv.slice(3)]) { const real = fs.readFileSync; fs.readFileSync = (p, ...a) => real(path.resolve(String(p)) === here ? f : p, ...a); delete require.cache[load]; V[path.basename(f)] = require(load); fs.readFileSync = real; }
(async () => {
  const T = {}, first = Object.keys(V)[0];
  for (let i = 0; i < 12; i++) for (const f in V) for (const [n, o] of f === first ? [['JavaScript', { wasm: false }], ['no vectors', { simd: false }], ['WebAssembly', {}]] : [['WebAssembly', {}]]) { const t = performance.now(); await V[f].run(src, { official: true, out() {}, ...o }); (T[f + ' ' + n] ??= []).push(performance.now() - t); }
  for (const k in T) { const a = T[k].sort((x, y) => x - y); console.log(k.padEnd(36), a[0].toFixed(0).padStart(6), a[6].toFixed(0).padStart(6)); }
})();
