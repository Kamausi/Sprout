// The functions of src/text.js by themselves, called from outside: texts of every length up to 40 and some long
// ones, ints of every size, with what they work on right up against the end of memory (where a copy that runs
// past the end of its text would stop the program), and maps whose keys were made in different ways.
//   node tests/texts.js [seed]        ONLY=long: only the last part, long texts that grow (the others: short, parts, sorting, maps)
// Afterwards nothing that was there before may have changed, and the end of memory must still be some way off.
const fs = require('fs'), real = fs.readFileSync, AT = {};
fs.readFileSync = (p, ...a) => {   // the same compiler, but its WebAssembly module shows these functions and where memory in use ends
  let s = real(p, ...a); if (!/src.wasm\.js$/.test(String(p))) return s; s.replace(/\b(LOG_\w+|HELD_LEN) = (\d+)/g, (_, k, v) => { AT[k] = +v; });
  for (const [from, to] of [["['tnew', 'tflat']", 'Object.keys(V.wasmText.TYPES)'], ["[[...str('mem'), 0x02, 0],", "[[...str('mem'), 0x02, 0], ...['heap', 'depth', 'log', 'failed', 'made', 'keep'].map((k, i) => [...str(k), 0x03, i]),"],
    ["shims = list.map((f, i) => [f.wasmName, base + n + i]).filter(([nm]) => nm);", "shims = [...list.map((f, i) => [f.wasmName, base + n + i]).filter(([nm]) => nm), ...list.map((f, i) => ['in_' + f.name, base + i])];"]]) {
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
// a text as others would have left it, with something else in what's left of its last 8 bytes (sometimes only letters that need one byte)
let plain = 0;
const put = (s) => {
  const p = x.alloc(8 + 2 * s.length), v = view(); v.setInt32(p, s.length, true); v.setInt32(p + 4, 0, true);
  for (let i = 0; i < s.length; i++) v.setUint16(p + 8 + 2 * i, s.charCodeAt(i), true);
  for (let i = p + 8 + 2 * s.length; i < x.heap.value; i += 2) v.setUint16(i, plain ? 97 + rnd(4) : rnd(65536), true);
  return p;
};
// and bytes: { length, whose they are, where they begin, NOTED }
const putBytes = (u) => { const p = x.alloc(16 + u.length), v = view(); [u.length, p, p + 16, 0].forEach((n, i) => v.setInt32(p + 4 * i, n, true)); for (let i = 0; p + 16 + i < x.heap.value; i++) v.setUint8(p + 16 + i, i < u.length ? u[i] : rnd(plain ? 128 : 256)); return p; };
const read = (p) => { const f = x.tflat(p), v = view(), n = v.getInt32(p, true); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint16(f + 8 + 2 * i, true)); return s; };
const lines = (p) => { const v = view(), n = v.getInt32(p, true), d = v.getInt32(p + 8, true), a = []; for (let i = 0; i < n; i++) a.push(v.getFloat64(d + 8 * i, true)); return a.map(read); };       // a list of texts
const list = (ps) => { const d = x.alloc(8 * ps.length), p = x.alloc(16), v = view(); v.setInt32(p, ps.length, true); v.setInt32(p + 4, ps.length, true); v.setInt32(p + 8, d, true); ps.forEach((q, i) => v.setFloat64(d + 8 * i, q, true)); return p; };
const word = (n) => { let s = ''; const kind = rnd(7); while (s.length < n) s += String.fromCharCode(kind === 6 ? pick([0xd83d, 0xde00, 97]) : kind === 0 ? 0 : kind === 1 ? 97 : kind === 2 ? rnd(65536) : kind === 3 ? pick([0, 97, 0xffff, 48]) : 97 + rnd(26)); return s; };
// Call f on these arguments (a string is put in memory first), with memory in use ending `left` bytes before the end
// of all memory, and look at what it answers and does. Sometimes the arguments themselves lie right up against that end.
function near(left, args, f, want, what) {
  tried++; plain = rnd(2); if (size() !== was) start();
  const all = view(); for (let i = size() - 256; i < size(); i += 4) all.setInt32(i, rnd(2147483647), true);   // (whatever: nobody may count on it)
  if (rnd(2)) x.heap.value = size() - left - args.reduce((n, s) => n + (typeof s === 'string' ? 8 + 2 * s.length + 7 & ~7 : s instanceof Uint8Array ? 16 + s.length + 7 & ~7 : 0), 0);
  const ps = args.map((s) => (typeof s === 'string' ? put(s) : s instanceof Uint8Array ? putBytes(s) : s)), from = x.heap.value = size() - left, before = new Uint8Array(x.mem.buffer.slice(from - 2048, from)); let r;
  const wrong = (m) => say(`${what} with ${left} bytes left: ${m}`);
  try { r = f(...ps); } catch (e) { wrong(e.message); start(); return; }
  const now = new Uint8Array(x.mem.buffer, from - 2048, 2048), hash = new Set(ps.filter((p, j) => typeof args[j] === 'string').flatMap((p) => [4, 5, 6, 7].map((k) => p + k))), end = x.heap.value;
  for (let i = 0; i < 2048; i++) if (now[i] !== before[i] && !hash.has(i + from - 2048)) { wrong(`changed what was there, ${2048 - i} bytes before the end`); break; }
  if (end % 8 || end < from || end + 16 > size()) wrong(`leaves memory's end at ${end} of ${size()}`);
  if (want instanceof Uint8Array) {
    const v = view(), head = [0, 4, 8, 12].map((k) => v.getInt32(r + k, true)), got = new Uint8Array(x.mem.buffer, head[2], head[0]), i = want.findIndex((b, i) => b !== got[i]);
    if (r < from || r % 8 || head[0] !== want.length || head[1] !== r || head[2] !== r + 16 || head[3] !== 0 || r + 16 + want.length > end) wrong(`bytes that say ${head} at ${r}, not ${want.length} of them`); else if (i >= 0) wrong(`byte ${i} of ${want.length} is ${got[i]}, not ${want[i]}`);
  } else if (Array.isArray(want)) {
    const got = lines(r), v = view(), i = want.findIndex((s, i) => s !== got[i]); if (got.length !== want.length) wrong(`a list of ${got.length}, not ${want.length}`); else if (i >= 0) wrong(`${show(got[i])}, not ${show(want[i])}, at place ${i} of ${want.length}`);
    for (let i = 0, d = v.getInt32(r + 8, true); i < got.length; i++) { const q = v.getFloat64(d + 8 * i, true); if (q % 8 || q < 8 || (q >= from && q + 8 > end) || (v.getInt32(q + 4, true) >= 0 && q >= from && q + 8 + 2 * got[i].length > end)) { wrong(`the text at place ${i} isn't where a text can be`); break; } }
    for (let i = 0, d = v.getInt32(r + 8, true), n = got.length; i < n; i++) if (got[i].length > 255 || rnd(16) === 0) { const q = view().getFloat64(d + 8 * i, true), h = x.thash(q); if (h !== x.thash(put(got[i]))) { wrong(`the hash of the text at place ${i} isn't that of the same text made in one go`); break; } }
  } else if (typeof want === 'string') {
    const got = read(r), h = view().getInt32(r + 4, true); if (got !== want) wrong(`${show(got)}, not ${show(want)}`);
    if (h >= 0 && r + 8 + 2 * want.length > end && r >= from) wrong("the text ends after memory's end");
    if (h < 0 && want.length < 256) wrong(`its hash is ${h}`);
    if (h > 0 && h !== x.thash(put(want))) wrong("its hash isn't that of the same text made in one go");
  } else if (r !== want) wrong(`${r}, not ${want}`);
  x.heap.value = first;
}
start(); const first = x.heap.value;
const all = [short, parts, sorting, maps, long], only = process.env.ONLY; for (const f of all) if (!only || only === f.name) f();
console.log(`texts: ${tried} calls, ${bad} wrong`); process.exit(bad ? 1 : 0);
function short() {
const lefts = [16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 160], some = [16, pick(lefts), pick(lefts)];
const ints = [0, 1, 5, 9, 10, 11, 42, 99, 100, 101, 999, 1000, 1001, 9999, 10000, 10001, 10010, 99999, 100000, 99999999, 100000000, 123456789012, 9007199254740991, -1, -9, -10, -99, -100, -9999, -10000, -10001, -9007199254740991];
const int = () => (rnd(2) ? 1 : -1) * Math.floor(rnd(2147483647) * (rnd(3) ? 1 : 4194303) / 10 ** rnd(10));
// bytes: new ones, two joined, those of a text, and the text they are
const some8 = (n, high) => Uint8Array.from({ length: n }, () => (high && !rnd(9) ? 128 + rnd(128) : rnd(128)));
for (const n of [...Array(41).keys(), 100, 127, 128, 129, 130, 143, 144, 145, 200, 1000, 70000]) for (const left of lefts) near(left, [], () => x.bnew(n, 1), new Uint8Array(n), `${n} new bytes`);
for (let a = 0; a <= 20; a++) for (let b = 0; b <= 20; b++) { const p = some8(a, 1), q = some8(b, 1); near(pick(lefts), [p, q], (i, j) => x.bcat(i, j), Uint8Array.from([...p, ...q]), `${a} bytes + ${b}`); }
for (let a = 0; a <= 40; a++) for (const left of some) {
  const s = word(a), b = some8(a, a % 3), high = b.some((c) => c > 127); near(left, [s], (p) => x.bof(p), Uint8Array.from(Buffer.from(s)), `the bytes of ${show(s)}`);
  near(left, [b], (p) => x.btext(p), high ? 0 : String.fromCharCode(...b), `the text that ${a} bytes are`);
}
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
// white space at both ends
for (let i = 0; i < 65536; i++) { tried++; if (x.tspace(i) !== +(String.fromCharCode(i).trim() === '')) say(`tspace(${i})`); }
const blank = () => { let s = ''; for (let n = rnd(5); n > 0; n--) s += pick([' ', ' ', '\n', '\t', '\r', '\v', '\f', '\u00a0', '\u1680', '\u2000', '\u200a', '\u2028', '\u3000', '\ufeff', '\u0085', '\u200b', '!', 'é', '\u007f', '\u0080']); return s; };
for (let i = 0; i < 6000; i++) { const s = blank() + word(rnd(i % 50 ? 8 : 300)) + blank(); near(pick(lefts), [s], (p) => x.ttrim(p), s.trim(), `trim(${show(s)})`); }
}
// Splitting, joining and so on: against what JavaScript makes of the same texts
function parts() {
  const lefts = [16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 160, 400], left = () => pick(lefts), stops = (f, what) => { tried++; try { f(); say(`${what} goes on`); } catch (e) { if (e.message !== 'asked for bail') say(`${what}: ${e.message}`); } };
  // few different letters, so that what's looked for is there, also twice in a row, half, or on top of itself
  const some = (n) => { const l = pick(['a', 'ab', 'ab', 'abc', 'a\0', 'aĀ', 'a\u8000', '\0\u0100', ', ', 'xyé']); let s = ''; while (s.length < n) s += l[rnd(l.length)]; return s; };
  const long = (s) => {        // the same text in one of the ways a long one can be there
    const how = s.length < 256 ? 0 : rnd(4), k = 1 + rnd(s.length); if (how === 0) return put(s); if (how === 1) return x.tslice(put('xy' + s + 'z'), 2n, BigInt(2 + s.length));
    const p = x.tcat(put(s.slice(0, k)), put(s.slice(k))); if (how === 2) x.tflat(p); return p;
  };
  const sizes = (i) => (i % 40 === 0 ? 250 + rnd(20) : i % 41 === 0 ? 1000 + rnd(3000) : rnd(i % 3 ? 14 : 60));
  for (let i = 0; i < 12000; i++) {
    const s = some(sizes(i)), k = rnd(6) ? 1 + rnd(3) : rnd(20), at = rnd(s.length + 1), sep = rnd(4) ? some(rnd(3) ? 1 : k) : s.slice(at, at + k), by = some(rnd(4) ? rnd(4) : rnd(60)), cut = s.split(sep);
    near(left(), [s, sep], (p, q) => x.tsplit(p, q), cut, `split(${show(s)}, ${show(sep)})`);
    near(left(), [s, sep, by], (p, q, r) => x.treplace(p, q, r), sep ? cut.join(by) : 0, `replace(${show(s)}, ${show(sep)}, ${show(by)})`);
    if (s.length > 255) near(left(), [], () => x.tsplit(long(s), long(sep)), cut, `split of a long text (${s.length} letters, ${cut.length} parts)`);
    if (s.length > 255 && sep) near(left(), [], () => x.treplace(long(s), long(sep), long(by)), cut.join(by), `replace in a long text (${s.length} letters, ${cut.length} parts)`);
  }
  for (let i = 0; i < 5000; i++) {
    const ws = Array.from({ length: rnd(i % 5 ? 6 : 40) }, () => word(rnd(20) ? rnd(24) : rnd(600))), sep = word(rnd(3) ? rnd(3) : rnd(40)); near(left(), rnd(2) ? ws : [], (...ps) => { const p = list(ps.length ? ps : ws.map(long)), q = put(sep); return x.tjoin(p, q); }, ws.join(sep), `join of ${ws.length} texts with ${show(sep)}`);
    const s = word(rnd(i % 30 ? 12 : 400)), n = pick([0, 1, 2, 3, 5, 9, 33, -1, -9007199254740991, rnd(300)]); near(left(), [], () => x.trepeat(long(s), BigInt(n)), s.repeat(Math.max(0, n)), `repeat(${show(s)}, ${n})`);
  }
  // capitals and small letters: every letter there is, at every place
  for (let i = 0; i < 65536; i += i < 300 ? 1 : 1 + rnd(90)) for (const a of [65, 97]) {
    const s = word(rnd(9)).replace(/[^ -~]/g, 'Zz'[rnd(2)]) + String.fromCharCode(i) + 'aAzZ[`@{'.slice(rnd(9)); near(left(), [s], (p) => x.tcase(p, a), i > 127 ? 0 : a === 65 ? s.toLowerCase() : s.toUpperCase(), `${a === 65 ? 'lower' : 'upper'}(${show(s)})`);
  }
  // numbers: JavaScript may be asked, but not about plain ones
  const { NONE, ASK } = S.wasmText, whole = (s) => { const t = s.trim().replace(/_/g, ''), m = /^([-+]?)(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|[0-9]+)$/.exec(t); return m ? (m[1] === '-' ? -BigInt(m[2]) : BigInt(m[2])) : null; };
  const real = (s) => { const t = s.trim(); return /^[-+]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][-+]?[0-9]+)?$/.test(t) ? Number(t) : /^[-+]?(inf|nan)$/.test(t) ? NaN : null; };
  const one = (s) => {
    const w = whole(s), f = real(s), plain = /^[-+]?\d{1,15}$/.test(s), flat = /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) && s.replace(/\D/g, '').length < 16;
    near(left(), [s], (p) => { const r = x.ttoint(p); return (r === ASK && !plain) || (r === NONE && w === null) || (r === w && w <= 9007199254740991n && w >= -9007199254740991n) ? 1 : String(r); }, 1, `to_int(${show(s)})`);
    near(left(), [s], (p) => { const r = x.ttofloat(p); return (Number.isNaN(r) && !flat) || (f !== null && Object.is(r, f)) ? 1 : String(r); }, 1, `to_float(${show(s)})`);
  };
  for (const s of ['', '-', '+', '.', '-.', '5.', '.5', '-.5', '+5', '-0', '-0.0', '0', '00012', '1_000', '_', '0x1f', '-0x1F', '0b101', '0o17', '0x', '1e5', '1E-3', 'inf', '-nan', ' 12', '12 ', '\u00a012', '- 5', '--5', '1.2.3', '1-', '٣', '\uff11', '1\0', '999999999999999', '9999999999999999', '000000000000000000012', '0.1', '0.3', '123456.789012345', '9007199254740993', '.000000000000001', '0000000000000001.5']) one(s);
  for (let i = 0; i < 12000; i++) { let s = pick(['', '', '-', '+']) + (rnd(3) ? int() : rnd(1000)); if (rnd(3) === 0) { const k = rnd(s.length + 1); s = s.slice(0, k) + '.' + s.slice(k); } if (rnd(6) === 0) { const k = rnd(s.length + 1); s = s.slice(0, k) + pick(['.', ' ', '_', 'x', 'e', '-', 'é', '/', ':', '\0', 'o', 'b', '٣']) + s.slice(k); } one(s); }
  function int() { let s = ''; for (let n = 1 + rnd(18); n > 0; n--) s += rnd(10); return s; }
  // too long for a text: JavaScript has to say so
  const big = (n) => { const p = put('ab'); view().setInt32(p, n, true); return p; }, LONGEST = 2 ** 29 - 24;
  near(16, [], () => { stops(() => x.trepeat(put('abc'), BigInt(Math.floor(LONGEST / 3) + 1)), 'a text repeated too often'); stops(() => x.trepeat(put('a'), 2n ** 52n), 'a text repeated far too often'); stops(() => x.trepeat(put('ab'.repeat(2048)), 2n ** 52n), 'a text repeated so often that its length is 0 again'); stops(() => x.tsplit(big(2 ** 26 + 1), put(',')), 'a very long text that is split');
    stops(() => x.tjoin(list([big(2 ** 28), big(2 ** 28)]), put('')), 'texts that are too long together'); stops(() => x.tjoin(list([put('a'), put('b'), put('c')]), big(2 ** 28)), 'a separator that is too long'); stops(() => x.treplace(put('aaaa'), put('a'), big(2 ** 27)), 'a text that gets too long'); return 1; }, 1, 'texts that are too long');
}
// Sorting: by the letters, as numbers, and a text before every longer one that begins with it
function sorting() {
  const kinds = [(n) => 'k' + rnd(n), (n) => String(rnd(n)).padStart(8, '0'), () => word(rnd(12)), () => 'a'.repeat(rnd(40)), () => '\0'.repeat(rnd(20)) + (rnd(3) ? '' : 'a'), (n) => 'the same long beginning, more than one look can see ' + rnd(n), (n) => 'é' + rnd(n), (n) => (rnd(50) ? '' : 'Ā') + 'word' + rnd(n),
    (n) => 'ab'.repeat(rnd(5)) + (rnd(2) ? 'é' : '\u0100') + rnd(9), () => 'xy', (n, i) => String(1e6 + i), (n, i) => String(9e6 - i), (n, i) => String(1e6 + (i ^ (i % 97 === 0))), () => String.fromCharCode(rnd(65536), rnd(65536)), () => 'long '.repeat(50 + rnd(3)) + rnd(40), () => String.fromCharCode(...Array.from({ length: 8 + rnd(3) }, () => pick([0, 1, 128, 255])))];
  const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const n of [0, 1, 2, 3, 4, 7, 11, 12, 13, 14, 23, 24, 25, 26, 40, 100, 300, 1000, 4095, 4096, 4097, 9000]) kinds.forEach((kind, k) => {
    for (let again = n < 30 ? 12 : n < 2000 ? 3 : 1; again > 0; again--) {
      const ws = Array.from({ length: n }, (_, i) => kind(rnd(2) ? n + 1 : 10, i)), way = rnd(3);
      near(16 + 8 * rnd(20), n < 12 ? ws : [], (...ps) => {
        const all = n < 12 ? ps : ws.map((s) => (s.length > 255 && way ? x.tcat(put(s.slice(0, way)), put(s.slice(way))) : put(s))), p = list(all), d = view().getInt32(p + 8, true), had = x.heap.value; x.tsort(d, n);
        if (ws.every((s) => s.length < 256) && x.heap.value !== had) say(`sorting ${n} texts leaves ${x.heap.value - had} bytes behind`); const v = view(), now = new Set(Array.from({ length: n }, (_, i) => v.getFloat64(d + 8 * i, true))); if (all.some((q) => !now.has(q))) say(`sorting ${n} texts loses one`); return p;
      }, [...ws].sort(by), `sort of ${n} texts (kind ${k})`);
    }
  });
}
// maps: a key is found again however it was made: in one go, joined from two, or from a text and an int; and nothing else is
function maps() {
for (let round = 0; round < 60; round++) {
  start(); const m = x.mnew(), js = new Map(), kind = round % 6, val = (e) => view().getFloat64(e + 8, true);
  const key = () => { const n = rnd(400); return kind === 0 ? 'w' + n : kind === 1 ? '\0'.repeat(n % 40) : kind === 2 ? n + ',' + n % 7 : kind === 3 ? 'some words in front of ' + n : kind === 4 ? 'long '.repeat(60) + n % 50 : pick([word(rnd(3)), String(n), '']); };
  const text = (s) => {
    const d = /[1-9]\d{0,14}$|0$/.exec(s), cut = rnd(s.length + 1), how = rnd(4), half = (t) => { const p = put(t); if (rnd(2)) x.thash(p); return p; };
    if (s.length > 255 && rnd(3) === 0) { const p = x.tslice(put('x' + s + 'yz'), 1n, BigInt(s.length + 1)); if (rnd(2)) x.thash(p); return p; }   // (part of a longer text)
    return how === 0 && d ? x.tcati(half(s.slice(0, d.index)), BigInt(d[0])) : how < 3 ? x.tcat(half(s.slice(0, cut)), half(s.slice(cut))) : put(s);
  };
  for (let i = 0; i < 1500; i++) {
    tried++; const s = key(), p = text(s), e = x.mfind(m, p); if (!!e !== js.has(s) || (e && val(e) !== js.get(s))) { say(`a map with ${js.size} keys: ${show(s)} is ${e ? val(e) : 'not there'}, not ${js.get(s)}`); break; }
    if (rnd(3) === 0) { x.mdel(m, p); js.delete(s); } else { const at = e || x.madd(m, p); view().setFloat64(at + 8, i, true); js.set(s, i); }
    if (view().getInt32(m, true) !== js.size) { say(`a map says it has ${view().getInt32(m, true)} keys, not ${js.size}`); break; }
  }
}
}
// Long texts, each made from others: joined, cut, looked at, or left as they are for now. Whatever happens afterwards, each of them has
// to keep its letters: when others grow from it, when what was made in a `try` is dropped because it failed (these are opened and closed
// here as compiled code does it), and when the memory of a round of a loop is used again.
function long() {
  const u32 = (a) => view().getInt32(a, true), poke = (a, v) => view().setInt32(a, v, true), counts = { grown: 0, forks: 0, undone: 0, back: 0 };
  // its letters, without changing anything: x.tflat would write them out
  const letters = (p) => {
    const out = [], todo = [p], W = new Uint16Array(x.mem.buffer);
    while (todo.length) { const q = todo.pop(), n = u32(q), k = u32(q + 4); if (k === -1) { todo.push(u32(q + 12), u32(q + 8)); continue; } const at = (k < 0 ? u32(q + 8) : q) / 2 + 4; for (let i = 0; i < n; i += 4096) out.push(String.fromCharCode.apply(null, W.subarray(at + i, at + Math.min(n, i + 4096)))); }
    return out.join('');
  };
  const sound = (t) => {   // what's wrong with this text?
    const k = u32(t.p + 4), n = u32(t.p), got = n === t.s.length && letters(t.p); if (got !== t.s) return got === false ? `has ${n} letters, not ${t.s.length}` : `now differs at letter ${[...Array(n).keys()].find((i) => got[i] !== t.s[i])} of ${n}`;
    if (k === -2) { const b = u32(t.p + 8); if (u32(b - 8) !== S.wasmText.MAGIC[0] || u32(b - 4) !== S.wasmText.MAGIC[1]) return "is in a block that isn't one"; if (u32(b) < n || u32(b + 4) < u32(b)) return `has ${n} letters, in a block with ${u32(b)} in use and room for ${u32(b + 4)}`; }
    const h = k < -1 ? u32(t.p + 12) : k; if (h > 0 && h !== x.thash(put(t.s))) return 'has a wrong hash';
  };
  // the last part of a text, made anew, and joined from two if there's room for that
  const ending = (t) => { const s = t.s.slice(rnd(t.s.length)), k = rnd(s.length); return { p: k ? x.tcat(put(s.slice(0, k)), put(s.slice(k))) : put(s), s }; };
  for (let round = 0; round < 400 && bad < 5; round++) {
    start(); x.heap.value = first; x.enter(first); let texts = [], open = [], ends = [], log = []; const kind = round % 4;
    const make = (s) => { const t = { p: put(s), s }; texts.push(t); return t; }, big = () => texts.filter((t) => t.s.length >= 256), some = () => { const b = big(); return rnd(8) && b.length ? (rnd(5) ? b[b.length - 1 - (rnd(4) ? 0 : rnd(Math.min(3, b.length)))] : pick(b)) : pick(texts); }, add = (p, s, what) => { log.push(what); texts.push({ p, s }); };
    make(word(250 + rnd(20))); make(word(1 + rnd(6)) || 'a');
    for (let k = 0; k < 120 && bad < 5; k++) {
      tried++; const t = some(); if (!t.s) continue; const op = pick(kind === 0 ? [0, 0, 5, 5, 5, 8, 9, 10] : [0, 0, 0, 0, 5, 5, 5, 5, 8, 9, 10, 11, 11, 13, 13, 15, 16]), id = (t) => '#' + texts.indexOf(t);
      if (op < 5) { const o = rnd(4) ? make(word(1 + rnd(rnd(5) ? 4 : 40))) : some(); if (t.s.length + o.s.length > 6000) continue; add(x.tcat(t.p, o.p), t.s + o.s, `${id(t)} + ${id(o)}`); }
      else if (op < 8) {   // look at it
        const was = u32(t.p + 4), base = was === -1 ? u32(t.p + 8) : 0, room = was === -1 && u32(base + 4) === -2 && u32(u32(base + 8)) === u32(base), what = rnd(5); let got, want; if (was !== -1 && rnd(3)) continue; log.push('look at ' + id(t));
        if (what === 0) { const o = rnd(2) ? some() : ending(t); got = x.tends(t.p, o.p); want = +t.s.endsWith(o.s); } else if (what === 1) { const i = rnd(t.s.length); got = x.tunit(t.p, BigInt(i)); want = t.s.charCodeAt(i); } else if (what === 2) { got = x.thash(t.p); want = x.thash(put(t.s)); }
        else if (what === 3) { const o = some(); got = x.teq(t.p, o.p); want = +(t.s === o.s); } else { got = x.tcmp(t.p, put(t.s)); want = 0; }
        if (got !== want) say(`${log.join('; ')}: gives ${got}, not ${want}`); if (was === -1) counts[room ? 'grown' : 'forks']++;
      }
      else if (op === 8) { const a = rnd(t.s.length + 1), b = rnd(2) ? t.s.length : a + rnd(t.s.length - a + 1); add(x.tslice(t.p, BigInt(a), BigInt(b)), t.s.slice(a, b), `slice(${id(t)}, ${a}, ${b})`); }
      else if (op === 9) { const o = make(pick([' ', '\n\t', '\u3000', '  x '])); add(x.tcat(o.p, t.p), o.s + t.s, `${id(o)} + ${id(t)}`); const w = texts[texts.length - 1]; add(x.ttrim(w.p), w.s.trim(), `trim(${id(w)})`); }
      else if (op === 10) {   // is something in it, does it start with it, what's its first character, and the one at i? (also when what's looked for is long)
        const o = rnd(3) ? { p: 0, s: t.s.slice(rnd(t.s.length)).slice(0, 1 + rnd(5)) } : some(), q = o.p || put(o.s), i = rnd(3) ? rnd(t.s.length) : t.s.length - 1, what = rnd(4), char = String.fromCodePoint(t.s.codePointAt(i)); log.push(`${['find', 'starts_with', 'code', 'the character at ' + i + ' of'][what]} ${id(t)}`);
        const got = what === 0 ? Number(x.tfind(t.p, q)) : what === 1 ? x.tstarts(t.p, q) : what === 2 ? Number(x.tcode(t.p)) : read(x.tnext(x.tflat(t.p), i, t.s.length)), want = what === 0 ? t.s.indexOf(o.s) : what === 1 ? +t.s.startsWith(o.s) : what === 2 ? t.s.codePointAt(0) : char;
        if (got !== want) say(`${log.join('; ')}: gives ${got}, not ${want}`);
      }
      else if (op < 13 && open.length < 3) {   // a `try` begins
        const c = { made: x.made.value, mark: u32(AT.LOG_MARK), at: x.log.value - u32(AT.LOG_AT), texts: texts.slice(), rounds: ends.length }; open.push(c); log.push('try {'); x.made.value = x.heap.value; poke(AT.LOG_MARK, c.at); poke(AT.HELD_LEN, 0); x.depth.value++;
      }
      else if (op < 15 && open.length && open[open.length - 1].rounds === ends.length) {   // it ends, or fails
        const c = open.pop(), ok = rnd(2); log.push(ok ? '}' : 'fail }'); if (!ok) { x.unwind(c.at); texts = c.texts; counts.undone++; }
        x.depth.value--; poke(AT.LOG_MARK, c.mark); poke(AT.HELD_LEN, 0); x.made.value = c.made; if (ok && !x.depth.value) x.log.value = u32(AT.LOG_AT);
      }
      else if (op === 15 && ends.length < 2) { ends.push({ top: x.heap.value, keep: x.keep.value, texts: texts.slice(), tries: open.length }); x.keep.value = -1; log.push('round {'); }
      else if (op > 15 && ends.length && ends[ends.length - 1].tries === open.length) {   // a round of a loop ends: what it made isn't used any more
        const c = ends.pop(); log.push('}'); texts = c.texts; if (x.keep.value >>> 0 >= c.top) { x.heap.value = c.top; counts.back++; } x.keep.value = Math.min(x.keep.value >>> 0, c.keep >>> 0) | 0;
      }
      const top = x.heap.value; for (const t of texts) { const m = sound(t); if (m) { say(`${log.join('; ')}: ${id(t)} ${m}`); break; } } x.heap.value = top;
    }
  }
  if (process.env.SHOW) console.log(counts);
}
