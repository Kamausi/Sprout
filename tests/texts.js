// The functions of src/text.js by themselves, called from outside: texts of every length up to 40 and some long
// ones, ints of every size, with what they work on right up against the end of memory (where a copy that runs
// past the end of its text would stop the program), and maps whose keys were made in different ways.
//   node tests/texts.js [seed]
// Afterwards nothing that was there before may have changed, and the end of memory must still be some way off.
const fs = require('fs'), real = fs.readFileSync;
fs.readFileSync = (p, ...a) => {   // the same compiler, but its WebAssembly module shows these functions and where memory in use ends
  let s = real(p, ...a); if (!/src.wasm\.js$/.test(String(p))) return s;
  for (const [from, to] of [["['tnew', 'tflat']", 'Object.keys(V.wasmText.TYPES)'], ["[[...str('mem'), 0x02, 0],", "[[...str('mem'), 0x02, 0], [...str('heap'), 0x03, 0],"],
    ["shims = list.map((f, i) => [f.wasmName, base + n + i]);", "shims = [...list.map((f, i) => [f.wasmName, base + n + i]), ...list.map((f, i) => ['in_' + f.name, base + i])];"]]) {
    if (s.split(from).length !== 2) throw new Error('texts.js: not found once in wasm.js: ' + from); s = s.replace(from, to);
  }
  return s;
};
const S = require(process.env.SPROUT || '../src/load.js'); fs.readFileSync = real;
let seed = +(process.argv[2] || 1), tried = 0, bad = 0;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const show = (s) => JSON.stringify(s.length > 60 ? s.slice(0, 60) + '…' + s.length : s), say = (m) => { if (bad++ < 12) console.log('WRONG ' + m); };
const c = S.compile(`fn f(n: int) -> int { var m: map[int] = dict(); m[three("a", "b", n)] = 1; m[four("a", "b", n)] = 1; m[words("a", "b", "c")] = 1; len(m) }
fn three(a: str, b: str, n: int) -> str { a + b + str(n) }
fn words(a: str, b: str, c: str) -> str { a + b + c }
fn four(a: str, b: str, n: int) -> str { str(n) + a + ", " + b }
print(f(1))`, { wasm: 'always' }).wasm;
if (c.error || !['f', 'three', 'four', 'words'].every((n) => c.fns.includes(n))) { console.log('texts.js: its own program did not compile', c.error, c.skipped); process.exit(1); }
const module_ = new WebAssembly.Module(c.bytes), stub = new Proxy({}, { get: (_, k) => () => { throw new Error('asked for ' + String(k)); } });
let x, was;
const start = () => { x = new WebAssembly.Instance(module_, { m: stub }).exports; was = x.mem.buffer.byteLength; };
const view = () => new DataView(x.mem.buffer), size = () => x.mem.buffer.byteLength;
// a text as others would have left it, with something else in what's left of its last 8 bytes
const put = (s) => {
  const p = x.alloc(8 + 2 * s.length), v = view(); v.setInt32(p, s.length, true); v.setInt32(p + 4, 0, true);
  for (let i = 0; i < s.length; i++) v.setUint16(p + 8 + 2 * i, s.charCodeAt(i), true);
  for (let i = p + 8 + 2 * s.length; i < x.heap.value; i += 2) v.setUint16(i, rnd(65536), true);
  return p;
};
const read = (p) => { const f = x.tflat(p), v = view(), n = v.getInt32(f, true); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint16(f + 8 + 2 * i, true)); return s; };
const word = (n) => { let s = ''; const kind = rnd(6); while (s.length < n) s += String.fromCharCode(kind === 0 ? 0 : kind === 1 ? 97 : kind === 2 ? rnd(65536) : kind === 3 ? pick([0, 97, 0xffff, 48]) : 97 + rnd(26)); return s; };
// Call f on these arguments (a string is put in memory first), with memory in use ending `left` bytes before the end
// of all memory, and look at what it answers and does. Sometimes the arguments themselves lie right up against that end.
function near(left, args, f, want, what) {
  tried++; if (size() !== was) start();
  const all = view(); for (let i = size() - 256; i < size(); i += 4) all.setInt32(i, rnd(2147483647), true);   // (whatever: nobody may count on it)
  if (rnd(2)) x.heap.value = size() - left - args.reduce((n, s) => n + (typeof s === 'string' ? 8 + 2 * s.length + 7 & ~7 : 0), 0);
  const ps = args.map((s) => (typeof s === 'string' ? put(s) : s)), from = x.heap.value = size() - left, before = new Uint8Array(x.mem.buffer.slice(from - 2048, from)); let r;
  const wrong = (m) => say(`${what} with ${left} bytes left: ${m}`);
  try { r = f(...ps); } catch (e) { wrong(e.message); start(); return; }
  const now = new Uint8Array(x.mem.buffer, from - 2048, 2048), hash = new Set(ps.filter((p, j) => typeof args[j] === 'string').flatMap((p) => [4, 5, 6, 7].map((k) => p + k))), end = x.heap.value;
  for (let i = 0; i < 2048; i++) if (now[i] !== before[i] && !hash.has(i + from - 2048)) { wrong(`changed what was there, ${2048 - i} bytes before the end`); break; }
  if (end % 8 || end < from || end + 16 > size()) wrong(`leaves memory's end at ${end} of ${size()}`);
  if (typeof want === 'string') {
    const got = read(r), h = view().getInt32(r + 4, true); if (got !== want) wrong(`${show(got)}, not ${show(want)}`);
    if (h !== -1 && h !== -2 && r + 8 + 2 * want.length > end && r >= from) wrong("the text ends after memory's end");
    if (h < 0 && want.length < 256) wrong(`its hash is ${h}`);
    if (h > 0 && h !== x.thash(put(want))) wrong("its hash isn't that of the same text made in one go");
  } else if (r !== want) wrong(`${r}, not ${want}`);
  x.heap.value = first;
}
start(); const first = x.heap.value, lefts = [16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 160], some = [16, pick(lefts), pick(lefts)];
const ints = [0, 1, 5, 9, 10, 11, 42, 99, 100, 101, 999, 1000, 1001, 9999, 10000, 10001, 10010, 99999, 100000, 99999999, 100000000, 123456789012, 9007199254740991, -1, -9, -10, -99, -100, -9999, -10000, -10001, -9007199254740991];
const int = () => (rnd(2) ? 1 : -1) * Math.floor(rnd(2147483647) * (rnd(3) ? 1 : 4194303) / 10 ** rnd(10));
// two joined, and a text and an int
for (let a = 0; a <= 40; a++) for (let b = 0; b <= 40; b++) { const s = word(a), t = word(b); for (const left of a < 20 && b < 20 ? lefts : some) near(left, [s, t], (p, q) => x.tcat(p, q), s + t, `${show(s)} + ${show(t)}`); }
for (const [a, b] of [[100, 100], [127, 128], [128, 128], [255, 1], [0, 300], [300, 0], [1000, 3], [16, 239], [16, 240]]) { const s = word(a), t = word(b); for (const left of lefts) near(left, [s, t], (p, q) => x.tcat(p, q), s + t, `${a} letters + ${b}`); }
for (let a = 0; a <= 40; a++) for (const n of [...ints, ...Array.from({ length: 12 }, int)]) {
  const s = word(a), hashed = rnd(2); for (const left of (a < 20 && n >= 0 && n < 100) || (a < 3 && Math.abs(n) > 1e12) ? lefts : some) near(left, [s], (p) => { if (hashed) x.thash(p); return x.tcati(p, BigInt(n)); }, s + n, `${show(s)} + str(${n})`);
}
// three or four, as compiled code joins them
for (let i = 0; i < 6000; i++) {
  const s = word(rnd(i % 3 ? 5 : 40)), t = word(rnd(i % 2 ? 4 : 40)), n = i % 4 ? rnd(12) : int(), left = pick(lefts);
  const u = word(rnd(5)); near(left, [s, t, u], (p, q, r) => x.in_words(p, q, r), s + t + u, `${show(s)} + ${show(t)} + ${show(u)}`);
  near(left, [s, t], (p, q) => x.in_three(p, q, BigInt(n)), s + t + n, `${show(s)} + ${show(t)} + str(${n})`); near(left, [s, t], (p, q) => x.in_four(p, q, BigInt(n)), n + s + ', ' + t, `str(${n}) + ${show(s)} + ", " + ${show(t)}`);
}
for (const n of [230, 231, 232, 233, 256, 300]) for (const v of ints) { const s = word(n); near(pick(lefts), [s], (p) => x.tcati(p, BigInt(v)), s + v, `${n} letters + str(${v})`); }
for (let i = 0; i < 30000; i++) { const n = i < 12000 ? i : i < 24000 ? 12000 - i : int(); near(pick(lefts), [], () => x.tfromi(BigInt(n)), String(n), `str(${n})`); }
// the same or not: one letter different, at every place; and which comes first
for (let n = 0; n <= 80; n++) {
  const s = word(n); for (const left of some) near(left, [s, s], (p, q) => x.teq(p, q), 1, `${show(s)} == the same`);
  for (let i = 0; i < n; i++) { const t = s.slice(0, i) + String.fromCharCode(s.charCodeAt(i) ^ 1 << rnd(16)) + s.slice(i + 1); near(16, [s, t], (p, q) => x.teq(p, q), 0, `${show(s)} == ${show(t)}`); if (n < 40) near(16, [s, t], (p, q) => x.tcmp(p, q), s < t ? -1 : 1, `${show(s)} < ${show(t)}`); }
  const u = word(n + 1); near(16, [s, u], (p, q) => x.teq(p, q), 0, `${show(s)} == ${show(u)}`); near(16, [s, u], (p, q) => x.tcmp(p, q), s < u ? -1 : 1, `${show(s)} < ${show(u)}`);
}
// a part of a text
for (let i = 0; i < 6000; i++) {
  const s = word(rnd(60)), a = rnd(s.length + 1), b = a + rnd(s.length - a + 1); let t = rnd(5) ? s.slice(a, b) : word(rnd(5)); if (t && !rnd(3)) t = t.slice(0, -1) + String.fromCharCode(t.charCodeAt(t.length - 1) ^ 1);
  near(pick(some), [s, t], (p, q) => x.tfind(p, q), BigInt(s.indexOf(t)), `find(${show(s)}, ${show(t)})`); near(pick(some), [s, t], (p, q) => x.tstarts(p, q), +s.startsWith(t), `starts_with(${show(s)}, ${show(t)})`); near(pick(some), [s, t], (p, q) => x.tends(p, q), +s.endsWith(t), `ends_with(${show(s)}, ${show(t)})`);
  near(pick(some), [s], (p) => x.tslice(p, BigInt(a), BigInt(b)), s.slice(a, b), `slice(${show(s)}, ${a}, ${b})`);
}
// maps: a key is found again however it was made: in one go, joined from two, or from a text and an int; and nothing else is
for (let round = 0; round < 60; round++) {
  start(); const m = x.mnew(), js = new Map(), kind = round % 6, val = (e) => view().getFloat64(e + 8, true);
  const key = () => { const n = rnd(400); return kind === 0 ? 'w' + n : kind === 1 ? '\0'.repeat(n % 40) : kind === 2 ? n + ',' + n % 7 : kind === 3 ? 'some words in front of ' + n : kind === 4 ? 'long '.repeat(60) + n % 50 : pick([word(rnd(3)), String(n), '']); };
  const text = (s) => {
    const d = /[1-9]\d{0,14}$|0$/.exec(s), cut = rnd(s.length + 1), how = rnd(4), half = (t) => { const p = put(t); if (rnd(2)) x.thash(p); return p; };
    return how === 0 && d ? x.tcati(half(s.slice(0, d.index)), BigInt(d[0])) : how < 3 ? x.tcat(half(s.slice(0, cut)), half(s.slice(cut))) : put(s);
  };
  for (let i = 0; i < 1500; i++) {
    tried++; const s = key(), p = text(s), e = x.mfind(m, p); if (!!e !== js.has(s) || (e && val(e) !== js.get(s))) { say(`a map with ${js.size} keys: ${show(s)} is ${e ? val(e) : 'not there'}, not ${js.get(s)}`); break; }
    if (rnd(3) === 0) { x.mdel(m, p); js.delete(s); } else { const at = e || x.madd(m, p); view().setFloat64(at + 8, i, true); js.set(s, i); }
    if (view().getInt32(m, true) !== js.size) { say(`a map says it has ${view().getInt32(m, true)} keys, not ${js.size}`); break; }
  }
}
console.log(`texts: ${tried} calls, ${bad} wrong`); process.exit(bad ? 1 : 0);
