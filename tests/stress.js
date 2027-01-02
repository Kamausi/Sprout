// Runs another tester with something that hardly ever happens made to happen nearly every time:
//   node tests/stress.js fails_fuzz 40 7                       tests/fails_fuzz.js with count 40 and seed 7
//   node tests/stress.js tools/compare.js examples/long_inner.spr
// WebAssembly's loops move to their outlined copies after a few rounds instead of thousands (INLINE_ROUNDS and friends in
// src/wasm.js), so that nearly every loop does, at every kind of place. Loops over rows (src/rows.js) come back after every few rounds.
//   ANY=1: inner loops may also leave between any two rounds, rather than being asked before they start
//   LARGE=1: every loop counts as a large one, which is only a function of its own, called every few rounds (goes with ANY=1)
//   HASH=1, instead of that: there are only four hashes for the keys of maps, in WebAssembly and natively, so that a look-up finds
//   other keys in its way. For testers of maps: HASH=1 node tests/stress.js maps_fuzz 40 7
//   NOTES=1, instead of that: JavaScript and native programs look through their notes for undoing after nearly every one, and remember lists whole
//   after a few; WebAssembly has room for two notes at first, so that they move to where a loop's rounds had their memory
//   TIDY=1, instead of that: a loop in WebAssembly cleans up its memory in every round that took some (src/tidy.js); with more than 64 KB to move, only when that has grown by a 64th
//   HIGH=1, instead of that: all that a call makes in WebAssembly's memory lies beyond 2 GB, where an address is below 0 for JavaScript
//   WORD=1, instead of that: every variable for whole numbers that always fit in 32 bits is kept in 32 bits in WebAssembly, whether that pays or not
//   TIERS=1, instead of that: V8 compiles about half of the functions of every WebAssembly module (picked anew for each) with its optimizing compiler, and
//   the others with its quick one, and keeps it that way: the two don't always agree on what may be in a register
//   TOP=1, instead of that: natively, whatever the code outside functions calls stands there itself (see tests/outside.js)
//   NAMED=1, instead of that: every number that stands in a function has a name instead, given to it outside (see tests/named.js)
//   FIELDS=1, instead of that: the lists and numbers that a function is handed are in a struct (FIELDS=2: one that may change), so that all loops have to get
//   at them through src/fields.js (see tests/infields.js)
'use strict';
const fs = require('fs'), path = require('path'), real = fs.readFileSync;
const loops = [['INLINE_ROUNDS = 1 << 14, CHUNK_ROUNDS = 1 << 16', process.env.ANY ? 'INLINE_ROUNDS = 1, CHUNK_ROUNDS = 2' : 'INLINE_ROUNDS = 3, CHUNK_ROUNDS = 5'],
  ['LARGE_ROUNDS = 1 << 12', process.env.ANY ? 'LARGE_ROUNDS = 1' : 'LARGE_ROUNDS = 4'], ...(process.env.LARGE ? [['LARGE = 100', 'LARGE = 1']] : []), ['WARM_BYTES = 6e6', 'WARM_BYTES = 3e3'], ['< 4096)) return null', '< 1)) return null'], ["size > 60 ? 'any' : null", "'any'"], ['SPLIT_ROUNDS = 256', 'SPLIT_ROUNDS = 1'],
  ...(process.env.ANY ? [["s.kind === 'For' || climb(s) ? 'ahead' :", '']] : [])];
let mixed = 0; if (process.env.TIERS) {      // (these switches of V8 count when a module is compiled)
  const v8 = require('v8'); let z = 1; v8.setFlagsFromString('--no-wasm-tier-up'); const mix = () => { mixed++; z = (z * 48271) % 2147483647; v8.setFlagsFromString(`--wasm-tier-mask-for-testing=${z}`); };
  const { Module, compile, instantiate } = WebAssembly; WebAssembly.Module = new Proxy(Module, { construct(M, a) { mix(); return new M(...a); } }); WebAssembly.compile = (...a) => { mix(); return compile(...a); }; WebAssembly.instantiate = (...a) => { mix(); return instantiate(...a); };
}
const moved = { calls: 0 }; if (process.env.TOP) globalThis.sproutOutside = (prog) => require('./outside.js')(prog, moved);
const inside = { fns: 0 }; if (process.env.FIELDS) globalThis.sproutInFields = (src, r, V) => require('./infields.js')(src, r, V, inside);
const named = { named: 0, left: 0 }; if (process.env.NAMED) globalThis.sproutNamed = (src, V, check) => require('./named.js')(src, V, check, named);
const swaps = process.env.TIERS ? {} : process.env.NAMED ? { 'index.js': [['    if (opts.retHints !== undefined) return compileOnce(src, opts);\n', '    if (opts.retHints !== undefined) return compileOnce(src, opts);\n    if (!opts.asWritten) src = globalThis.sproutNamed(src, V, (s) => compile(s, { ...opts, asWritten: true, checkOnly: true }));\n']] } : process.env.FIELDS ? { 'index.js': [['    if (opts.retHints !== undefined) return compileOnce(src, opts);\n', '    if (opts.retHints !== undefined) return compileOnce(src, opts);\n    if (!opts.asWritten) src = globalThis.sproutInFields(src, compile(src, { ...opts, asWritten: true, checkOnly: true }), V);\n']],
  'parser.js': [['text: src.slice(toks[start].pos, toks[p - 1].end)', "text: src.slice(toks[start].pos, toks[p - 1].end).replace(/\\bin_\\./g, '')"]] } : process.env.WORD ? { 'wasm.js': [['for (const [r, g] of gain) if (g > 0) out.add(r);', 'for (const [r] of gain) out.add(r);']] } : process.env.HIGH ? { 'wasm.js': [['try { $W.enter(h); const r', 'try { $W.enter(h + 2147483648); const r']], 'live.js': [['const $live = (D, x) => {', 'const $live = (D, x) => { $wa.base += 2147483648;']] } : process.env.TIDY ? { 'tidy.js': [['V.TIDY_LEAST = 2 ** 24', 'V.TIDY_LEAST = 0'], ['if LEAST == 0 { return HEAP }', 'return n < 65536 ? HEAP : HEAP + n / 64']] } : process.env.NOTES ? { 'jsgen.js': require('./notes.js').often, 'llvm.js': require('./notes_native.js').often, 'wasm.js': [['LOG_END = LOG0 + 16 * 65536', 'LOG_END = LOG0 + 16 * 2']] } : process.env.TOP ? { 'llvm.js': [['V.nativeReport = nativeReport;', 'V.nativeReport = (prog) => nativeReport(globalThis.sproutOutside(prog));']] } : process.env.HASH ? { 'text.js': [['i32(0x7fffffff); op(0x71); return [];', 'i32(3); op(0x71); return [];'], ['get(4); i32(0x7fffffff); op(0x71);', 'get(4); i32(3); op(0x71);']], 'llvm.js': [['return s->h = h | 1;', 'return s->h = (h & 0x300000006ULL) | 1;']] } : { 'wasm.js': loops, 'rows.js': [['ROWS_ROUNDS: 1 << 15', 'ROWS_ROUNDS: 1']] };
const left = new Set(Object.keys(swaps));
fs.readFileSync = (p, ...a) => {
  let s = real(p, ...a); const name = path.basename(String(p)); if (!Object.hasOwn(swaps, name) || path.basename(path.dirname(String(p))) !== 'src' || typeof s !== 'string') return s;
  for (const [from, to] of swaps[name]) { if (s.split(from).length !== 2) throw new Error(`stress.js: not found once in ${name}: ${from}`); s = s.replace(from, () => to); }
  left.delete(name); return s;
};
process.on('exit', () => { if (process.env.TIERS) console.log(`stress.js: ${mixed} modules with functions from both of V8's compilers`); if (process.env.TOP) console.log(`stress.js: ${moved.calls} calls replaced by the function's code`); if (process.env.NAMED) { console.log(`stress.js: ${named.named} programs with names for their numbers, ${named.left} left as they were`); if (!named.named) process.exitCode = 1; } if (process.env.FIELDS) { console.log(`stress.js: ${inside.fns} functions with their lists and numbers in a struct`); if (!inside.fns) process.exitCode = 1; } if (left.size) { console.log(`stress.js: never read, so not stressed: ${[...left].join(', ')}`); process.exitCode = 1; } });
const [, , name, ...rest] = process.argv, file = name.includes('/') ? path.resolve(name) : path.join(__dirname, name + '.js');
process.argv = [process.argv[0], file, ...rest]; require(file);
