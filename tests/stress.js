// Runs another tester with WebAssembly's loops moving to their outlined copies after a few rounds instead of
// thousands (INLINE_ROUNDS and friends in src/wasm.js), so that nearly every loop does, at every kind of place:
//   node tests/stress.js fails_fuzz 40 7                       tests/fails_fuzz.js with count 40 and seed 7
//   node tests/stress.js tools/compare.js examples/long_inner.sp
//   ANY=1: inner loops may also leave between any two rounds, rather than being asked before they start
'use strict';
const fs = require('fs'), path = require('path'), real = fs.readFileSync;
const swaps = [['INLINE_ROUNDS = 1 << 14, CHUNK_ROUNDS = 1 << 16', process.env.ANY ? 'INLINE_ROUNDS = 1, CHUNK_ROUNDS = 2' : 'INLINE_ROUNDS = 3, CHUNK_ROUNDS = 5'],
  ['WARM_BYTES = 6e6', 'WARM_BYTES = 3e3'], ['< 4096)) return null', '< 1)) return null'], ["size > 60 ? 'any' : null", "'any'"], ['SPLIT_ROUNDS = 256', 'SPLIT_ROUNDS = 1'],
  ...(process.env.ANY ? [["s.kind === 'For' || climb(s) ? 'ahead' :", '']] : [])];
let used = false;
fs.readFileSync = (p, ...a) => {
  let s = real(p, ...a); if (!String(p).endsWith(path.join('src', 'wasm.js')) || typeof s !== 'string') return s;
  for (const [from, to] of swaps) { if (s.split(from).length !== 2) throw new Error('stress.js: not found once in wasm.js: ' + from); s = s.replace(from, to); }
  used = true; return s;
};
process.on('exit', () => { if (!used) { console.log('stress.js: wasm.js was never read, so nothing was stressed'); process.exitCode = 1; } });
const [, , name, ...rest] = process.argv, file = name.includes('/') ? path.resolve(name) : path.join(__dirname, name + '.js');
process.argv = [process.argv[0], file, ...rest]; require(file);
