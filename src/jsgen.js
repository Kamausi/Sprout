

// Sprout -> JavaScript backend. Stands on V8/SpiderMonkey JITs the way the native backend
// stands on LLVM: typed numeric code becomes plain JS arithmetic the JIT can specialise.
//
// Failure + rollback: before something changes inside a live transaction (a 'failure context'), a note is made of
// what was there. When the context fails, the notes are gone through backwards, back to where it began. Notes that
// have become unnecessary are thrown away from time to time ($tidy), so a `try` can go on for as long as it likes.
// A function's own variables need no notes: the code of the `try` keeps what was in them.
(function (V) {
  const RUNTIME = `
const $FAIL = { sprout: 'fail' }, $CANCEL = { sprout: 'cancel' };
// $L: the notes, four places each: a function that undoes it, and what it gets: what changed, where, and what was there.
// $D: how many contexts are open. $TX: the number of the innermost, higher than any before it. $M: how long $L was when it began.
// $K: what else has come since the outermost began: notes that are gone by now, copies, and a sixteenth of what was put in long lists and
// texts (it may be that only the notes still have those). $B: what $L.length + $K was when the innermost began, $E: when its notes were last
// looked through ($tidy), and $N: when to do that again.
let $D = 0, $TX = 0, $T = 0, $M = 0, $K = 0, $B = 0, $E = 0, $N = 4096; const $L = [], $S = [];
// What was made inside the current context, or remembered whole there, has its number, or that of one inside it that
// ended well. It needs no notes: if the context fails, nobody can reach it, or it's put back whole.
const $new = (x) => { if ($D) { x.$tx = $TX; if (x.length > 255) $K += x.length >> 4; } return x; };
const $logs = (o) => $D !== 0 && !(o.$tx >= $TX);
const $enter = () => { $D++; $S.push($TX, $M, $B, $E); $TX = ++$T; $M = $L.length; $N = ($B = $E = $M + $K) + 4096; return $M; };
const $ok = () => {
  const from = $B, seen = $E - from; $E = $S.pop(); $B = $S.pop(); $M = $S.pop(); $TX = $S.pop();
  if (--$D === 0) { $L.length = $K = 0; $N = 4096; return; }
  // What was looked through in there may still be too much out here, unless it's more than all that came before it: then there's little it could go
  // together with. (So where contexts end one after the other, each around the last, not every one of them looks through the same notes again.)
  if (seen > from - $B) $E += seen - (from - $B);
  $N = $E + 4096; if ($L.length + $K > $N) $tidy(); };
const $R = [];   // what's left to do once everything is undone
const $back = (m) => { if ($L.length > m) $K += $L.length - m; while ($L.length > m) { const o = $L.pop(), k = $L.pop(), a = $L.pop(); $L.pop()(a, k, o); } while ($R.length) $R.pop()(); };
const $undo = (m) => { $back(m); $ok(); $why = null; };
const $Uat = (a, k, o) => { a[k] = o; }, $Upush = (a) => { a.pop(); }, $Upop = (a, k, o) => { a.push(o); }, $Uvar = (c, tx, o) => { c.set(o); c.$tx = tx; };
const $Uset = (m, k, o) => { m.set(k, o); }, $Uadd = (m, k) => { $mdel(m, k); };
const $size = (o) => (o.$s !== undefined ? 8 : o.length);
const $Uall = (a, tx, o) => {
  if (o.$s !== undefined) Object.assign(a, o);
  else { const n = o.length; if (a.length > n) a.length = n; for (let i = 0; i < n; i++) if (i < a.length) a[i] = o[i]; else a.push(o[i]); }
  a.$tx = tx; };
const $note = (f, a, k, o) => { if ($L.length + $K > $N) $tidy(); if (typeof o === 'string' && o.length > 255) $K += o.length > 1023 ? 64 : 16; $L.push(f, a, k, o); };      // (what it's about happens only after this: $tidy may remember a list as it is now)
// Remember a list or struct whole, as it is now: from here on it needs no notes in this context.
const $copy = (a) => (a.$s !== undefined ? { ...a } : a.slice());
const $save = (a) => {
  const all = a.$of; if (all !== undefined) { if (!$logs(all)) return; if (8 * a.length < all.length) { for (let i = 0; i < a.length; i++) $lg(a, i); return; } a = all; }
  const o = $copy(a); $L.push($Uall, a, a.$tx, o); $K += $size(o); a.$tx = $TX; };
const $saves = (o) => { if ($logs(o)) $save(o); for (const k in o) { const x = o[k]; if (x !== null && typeof x === 'object' && x.$s !== undefined && x.$v === undefined) $saves(x); } };   // with the structs in it
// Throw away the notes of this context that nobody needs: those about something that was made in it (the contexts inside
// it, over by now, made notes about that), and those about a variable or a key of a map that has one already. For a list
// or struct with many notes, one takes the place of all: the whole of it as it was when the context began.
const $tidy = () => {
  const all = $L.length, own = all - $M, since = all + $K - $E; if (2 * since < own) { $N = $E + own - since; return; }      // (most of them were looked through already)
  const seen = new Map(), whole = []; let a, s, w = $M;
  const about = (x) => { if (x !== a) { a = x; s = seen.get(x); if (!s) seen.set(x, s = { own: x.$tx >= $TX, tx: x.$tx, one: x instanceof Map, n: 0, all: false, was: null, keys: null }); } };
  for (let r = $L.length - 4; r >= $M; r -= 4) { about($L[r + 1]); if ($L[r] === $Uall || $L[r] === $Uvar) { s.tx = $L[r + 2]; s.own = s.tx >= $TX; } if ($L[r] === $Uall) s.all = true; else s.n += $L[r] === $Upiece ? $L[r + 3].length : 1; if ($L[r] === $Uvar) s.one = true; }
  for (const [x, s] of seen) if (!s.own && !s.one && (s.all || (s.n > 3 && (x.$s !== undefined || 4 * s.n >= x.length)))) whole.push(x, s), s.all = true; else s.all = false;
  if (whole.length) for (let r = $L.length - 4; r >= $M; r -= 4) {
    about($L[r + 1]); if (!s.all) continue;
    if ($L[r] === $Uall) s.was = $L[r + 3]; else { if (!s.was) { s.was = $copy(a); $K += $size(a); } $L[r](s.was, $L[r + 2], $L[r + 3]); } }
  for (let r = $M; r < $L.length; r += 4) {
    const f = $L[r]; about($L[r + 1]); if (s.own || s.all) continue;
    if (f === $Uvar) s.all = true;
    else if (s.one) {               // (a map:) once a key was new, or was removed, nothing that happened to it later matters. Was it new, and is it gone: nothing at all
      const keys = s.keys || (s.keys = new Map()), k = $L[r + 2], had = keys.get(k), what = f === $Uset ? 1 : 2; if (had >= what) continue; keys.set(k, what);
      if (f === $Uadd && !a.has(k)) continue; }
    if (w < r) for (let i = 0; i < 4; i++) $L[w + i] = $L[r + i];
    w += 4; }
  $L.length = w;
  for (let i = 0; i < whole.length; i += 2) { const x = whole[i], s = whole[i + 1]; $L.push($Uall, x, s.tx, s.was); x.$tx = $TX; }
  $K += all - $L.length; $N = ($E = $L.length + $K) + 4096; };
// Checked boundaries: an untyped value going into a typed function's parameter is checked first.
let $why = null;
const $ck = (v, ok, fn, i, p, want, line) => ok(v) ? v : $bad(fn, i, p, want, v, line);
const $bad = (fn, i, p, want, v, line) => { $why = fn + "() wants " + want + " for '" + p + "' (argument " + i + (line ? ", line " + line : "") + "), but got " + $kind(v) + (typeof v === 'string' ? ' ' + JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v) : typeof v === 'number' || typeof v === 'boolean' ? ' ' + v : ''); throw $FAIL; };
const $idx = (a, i) => {
  if (a instanceof Map) { if (a.has(i)) return a.get(i); throw $FAIL; }
  if (a != null && Number.isInteger(i) && i >= 0 && i < a.length) return a[i]; throw $FAIL; };
// Arrays and bytes the checker has typed, with an int index: one shape each, so V8 inlines them.
// (An int past 2^53 is a BigInt and compares false with any length: still out of bounds.)
const $ia = (a, i) => { if (i >= 0 && i < a.length) return a[i]; throw $FAIL; };
const $low8 = (v) => typeof v === 'number' ? v : Number(BigInt.asUintN(8, v));   // what goes into bytes: they keep the lowest 8 bits themselves, but take no BigInt
// Maps the checker has typed, with a string key: a direct lookup, and the write is only logged when it can be undone.
const $im = (m, k) => { const v = m.get(k); if (v === undefined && !m.has(k)) throw $FAIL; return v; };
const $sm = (m, k, v) => { if ($D !== 0) $set(m, k, v); else m.set(k, v); };
// cold: writes are inlined, notes aren't. (A slice of bytes is a window on them, so it's them that the note is about: $of)
const $lg = (a, k) => { const all = a.$of; if (all !== undefined) { k += a.byteOffset - all.byteOffset; a = all; } if (a.$tx >= $TX) a.$tx = $TX; else $note($Uat, a, k, a[k]); };
const $lv = (c, o) => { if (c.$tx > $TX) c.$tx = $TX; else { $note($Uvar, c, c.$tx, o); c.$tx = $TX; } };   // a variable: one note in each context
const $set = (a, i, v) => {
  if (a instanceof Map) {
    if ($logs(a)) { if (a.has(i)) $note($Uset, a, i, a.get(i)); else $note($Uadd, a, i, 0); }
    a.set(i, v); return; }
  if (!(Number.isInteger(i) && i >= 0 && i < a.length)) throw $FAIL;
  if ($logs(a)) $lg(a, i);
  a[i] = typeof v === 'bigint' && a instanceof Uint8Array ? $low8(v) : v; };
// A removal that's undone puts the key back where it was, and a JavaScript Map only adds at the end. So a map
// that had a removal to undo gets numbers for its keys, in order (m.$o: how far 'it' has got): $order sorts by
// them. Loops over the map (m.$w) hold their place: 'cur' is the last key they gave, 'at' its number.
const $mdel = (m, k) => { m.delete(k); if (m.$o) m.$o.n.delete(k); };
const $num = (m, k) => {
  const o = m.$o || (m.$o = { n: new Map(), c: 0, it: m.keys(), low: Infinity });
  while (!o.n.has(k)) { const x = o.it.next().value; if (!o.n.has(x)) o.n.set(x, ++o.c); }
  return o.n.get(k); };
const $order = (m) => {
  const o = m.$o, low = o.low, num = (k) => { const x = o.n.get(k); return x === undefined ? Infinity : x; }; if (low === Infinity) return;
  o.low = Infinity;
  const walks = (m.$w || []).map((w) => { const at = w.at !== undefined ? w.at : m.has(w.cur) ? $num(m, w.cur) : Infinity; return [w, [...w.it].filter((k) => !(num(k) <= at)).length]; });
  const late = [...m].filter(([k]) => !(num(k) < low)).sort(([a], [b]) => { const x = num(a), y = num(b); return x < y ? -1 : x > y ? 1 : 0; });
  for (const [k] of late) m.delete(k);
  for (const [k, v] of late) m.set(k, v);
  for (const [w, left] of walks) { w.it = m.keys(); for (let i = m.size - left; i > 0; i--) w.it.next(); } };
const $Umdel = (m, k, [v, n]) => { m.set(k, v); m.$o.n.set(k, n); if (n < m.$o.low) { if (m.$o.low === Infinity) $R.push(() => $order(m)); m.$o.low = n; } };
const $remove = (m, k) => {
  if (!m.has(k)) return;
  if (m.$w) for (const w of m.$w) if (w.cur === k && w.at === undefined) w.at = $num(m, k);
  if ($logs(m)) $note($Umdel, m, k, [m.get(k), $num(m, k)]);
  $mdel(m, k); };
const $walk = (m) => {
  const w = { it: m.keys(), cur: undefined, at: 0 }, off = () => { const i = m.$w.indexOf(w); if (i >= 0) m.$w.splice(i, 1); };
  (m.$w || (m.$w = [])).push(w);
  return { [Symbol.iterator]() { return this; }, next() { const r = w.it.next(); w.cur = r.value; w.at = undefined; if (r.done) off(); return r; }, return() { off(); return { done: true, value: undefined }; } }; };
// Structs are values: storing one copies it (nested structs too; arrays stay shared).
const $cp = (v) => {
  if (v === null || typeof v !== 'object' || v.$s === undefined || v.$v !== undefined) return v;   // enum values never change: shared
  const o = { $s: v.$s }; for (const k in v) if (k[0] !== '$') o[k] = $cp(v[k]); return $new(o); };
const $cps = (xs) => { if (Array.isArray(xs)) for (let i = 0; i < xs.length; i++) xs[i] = $cp(xs[i]); return xs; };      // a new list of structs others have too
// Assigning a whole struct through an inout parameter or 'for &x' overwrites it in place.
const $setall = (o, v) => { for (const k in v) if (k[0] !== '$') $setf(o, k, v[k]); };
const $setf = (o, k, v) => { if ($logs(o)) $lg(o, k); o[k] = v; };
// Untyped division: two whole numbers divide like ints (as typed code would); otherwise float.
const $ddiv = (a, b) => Number.isInteger(a) && Number.isInteger(b) ? $div(a, b) : a / b;
// int is 64-bit on every backend. Here an int is a plain number while JavaScript holds it exactly
// (|x| <= 2^53 - 1) and a BigInt beyond that, always in that one form, so === stays right. A result
// that doesn't fit in 64 bits stops the program, as in native code ($Iw: the wrap_ functions).
const $MS = 9007199254740991;
const $In = (x) => (x >= -9007199254740991n && x <= 9007199254740991n ? Number(x) : x);
const $Iw = (x) => $In(BigInt.asIntN(64, x));
const $I64 = (x, op, a, b, line) => { if (x > 9223372036854775807n || x < -9223372036854775808n) throw new Error('integer overflow: ' + (op === 'neg' ? '-(' + a + ')' : a + ' ' + op + ' ' + b) + " doesn't fit in 64 bits (line " + line + ')'); return $In(x); };
const $stuck = (m) => { throw new Error(m); };
const $iadd = (a, b, l) => { if (typeof a === 'number' && typeof b === 'number') { const r = a + b; if (r <= $MS && r >= -$MS) return r; } return $I64(BigInt(a) + BigInt(b), '+', a, b, l); };
const $isub = (a, b, l) => { if (typeof a === 'number' && typeof b === 'number') { const r = a - b; if (r <= $MS && r >= -$MS) return r; } return $I64(BigInt(a) - BigInt(b), '-', a, b, l); };
const $imul = (a, b, l) => { if (typeof a === 'number' && typeof b === 'number') { const r = a * b; if (r <= $MS && r >= -$MS) return r; } return $I64(BigInt(a) * BigInt(b), '*', a, b, l); };
const $ineg = (a, l) => (typeof a === 'number' ? -a : $I64(-a, 'neg', a, 0, l));
const $idiv = (a, b, l) => { if (typeof a === 'number' && typeof b === 'number') { if (b === 0) throw $FAIL; return Math.trunc(a / b); } const B = BigInt(b); if (B === 0n) throw $FAIL; return $I64(BigInt(a) / B, '/', a, b, l); };
const $imod = (a, b) => { if (typeof a === 'number' && typeof b === 'number') { if (b === 0) throw $FAIL; return a % b; } const B = BigInt(b); if (B === 0n) throw $FAIL; return $In(BigInt(a) % B); };
// contracts use mathematical integers, as the prover does: no wrapping, any size
const $sadd = (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a + b; if (r <= $MS && r >= -$MS) return r; } return $In(BigInt(a) + BigInt(b)); };
const $ssub = (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a - b; if (r <= $MS && r >= -$MS) return r; } return $In(BigInt(a) - BigInt(b)); };
const $smul = (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a * b; if (r <= $MS && r >= -$MS) return r; } return $In(BigInt(a) * BigInt(b)); };
const $sneg = (a) => (typeof a === 'number' ? -a : $In(-a));
const $sdiv = (a, b) => { if (typeof a === 'number' && typeof b === 'number') { if (b === 0) throw $FAIL; return Math.trunc(a / b); } const B = BigInt(b); if (B === 0n) throw $FAIL; return $In(BigInt(a) / B); };
// a float to an int: stops when it doesn't fit (NaN never does); + 0 turns -0 into 0
const $toi = (r, x, name, line) => { if (typeof x === 'bigint') return x; if (!(r >= -9223372036854775808 && r < 9223372036854775808)) throw new Error('integer overflow: ' + name + '(' + $showf(x) + ") doesn't fit in 64 bits (line " + line + ')'); return $In(BigInt(r)); };
const $int = (x, l) => { const r = typeof x === 'number' ? Math.trunc(x) : x; return r >= -$MS && r <= $MS ? Number(r) + 0 : $toi(r, x, 'int', l); };
// int("12 apples") is the whole number a text begins with, 0 if there's none
const $ints = (s, l) => { const m = /^([-+]?)(0[xX][0-9a-fA-F]+|[0-9]+)/.exec(s.trim()); if (!m) return 0;
  if (m[2].length < 16) { const n = Number(m[2]); return m[1] === '-' ? 0 - n : n; }
  const v = m[1] === '-' ? -BigInt(m[2]) : BigInt(m[2]); if (v !== BigInt.asIntN(64, v)) throw new Error("integer overflow: int() of a text whose number doesn't fit in 64 bits (line " + l + ')'); return $In(v); };
const $floor = (x, l) => { const r = typeof x === 'number' ? Math.floor(x) : x; return r >= -$MS && r <= $MS ? Number(r) + 0 : $toi(r, x, 'floor', l); };
const $round = (x, l) => { const r = typeof x === 'number' ? Math.round(x) : x; return r >= -$MS && r <= $MS ? Number(r) + 0 : $toi(r, x, 'round', l); };
const $imin = (a, b) => (a < b ? a : b), $imax = (a, b) => (a > b ? a : b);
const $bits = (x) => (typeof x === 'bigint' ? Number(BigInt.asIntN(32, x)) : x);   // bit operations work on 32 bits
const $div = (a, b) => { if (b === 0) throw $FAIL; return Math.trunc(a / b); };
const $mod = (a, b) => { if (b === 0) throw $FAIL; return a % b; };
const $eq = (a, b, f) => {      // f: there may be floats in them. (A struct or enum with a NaN in it isn't equal to anything, not even to itself)
  let wait = null;              // pairs still to be compared: a long row of pieces that hold each other takes no room on the stack
  for (;;) {
    if (a !== b || (f && a && a.$s)) {
      if (!a || !b || typeof a !== 'object') return false;
      if (a.$s) {
        if (a.$s !== b.$s || a.$v !== b.$v) return false;
        let x = null, y = null;
        for (const k in a) {
          if (k[0] === '$') continue;
          const p = a[k], q = b[k];
          if (p && p.$s) { if (x) (wait ??= []).push(x, y); x = p; y = q; }
          else if (p !== q && !$eq(p, q, f)) return false;
        }
        if (x) { a = x; b = y; continue; }
      } else if ((Array.isArray(a) && Array.isArray(b)) || (a instanceof Uint8Array && b instanceof Uint8Array)) { if (a.length !== b.length || !a.every((x, i) => $eq(x, b[i], f))) return false; }
      else if (!(a instanceof Map && b instanceof Map && a.size === b.size && [...a].every(([k, v]) => b.has(k) && $eq(v, b.get(k), f)))) return false;
    }
    if (!wait || !wait.length) return true;
    b = wait.pop(); a = wait.pop();
  }
};
const $nm = (s) => { const i = s.indexOf('$'); return i < 0 ? s : s.slice(0, i); };   // see src/names.js
const $isv = (v, e, c) => v !== null && typeof v === 'object' && v.$s === e && v.$v === c;
const $iter = (x) => x instanceof Map ? $walk(x) : x;
const $kind = (v) => v === null || v === undefined ? 'null' : typeof v === 'string' ? 'str' : typeof v === 'boolean' ? 'bool'
  : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : Array.isArray(v) ? 'array' : v instanceof Map ? 'map'
  : v instanceof Uint8Array ? 'bytes' : typeof v === 'function' ? 'fn' : v.$s ? $nm(v.$s) : 'object';
const $show = (v) => v === null ? 'null' : v instanceof Map ? '{' + [...v].map(([k, x]) => JSON.stringify(k) + ': ' + $showIn(x)).join(', ') + '}'
  : v instanceof Uint8Array ? 'bytes[' + Array.from(v.subarray(0, 16)).join(', ') + (v.length > 16 ? ', … ' + v.length + ' total' : '') + ']'
  : v && v.$file ? '<file ' + v.$file + '>'
  : Array.isArray(v) ? '[' + v.map($showIn).join(', ') + ']'
  : v && typeof v === 'object' && v.$v !== undefined ? $nm(v.$s) + '.' + v.$v + (Object.keys(v).some(k => k[0] !== '$') ? '(' + Object.keys(v).filter(k => k[0] !== '$').map(k => k + ': ' + $showIn(v[k])).join(', ') + ')' : '')
  : v && typeof v === 'object' && v.$s ? $nm(v.$s) + '{' + Object.keys(v).filter(k => k[0] !== '$').map(k => k + ': ' + $showIn(v[k])).join(', ') + '}'
  : typeof v === 'function' ? '<fn>' : v === undefined ? 'void' : String(v);
const $showIn = (v) => typeof v === 'string' ? JSON.stringify(v) : $show(v);
const $showf = (v) => Number.isInteger(v) ? v.toFixed(1) : String(v);
const $native = (name, lib) => () => { throw new Error("'" + name + "' is a C function from lib" + lib.replace(/^:/, '') + ": it runs in native builds (sprout build), not on the JS backend"); };
const $nativeOnly = (name) => () => { throw new Error(name + '() works with raw C memory: it runs in native builds (sprout build)'); };
// A broken contract is a bug, not a failure: it stops the program with the clause and the values.
// a contract that reads outside an array is broken, not failed
const $cok = (f) => { try { return f(); } catch (e) { if (e === $FAIL) return false; throw e; } };
const $snap = (v, seen = new Map()) => {   // a copy that later changes can't reach, for old(...)
  if (v === null || typeof v !== 'object') return v;
  if (seen.has(v)) return seen.get(v);
  if (v instanceof Uint8Array) return v.slice();
  if (Array.isArray(v)) { const c = []; seen.set(v, c); for (const x of v) c.push($snap(x, seen)); return c; }
  if (v instanceof Map) { const c = new Map(); seen.set(v, c); for (const [k, x] of v) c.set(k, $snap(x, seen)); return c; }
  if (!v.$s) return v;
  const c = {}; seen.set(v, c); for (const k in v) c[k] = $snap(v[k], seen); return c;
};
// The start of a value: a message about a list of a million numbers can't hold them all, and putting them together would take longer than the program.
const $start = (v) => {
  let room = 150;
  const few = (xs, f) => { const out = []; for (const x of xs) { if (room <= 0) { out.push('...'); break; } const n = room, t = f(x); room = Math.min(room, n - t.length - 2); out.push(t); } return out.join(', '); };
  const go = (v) => typeof v === 'string' ? JSON.stringify(v.length > 80 ? v.slice(0, 80) + '...' : v)
    : v instanceof Map ? '{' + few(v, ([k, x]) => JSON.stringify(k) + ': ' + go(x)) + '}' : Array.isArray(v) ? '[' + few(v, go) + ']'
    : v && typeof v === 'object' && v.$s && v.$v === undefined ? $nm(v.$s) + '{' + few(Object.keys(v).filter(k => k[0] !== '$'), k => k + ': ' + go(v[k])) + '}' : $showIn(v);
  return go(v);
};
const $contract = (kind, fn, text, line, vals) => {
  const shown = vals ? Object.entries(vals).map(([k, v]) => k + ' = ' + $start(v)).join(', ') : '';
  throw new Error('contract broken: ' + kind + ' ' + text + (fn ? " of '" + fn + "'" : '') + ' (line ' + line + ')' + (shown ? ' with ' + shown : ''));
};
const $b64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const $cancelled = (t) => { for (; t; t = t.p) if (t.c) return true; return false; };
// Numbers in bytes, the lowest byte first: put together in $n8, and then copied. What's no number looks the same everywhere.
const $n8 = new Uint8Array(8), $nv = new DataView($n8.buffer);
const $in = (b, i, n) => { if (!(Number.isInteger(i) && i >= 0 && i + n <= b.length)) throw $FAIL; };
const $of4 = (x) => { if (x === x) $nv.setFloat32(0, x, true); else $nv.setUint32(0, 0x7fc00000, true); };
const $of8 = (x) => { if (x === x) $nv.setFloat64(0, x, true); else { $nv.setUint32(0, 0, true); $nv.setUint32(4, 0x7ff80000, true); } };
const $get = (b, i, n) => { $in(b, i, n); for (let k = 0; k < n; k++) $n8[k] = b[i + k]; };
const $put = (b, i, n) => { if ($D !== 0) for (let k = 0; k < n; k++) $lg(b, i + k); for (let k = 0; k < n; k++) b[i + k] = $n8[k]; };
const $Upiece = (a, k, o) => { a.set(o, k); };
// (see sines.js: the same bits everywhere)
${V.SINES.farJS('$distant')}
${V.SINES.js('$sin', false, '$distant')}
${V.SINES.js('$cos', true, '$distant')}
const $b = {
  print: (...a) => { $out(a.join(' ')); },
  wrap_add: (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a + b; if (r <= $MS && r >= -$MS) return r; } return $Iw(BigInt(a) + BigInt(b)); },
  wrap_sub: (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a - b; if (r <= $MS && r >= -$MS) return r; } return $Iw(BigInt(a) - BigInt(b)); },
  wrap_mul: (a, b) => { if (typeof a === 'number' && typeof b === 'number') { const r = a * b; if (r <= $MS && r >= -$MS) return r; } return $Iw(BigInt(a) * BigInt(b)); },
  len: (x) => x instanceof Map ? x.size : x.length,
  str: (x) => typeof x === 'string' ? x : $show(x),
  int: (x, l) => typeof x === 'string' ? $ints(x, l) : $int(typeof x === 'boolean' ? +x : x, l),
  float: (x) => Number(x),
  // smallest first, stable; NaN goes last. Whole numbers take the engine's numeric sort.
  sort: (a) => {
    if (!Array.isArray(a)) throw $FAIL;
    if ($logs(a)) $save(a);
    if (a.every((v) => Number.isInteger(v) && !Object.is(v, -0))) { const f = Float64Array.from(a).sort(); for (let i = 0; i < f.length; i++) a[i] = f[i]; return; }
    a.sort((x, y) => (x < y ? -1 : x > y ? 1 : x === y ? 0 : x !== x ? (y !== y ? 0 : 1) : -1));
  },
  push: (a, v) => { if ($D !== 0) { if (!(a.$tx >= $TX)) $note($Upush, a, 0, 0); else if ((a.length & 255) === 255) $K += 16; } a.push(v); },
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000,
  random: () => Math.random(),
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, round: Math.round,
  sin: $sin, cos: $cos, tan: Math.tan, atan2: Math.atan2, pow: Math.pow, exp: Math.exp, log: Math.log,
  min: Math.min, max: Math.max,
  bytes_of: (s) => $new(new TextEncoder().encode(s)),
  text: (b) => new TextDecoder().decode(b),
  slice: (x, a, b) => {
    if (!(Number.isInteger(a) && Number.isInteger(b) && 0 <= a && a <= b && b <= x.length)) throw $FAIL;
    if (!(x instanceof Uint8Array)) return x.slice(a, b);
    const part = x.subarray(a, b); part.$of = x.$of || x; return part; },   // bytes: a view, no copy
  read_file: (p) => { const d = $fs.read(p); if (!d) throw $FAIL; return d; },
  py_exec: (c) => { if (!$py().exec(c)) throw $FAIL; },
  py_eval: (e, j) => { const r = $py().eval(e, j); if (r == null) throw $FAIL; return r; },
  py_set: (n, j) => { if (!$py().set(n, j)) throw $FAIL; },
  py_error: () => $host.py ? $host.py.error() : '',
  map_file: (p) => { const d = $fs.map ? $fs.map(p) : $fs.read(p); if (!d) throw $FAIL; return d; },
  write_file: (p, d) => { $fs.write(p, typeof d === 'string' ? new TextEncoder().encode(d) : d); },
  exists: (p) => $fs.exists(p),
  open: (p) => { const h = $fs.open(p); if (!h) throw $FAIL; h.$file = p; return h; },
  read_chunk: async (t, h, n) => { const r = await h.read(n); if ($cancelled(t)) throw $CANCEL; return r; },
  close: (h) => { h.close(); },
  dict: () => $new(new Map()),
  keys: (m) => [...m.keys()],
  values: (m) => [...m.values()],
  has: (m, k) => m.has(k),
  remove: (m, k) => $remove(m, k),
  kind: (v) => $kind(v),
  split: (s, sep) => $new(s.split(sep)),
  join: (xs, sep) => xs.map(x => typeof x === 'string' ? x : $show(x)).join(sep),
  trim: (s) => s.trim(), lower: (s) => s.toLowerCase(), upper: (s) => s.toUpperCase(),
  find: (s, sub) => { const i = s.indexOf(sub); if (i < 0) throw $FAIL; return i; },
  replace: (s, a, b) => s.split(a).join(b),
  starts_with: (s, p) => s.startsWith(p), ends_with: (s, p) => s.endsWith(p),
  char: (c) => String.fromCodePoint(c),
  code: (s) => { if (!s.length) throw $FAIL; return s.codePointAt(0); },
  repeat: (s, n) => s.repeat(Math.max(0, n)),
  to_int: (s) => { const t = s.trim().replace(/_/g, ''); if (!/^[-+]?(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|[0-9]+)$/.test(t)) throw $FAIL;
    const neg = t[0] === '-', u = t.replace(/^[-+]/, '');
    if (u.length > 15) { const v = neg ? -BigInt(u) : BigInt(u); if (v !== BigInt.asIntN(64, v)) throw $FAIL; return $Iw(v); }   // exact past 2^53; what takes more than 64 bits isn't an int
    const n = /^0[box]/.test(u) ? parseInt(u.slice(2), { b: 2, o: 8, x: 16 }[u[1]]) : parseInt(u, 10); return neg ? -n : n; },
  to_float: (s) => { const t = s.trim(); if (!/^[-+]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][-+]?[0-9]+)?$|^[-+]?(inf|nan)$/.test(t)) throw $FAIL;
    return /inf/.test(t) ? (t[0] === '-' ? -Infinity : Infinity) : /nan/.test(t) ? NaN : Number(t); },
  new_bytes: (n) => $new(new Uint8Array(Math.max(0, n))),
  bytes_from: (xs) => { const n = xs.length, b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = $low8(xs[i]); return $new(b); },
  concat: (a, b) => { if (a instanceof Uint8Array) { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return $new(r); } return typeof a === 'string' ? a + b : $new(a.concat(b)); },
  array: (n, v) => {
    n = Math.max(0, Number(n));
    if (v === null || typeof v !== 'object') return $new(new Array(n).fill(v));   // plain values need no copy
    return $new(Array.from({ length: n }, () => $cp(v)));
  },
  pop: (a) => { if (!a.length) throw $FAIL; if ($logs(a)) $note($Upop, a, 0, a[a.length - 1]); return a.pop(); },
  read_f32: (b, i) => { $get(b, i, 4); return $nv.getFloat32(0, true); },
  read_f64: (b, i) => { $get(b, i, 8); return $nv.getFloat64(0, true); },
  read_i32: (b, i) => { $in(b, i, 4); return b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24; },
  f32_bytes: (x) => { $of4(x); return $new($n8.slice(0, 4)); },
  f64_bytes: (x) => { $of8(x); return $new($n8.slice()); },
  write_f32: (b, i, x) => { $in(b, i, 4); $of4(x); $put(b, i, 4); },
  write_f64: (b, i, x) => { $in(b, i, 8); $of8(x); $put(b, i, 8); },
  write_i32: (b, i, x) => { $in(b, i, 4); $nv.setInt32(0, typeof x === 'number' ? x : Number(BigInt.asIntN(32, x)), true); $put(b, i, 4); },
  copy_bytes: (to, at, from, start, n) => {
    if (!(Number.isInteger(n) && n >= 0)) throw $FAIL; $in(to, at, n); $in(from, start, n); if (n === 0) return;
    const all = to.$of || to, k = at + to.byteOffset - all.byteOffset;
    if ($logs(all)) { $K += n >> 4; $note($Upiece, all, k, all.slice(k, k + n)); }
    if (n < 100 && all !== (from.$of || from)) for (let j = 0; j < n; j++) to[at + j] = from[start + j]; else to.set(from.subarray(start, start + n), at); },
  null_ptr: () => null, is_null: (p) => p == null,
  read_ptr: $nativeOnly('read_ptr'), ptr_cell: $nativeOnly('ptr_cell'), ptr_str: $nativeOnly('ptr_str'), ptr_bytes: $nativeOnly('ptr_bytes'),
  sleep: async (t, s) => { await new Promise(r => setTimeout(r, s * 1000)); if ($cancelled(t)) throw $CANCEL; },
};
const $py = () => { if (!$host.py) throw new Error("Python isn't available here: std/py runs with 'sprout run' (Python 3 installed), in native builds, and in the playground"); return $host.py; };
const $sync = (t, fs) => Promise.all(fs.map(f => f({ c: false, p: t })));
const $race = (t, fs) => new Promise((res, rej) => {
  const kids = fs.map(() => ({ c: false, p: t })); let done = false;
  fs.forEach((f, i) => f(kids[i]).then(v => {
    if (done) return; done = true; kids.forEach((k, j) => { if (j !== i) k.c = true; }); res(v);
  }, e => { if (done) return; done = true; kids.forEach(k => { k.c = true; }); rej(e); }));
});
const $tasks = [];
const $spawn = (t, f) => { $tasks.push(f({ c: false, p: null }).catch(e => { if (e !== $CANCEL) $out('task error: ' + (e === $FAIL ? 'unhandled failure' + ($why ? ': ' + $why : '') : e)); })); };
`;

  const RESERVED = new Set('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await async arguments eval undefined NaN Infinity Math String Number Object Array Map Error Promise BigInt Uint8Array WebAssembly'.split(' '));

  function genJS(prog, opts = {}) {
    // opts.budget: count steps (loop turns, calls) so compile-time code can't run forever
    const tick = opts.budget ? () => emit('$tick();') : () => {};
    let lines = [], ind = 1, tmp = 0; const shaken = [];
    const used = new Map(); // per-function name counts
    const emit = (s) => lines.push('  '.repeat(ind) + s);
    const fresh = (p = 't') => `$${p}${tmp++}`;
    const declare = (rec) => {
      let base = RESERVED.has(rec.name) || rec.name.startsWith('$') ? rec.name + '_' : rec.name;
      const n = used.get(base) || 0; used.set(base, n + 1);
      rec.js = n ? `${base}$${n}` : base;
      return rec.js;
    };
    const effectsOf = (t) => (t && t.effects) || [];
    const suspends = (t) => effectsOf(t).includes('suspends');

    // Run a generator into a separate buffer (for nested functions / loop conditions)
    function capture(f) {
      const saved = lines, savedInd = ind; lines = []; ind = 0;
      const r = f(); const out = lines; lines = saved; ind = savedInd;
      return [out, r];
    }
    const pushLines = (ls) => ls.forEach(l => lines.push('  '.repeat(ind) + l));

    // Several expressions that must run left to right. One that needs statements of its own (an `if`, `or`,
    // `match`...) puts them before the line being built, so whatever stands to its left is worked out
    // into a constant first; otherwise it would run after them.
    const settled = (js) => /^(-?[\d.]+n?|true|false|null|"(?:[^"\\]|\\.)*")$/.test(js);
    function inOrder(makers) {
      const out = [];
      for (const make of makers) {
        const [pre, js] = capture(make);
        if (pre.length) {
          out.forEach((x, i) => { if (!settled(x)) { const c = fresh('k'); emit(`const ${c} = ${x};`); out[i] = c; } });
          pushLines(pre);
        }
        out.push(js);
      }
      return out;
    }
    const each = (nodes, f) => inOrder(nodes.map((n, i) => () => f(n, i)));
    // the same, for values that are looked at when all of them are known: a struct that a later one changes is copied first
    const values = (nodes, f) => { const later = V.changedLater(nodes, prog.structs); return each(nodes, (n, i) => (later[i] ? `$cp(${f(n, i)})` : f(n, i))); };

    // Variables that a function changes though they aren't its own: a note is made each time (see $lv), through a cell that
    // stands beside the variable. `declares`: whose each variable is.
    const cells = new Set(), declares = new Map(), SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']);
    const eachNode = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => eachNode(x, f)); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!SKIP.has(k)) eachNode(n[k], f); };
    const isFn = (n) => n.kind === 'Fn' || n.kind === 'Lambda';
    const owns = (top, me) => eachNode(top, (n) => { if (n.kind === 'Let') declares.set(n.rec, me); else if (n.kind === 'Import') owns(n.module.body, null); else if (isFn(n)) { owns(n.body, n); return false; } });
    const lends = (top, me) => eachNode(top, (n) => { if (n.kind === 'Assign' && n.target.kind === 'Ident' && declares.has(n.target.rec) && declares.get(n.target.rec) !== me) cells.add(n.target.rec); else if (n.kind === 'Import') lends(n.module.body, null); else if (isFn(n)) { lends(n.body, n); return false; } });
    owns(prog.body, null); lends(prog.body, null);
    // the variables from before `nodes` that they change, and that need no notes
    const changes = (nodes) => {
      const out = new Set(), own = new Set();
      eachNode(nodes, (n) => { if (isFn(n)) return false; if (n.kind === 'Let') own.add(n.rec); if (n.kind === 'Assign' && n.target.kind === 'Ident' && n.target.rec && declares.has(n.target.rec) && !cells.has(n.target.rec)) out.add(n.target.rec); });
      return [...out].filter((r) => !own.has(r));
    };

    // The transaction pattern used by if/try/or:  run `body`; on failure roll back, run `onFail`.
    // Code that can't write anything has nothing to roll back: a failure in it just jumps to
    // the handler, with no transaction (the same rule as the native backend's light regions).
    const PURE_KINDS = new Set(['Ident', 'Num', 'Bool', 'Str', 'Null', 'Bin', 'Unary', 'Index', 'Field', 'Or', 'Range', 'Fail']);
    function readOnly(n) {
      if (!n || typeof n !== 'object') return true;
      if (Array.isArray(n)) return n.every(readOnly);
      if (n.kind === 'Call') {
        const c = n.callee; if (!c || c.kind !== 'Ident') return false;
        let pure = false;
        if (c.builtin) { const b = V.BUILTINS[c.name]; pure = !!(b && b[2] && b[2].includes('pure')); }
        else if (c.rec && c.rec.kind === 'fn' && c.rec.type && c.rec.type.k === 'fn') {
          const sg = c.rec.type; pure = (sg.effects || []).includes('pure') && !(sg.inout || []).some(Boolean);
        }
        return pure && n.args.every(readOnly);
      }
      if (!PURE_KINDS.has(n.kind)) return false;
      for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee'].includes(k) && n[k] && typeof n[k] === 'object' && !readOnly(n[k])) return false;
      return true;
    }
    function transaction(body, onFail, nodes) {
      if (nodes !== undefined && readOnly(nodes)) {
        const f = fresh('f');
        emit(`let ${f} = false;`);
        emit('try {'); ind++; body(); ind--;
        emit(`} catch ($e) { if ($e !== $FAIL) throw $e; ${f} = true; }`);
        if (onFail) { emit(`if (${f}) {`); ind++; onFail(); ind--; emit('}'); }
        return f;
      }
      const f = fresh('f'), m = fresh('m'), was = changes(nodes).map((rec) => [rec.js, fresh('w')]);
      emit(`let ${f} = false; const ${[`${m} = $enter()`, ...was.map(([x, w]) => `${w} = ${x}`)].join(', ')};`);
      emit('try {'); ind++; body(); ind--;
      emit(`} catch ($e) { ${f} = true; $undo(${m}); ${was.map(([x, w]) => `${x} = ${w}; `).join('')}if ($e !== $FAIL) throw $e; } finally { if (!${f}) $ok(); }`);
      if (onFail) { emit(`if (${f}) {`); ind++; onFail(); ind--; emit('}'); }
      return f;
    }

    function fnText(name, params, body, retType, isAsync, eff) {
      const savedUsed = new Map(used);
      const ps = params.map(p => declare(p.rec));
      if (isAsync) ps.unshift('$t');
      const [out] = capture(() => {
        ind = 1;
        tick();
        // A parameter aliases the caller's struct; copy it if this body could change that struct.
        params.forEach((p, i) => { if (!p.inout && V.mayChange(body, p.type, prog.structs || new Map())) emit(`${ps[i + (isAsync ? 1 : 0)]} = $cp(${ps[i + (isAsync ? 1 : 0)]});`); });
        genBody(body, retType);
      });
      used.clear(); savedUsed.forEach((v, k) => used.set(k, v));
      const head = `${isAsync ? 'async ' : ''}function ${name || ''}(${ps.join(', ')}) {`;
      return [head, ...out, '}'];
    }

    function genBody(body, retType) {
      const stmts = body.stmts;
      if (!stmts.length) return;
      predeclare(stmts);
      stmts.slice(0, -1).forEach(stmt);
      const last = stmts[stmts.length - 1];
      if (last.kind === 'ExprStmt' && (!retType || retType.k !== 'void') && last.expr.ty && last.expr.ty.k !== 'void') {
        emit(`return ${cpRet(last.expr)};`);
      } else stmt(last);
    }

    // Can compiled code put a new struct of this type where one was? (see `swaps` in wasm.js)
    const replaced = (t) => !!(t && t.k === 'struct' && prog.wasm && prog.wasm.bytes && prog.wasm.swaps.has(t.name));

    function stmt(s) {
      switch (s.kind) {
        case 'Fn': {
          let name = s.rec.js || declare(s.rec);
          if (s.wasmName && prog.wasm && prog.wasm.bytes) {
            // Mixed mode: call the WebAssembly version; untyped callers passing other values get the JS one.
            pushLines(V.wasmWrapper(s, name).split('\n'));
            name += '$js';
          }
          if (s.params.some(p => p.inout && replaced(p.type))) {
            const isAsync = suspends(s.sig), ps = [...(isAsync ? ['$t'] : []), ...s.params.map((p, i) => `a${i}`)].join(', ');
            emit(`${isAsync ? 'async ' : ''}function ${name}(${ps}) { $wa.held++; try { return ${isAsync ? 'await ' : ''}${name}$held(${ps}); } finally { $wa.held--; } }`);
            name += '$held';
          }
          const live = (cs) => (cs || []).filter(c => !c.proven);
          if (!live(s.requires).length && !live(s.ensures).length) { pushLines(fnText(name, s.params, s.body, s.sig.ret, suspends(s.sig))); return; }
          // contracts: a checking wrapper around the real body
          const impl = `${name}$impl`, isAsync = suspends(s.sig);
          pushLines(fnText(impl, s.params, s.body, s.sig.ret, isAsync));
          const savedUsed = new Map(used);
          const ps = s.params.map(p => declare(p.rec));
          const vals = `{ ${s.params.map(p => `${JSON.stringify(p.name)}: ${p.rec.js}`).join(', ')} }`;
          const [out] = capture(() => {
            ind = 1;
            for (const c of live(s.requires)) emit(`if (!${cond(c)}) $contract('requires', ${JSON.stringify(s.name)}, ${JSON.stringify(c.text)}, ${c.line}, ${vals});`);
            // old(...) in ensures: copy the variables it reads (whole, whatever they hold) before the body runs
            oldSnaps = new Map();
            for (const rec of oldVars(live(s.ensures).map(c => c.expr))) { const n = fresh('old_' + rec.name); emit(`const ${n} = $snap(${rec.js});`); oldSnaps.set(rec, n); }
            const res = s.resultRec ? declare(s.resultRec) : fresh('r');
            emit(`const ${res} = ${isAsync ? 'await ' : ''}${impl}(${(isAsync ? ['$t', ...ps] : ps).join(', ')});`);
            for (const c of live(s.ensures)) emit(`if (!${cond(c)}) $contract('ensures', ${JSON.stringify(s.name)}, ${JSON.stringify(c.text)}, ${c.line}, Object.assign(${vals}, { result: ${res} }));`);
            oldSnaps = new Map();
            emit(`return ${res};`);
          });
          used.clear(); savedUsed.forEach((v, k) => used.set(k, v));
          pushLines([`${isAsync ? 'async ' : ''}function ${name}(${(isAsync ? ['$t', ...ps] : ps).join(', ')}) {`, ...out, '}']);
          return;
        }
        case 'Struct': case 'Extern': case 'Enum': return;
        case 'Import': {
          const m = s.module;
          if (m.emitted) return; m.emitted = true;
          emit(`// ---- module ${s.name} (std) ----`);
          for (const r of m.checked.vars.values()) if (r.fn && !r.js) r.js = `${s.name}$${r.name}`;
          for (const x of m.body) {
            if (x.kind === 'Fn' && !x.rec.reachable) { shaken.push(`${s.name}.${x.name}`); continue; }
            stmt(x);
          }
          emit(`// ---- end ${s.name} ----`);
          return;
        }
        case 'Let': { const v = cpVal(s.value), x = declare(s.rec); emit(`let ${x} = ${v};`); if (cells.has(s.rec)) { s.rec.cell = fresh('c'); emit(`const ${s.rec.cell} = { $tx: $TX, set: (o) => { ${x} = o; } };`); } return; }
        case 'Assign': return assign(s);
        case 'Return': emit(s.value ? `return ${cpRet(s.value)};` : 'return;'); return;
        case 'Fail': emit('throw $FAIL;'); return;
        case 'Assert': if (!s.clause.proven) emit(`if (!${cond(s.clause)}) $contract('${s.of ? 'requires' : 'assert'}', '${s.of || ''}', ${JSON.stringify(s.clause.text)}, ${s.clause.line});`); return;
        case 'Break': emit('break;'); return;
        case 'Continue': emit('continue;'); return;
        case 'While': {
          const invs = (s.invariants || []).filter(c => !c.proven);
          const stuck = V.stuckVars(s, prog.structs), st = stuck && fresh('st'), olds = stuck ? stuck.map(() => fresh('p')) : [];
          if (stuck) emit(`let ${[st + ' = false', ...olds].join(', ')};`);
          // an unproven `decreases` is checked as the loop runs: the measure must stay >= 0 and
          // go down every round, so a loop that would never end stops with a broken contract
          const dec = (s.decreases || []).find(c => !c.proven);
          const [pre, c] = capture(() => expr(s.cond));
          if (invs.length || dec) {
            const dv = dec ? fresh('d') : null;
            if (dv) emit(`let ${dv} = null;`);
            emit('while (true) {'); ind++;
            for (const iv of invs) emit(`if (!${cond(iv)}) $contract('invariant', '', ${JSON.stringify(iv.text)}, ${iv.line});`);
            pushLines(pre); emit(`if (!(${c})) break;`);
            if (dv) {
              const m = fresh('m'), saved = specMode; specMode = true;
              let me; try { me = expr(dec.expr); } finally { specMode = saved; }
              emit(`const ${m} = $cok(() => (${me}));`);
              emit(`if (typeof ${m} === 'boolean' || ${m} < 0 || (${dv} !== null && ${m} >= ${dv})) $contract('decreases', '', ${JSON.stringify(dec.text)}, ${dec.line}, { measure: ${m}, before: ${dv} });`);
              emit(`${dv} = ${m};`);
            }
          }
          else if (!pre.length) { emit(`while (${c}) {`); ind++; }
          else { emit('while (true) {'); ind++; pushLines(pre); emit(`if (!(${c})) break;`); }
          tick();
          if (stuck) {
            emit(`if (${[st, ...stuck.map((r, k) => r.type.k === 'float' ? `Object.is(${r.js}, ${olds[k]})` : `${r.js} === ${olds[k]}`)].join(' && ')}) $stuck(${JSON.stringify(V.stuckText(s))});`);
            emit(`${st} = true;${stuck.map((r, k) => ` ${olds[k]} = ${r.js};`).join('')}`);
          }
          blockStmts(s.body); ind--; emit('}'); return;
        }
        case 'For': {
          const held = s.byRef && replaced(s.rec.type);
          if (s.iter.kind === 'Range') {
            const [lo, hi] = each([s.iter.lo, s.iter.hi], (e) => expr(e)), h = fresh('h');
            const v = declare(s.rec), at = s.iter.lo, near = (s.rec.counter = small(at)) || (at.kind === 'Unary' && at.op === '-' && small(at.e)), n = near ? null : fresh('n');     // beyond 2^53, where ints are BigInts, `++` would stand still
            emit(near ? `for (let ${v} = ${lo}, ${h} = ${hi}; ${v} < ${h}; ${v}++) {` : `for (let ${v} = ${lo}, ${h} = ${hi}, ${n} = typeof ${v} === 'number' && typeof ${h} === 'number'; ${v} < ${h}; ${n} ? ${v}++ : ${v} = $iadd(${v}, 1)) {`);
          } else {
            if (held) { emit('$wa.held++; try {'); ind++; }
            const it = s.iter.ty && s.iter.ty.k;
            const src = it === 'arr' || it === 'str' || it === 'bytes' ? expr(s.iter) : `$iter(${expr(s.iter)})`;
            const copy = !s.byRef && V.mayChange(s.body, s.rec.type, prog.structs || new Map());
            emit(`for (${copy ? 'let' : 'const'} ${declare(s.rec)} of ${src}) {`);
            if (copy) emit(`  ${s.rec.js} = $cp(${s.rec.js});`);
          }
          ind++; tick();
          for (const iv of (s.invariants || []).filter(c => !c.proven)) emit(`if (!${cond(iv)}) $contract('invariant', '', ${JSON.stringify(iv.text)}, ${iv.line});`);
          blockStmts(s.body); ind--; emit('}'); if (held) { ind--; emit('} finally { $wa.held--; }'); } return;
        }
        case 'ExprStmt': {
          const e = s.expr;
          if (['If', 'Try', 'Block', 'Unsafe', 'Arena', 'Match'].includes(e.kind)) { valueOf(e, null); return; }
          emit(`${expr(e)};`); return;
        }
      }
      throw new Error('jsgen: unknown statement ' + s.kind);
    }

    function predeclare(stmts) { for (const s of stmts) if (s.kind === 'Fn' && s.rec && !s.rec.js) declare(s.rec); }
    function blockStmts(b) { predeclare(b.stmts); b.stmts.forEach(stmt); }

    const cpVal = (e) => V.needsCopy(e) ? `$cp(${expr(e)})` : expr(e);
    // an int used as a float. Beyond 2^53 it's a BigInt, and a zero may be -0 (from -1 / 3), which an int
    // doesn't have: + 0 clears that. Plain counters and lengths are never either.
    const small = (e) => (e.kind === 'Num' && Number.isSafeInteger(Number(e.value))) || (e.kind === 'Ident' && !!e.rec && !!e.rec.counter) || (e.kind === 'Call' && !!e.callee.builtin && e.callee.name === 'len');
    const num = (x, e) => (small(e) ? x : `(Number(${x}) + 0)`);
    const cpRet = (e) => V.needsCopyOnReturn(e) ? `$cp(${expr(e)})` : expr(e);
    // A place that holds a struct. What leads to it (the last list on the way, and the index) is worked out once, here;
    // gives JavaScript that looks up which struct is there now.
    function structAt(e) {
      if (e.kind === 'Field' && !e.modRec) { const o = structAt(e.obj); return () => `${o()}.${e.name}`; }
      if (e.kind === 'Index') {
        const a = fresh('a'), i = fresh('i'), [ao, ai] = each([e.obj, e.idx], expr); emit(`const ${a} = ${ao}, ${i} = ${ai};`);
        return () => `${held(e, dense(e) ? '$ia' : mapped(e) ? '$im' : '$idx')}(${a}, ${i})`;
      }
      const v = expr(e); if (e.kind === 'Ident' || e.kind === 'Field') return () => v;
      const o = fresh('o'); emit(`const ${o} = ${v};`); return () => o;
    }
    function assign(s) {
      const t = s.target;
      const intOp = { '+': '$iadd', '-': '$isub', '*': '$imul' }[s.op[0]];
      const rhs = (cur) => {
        if (s.op === '=') return cpVal(s.value);
        const [c, v] = inOrder([() => cur, () => expr(s.value)]);     // what it was, read before the value's code runs
        return intOp && isInt(s.value) && (isInt(s.target) || (s.target.rec && s.target.rec.type && s.target.rec.type.k === 'int')) ? `${intOp}(${c}, ${v}, ${s.line})` : `(${c} ${s.op[0]} ${isInt(s.value) && s.value.kind !== 'Num' && (s.target.ty || (s.target.rec && s.target.rec.type) || {}).k === 'float' ? num(v, s.value) : v})`;
      };
      if (t.kind === 'Ident' && s.op === '=' && (t.rec.inout || t.rec.byRef)) { emit(`$setall(${t.rec.js}, ${cpVal(s.value)});`); return; }
      if (t.kind === 'Ident') {
        const n = t.rec.js;
        if (cells.has(t.rec)) emit(`if ($D && ${t.rec.cell}.$tx !== $TX) $lv(${t.rec.cell}, ${n});`);
        emit(`${n} = ${rhs(n)};`);
      } else if (t.kind === 'Index') {
        const a = fresh('a'), i = fresh('i');
        const [ao, ai] = each([t.obj, t.idx], expr);
        emit(`const ${a} = ${ao}, ${i} = ${ai};`);
        if (dense(t)) {
          // same order as $set: a plain `=` evaluates its value first, `+=` reads the element first
          const v = fresh('v');
          if (s.op === '=') emit(`const ${v} = ${rhs(null)};`);
          emit(V.mustHold ? `${held(t, '$ia')}(${a}, ${i});` : `if (!(${i} >= 0 && ${i} < ${a}.length)) throw $FAIL;`);
          if (s.op !== '=') {
            emit(`const ${v} = ${rhs(`${a}[${i}]`)};`);
            if (!readOnly(s.value)) emit(V.mustHold ? `${held(t, '$ia')}(${a}, ${i});` : `if (!(${i} < ${a}.length)) throw $FAIL;`);   // the value's code may have popped it
          }
          emit(`if ($D && ${a}.$tx !== $TX) $lg(${a}, ${i});`);
          // bytes: a number past 2^53 is a BigInt, which they don't take
          const small = (e) => (e.kind === 'Num' && Math.abs(e.value) <= Number.MAX_SAFE_INTEGER) || (e.kind === 'Bin' && ['&', '|', '^', '<<', '>>', '>>>'].includes(e.op)) || (e.kind === 'Index' && !!e.obj.ty && e.obj.ty.k === 'bytes');
          emit(`${a}[${i}] = ${t.obj.ty.k === 'bytes' && !(s.op === '=' && small(s.value)) ? `$low8(${v})` : v};`);
        } else if (mapped(t)) emit(`$sm(${a}, ${i}, ${rhs(`$im(${a}, ${i})`)});`);
        else emit(`$set(${a}, ${i}, ${rhs(`$idx(${a}, ${i})`)});`);
      } else {
        // the struct is looked up when the value is known: its code may have put another one in that place
        const at = structAt(t.obj), name = JSON.stringify(t.name);
        if (s.op === '=') {
          if (readOnly(s.value) && (sure(t.obj) || (sure(s.value) && !stops(s.value)))) { emit(`$setf(${at()}, ${name}, ${rhs(null)});`); return; }
          const v = fresh('v'); emit(`const ${v} = ${rhs(null)};`); emit(`$setf(${at()}, ${name}, ${v});`); return;
        }
        const o = fresh('o'), v = fresh('v');
        emit(`const ${o} = ${at()};`); emit(`const ${v} = ${rhs(`${o}.${t.name}`)};`);
        emit(`$setf(${readOnly(s.value) ? o : at()}, ${name}, ${v});`);
      }
    }

    // Generate a block-shaped expression; if `target` is a temp name, assign its value there.
    function valueOf(e, target) {
      const put = (v) => { if (target) emit(`${target} = ${v};`); else if (v && !/^[\w$.]+$/.test(v)) emit(`${v};`); };
      switch (e.kind) {
        case 'Block': case 'Unsafe': case 'Arena': {   // arena: the GC already manages memory here
          const b = e.kind === 'Unsafe' || e.kind === 'Arena' ? e.body : e;
          emit('{'); ind++;
          const stmts = b.stmts;
          predeclare(stmts);
          stmts.forEach((s, i) => {
            if (i === stmts.length - 1 && target && s.kind === 'ExprStmt') put(exprOrValue(s.expr));
            else stmt(s);
          });
          ind--; emit('}'); return;
        }
        case 'If': {
          const branch = (blk) => { if (!blk) return; valueOf(blk, target); };
          if (!e.condFails && !e.bind) {
            const c = expr(e.cond);
            emit(`if (${c})`); branch(e.then);
            if (e.else) { emit('else'); branch(e.else); }
            return;
          }
          const v = fresh('v');
          emit(`let ${v};`);
          let f; const q = e.cond;
          if (direct(q)) { f = fresh('f'); emit(`let ${f} = false;`); lookup(q, v, () => emit(`${f} = true;`));
          } else f = transaction(() => emit(`${v} = ${expr(e.cond)};`), undefined, e.cond);
          const ok = e.bind ? `!${f}` : `!${f} && ${v}`;
          emit(`if (${ok}) {`); ind++;
          if (e.bind) emit(`const ${declare(e.rec)} = ${V.needsCopy(e.cond) ? `$cp(${v})` : v};`);
          valueOf(e.then, target); ind--; emit('}');
          if (e.else) { emit('else'); valueOf(e.else, target); }
          return;
        }
        case 'Try': {
          if (V.mustHold) emit(V.mustHold(e, ''));
          transaction(() => valueOf(e.body, target), () => valueOf(e.else, target), e.body);
          return;
        }
        case 'Match': {
          const m = fresh('m');
          emit(`const ${m} = ${expr(e.subj)};`);
          const typed = e.subj.ty && e.subj.ty.k === 'enum';
          e.arms.forEach((arm, i) => {
            const p = arm.pat;
            const last = i === e.arms.length - 1 && typed && !e.mayMiss;
            const test = p.wild ? null : typed ? `${m}.$v === ${JSON.stringify(p.name)}` : `$isv(${m}, ${JSON.stringify(p.en)}, ${JSON.stringify(p.name)})`;
            emit(i === 0 ? (test && !last ? `if (${test}) {` : '{') : (test && !last ? `else if (${test}) {` : 'else {'));
            ind++;
            if (!p.wild && p.recs) {
              const en = prog.enums.get(p.en), v = en.variants[p.idx];
              p.recs.forEach((r, k) => { if (r) emit(`const ${declare(r)} = ${m}.${v.fields[k].name};`); });
            }
            valueOf(arm.body, target);
            ind--; emit('}');
          });
          if (e.mayMiss) emit('else throw $FAIL;');
          return;
        }
      }
      put(expr(e));
    }
    const exprOrValue = (e) => {
      if (['If', 'Try', 'Block', 'Unsafe', 'Arena', 'Match'].includes(e.kind)) { const r = fresh('r'); emit(`let ${r};`); valueOf(e, r); return r; }
      return expr(e);
    };

    // Checked boundaries: a test per parameter type, as an expression on `v` (composite types get a function).
    const checkers = new Map();
    function typeTest(t, v) {
      switch (t.k) {
        case 'int': return `Number.isInteger(${v})`;
        case 'float': return `typeof ${v} === 'number'`;
        case 'bool': return `typeof ${v} === 'boolean'`;
        case 'str': return `typeof ${v} === 'string'`;
        case 'bytes': return `${v} instanceof Uint8Array`;
        case 'fn': return `typeof ${v} === 'function'`;
        case 'void': case 'any': case 'ptr': case 'file': case 'type': return 'true';
      }
      const key = V.showType(t), fn = '$is_' + key.replace(/\W/g, (c) => '_' + c.charCodeAt(0).toString(16));
      if (!checkers.has(key)) {
        checkers.set(key, '');
        let body;
        if (t.k === 'arr') body = `Array.isArray(v) && v.every(x => ${typeTest(t.of, 'x')})`;
        else if (t.k === 'map') body = `v instanceof Map${t.of && t.of.k !== 'any' ? ` && [...v.values()].every(x => ${typeTest(t.of, 'x')})` : ''}`;
        else if (t.k === 'struct') {
          const st = prog.structs && prog.structs.get(t.name);
          body = `v !== null && typeof v === 'object' && v.$s === ${JSON.stringify(t.name)} && v.$v === undefined${st ? st.fields.map(f => ` && ${typeTest(f.type, `v.${f.name}`)}`).join('') : ''}`;
        } else if (t.k === 'enum') {
          const en = prog.enums && prog.enums.get(t.name);
          body = `v !== null && typeof v === 'object' && v.$s === ${JSON.stringify(t.name)} && (${en.variants.map(c => `(v.$v === ${JSON.stringify(c.name)}${c.fields.map(f => ` && ${typeTest(f.type, `v.${f.name}`)}`).join('')})`).join(' || ')})`;
        } else body = 'true';
        checkers.set(key, `function ${fn}(v) { return ${body}; }`);
      }
      return `${fn}(${v})`;
    }
    function callArgs(e) {
      const typed = (js, i) => {
        const c = (e.checks || []).find(x => x.i === i);
        return c ? `$ck(${js}, ${checker(c.t)}, ${JSON.stringify(e.checkFn)}, ${i + 1}, ${JSON.stringify(c.name || 'arg')}, ${JSON.stringify(article(V.showType(c.t)))}, ${JSON.stringify(e.file ? `${e.line} of ${e.file}` : String(e.line))})` : js;
      };
      // `&place`: what leads to it is worked out in its turn, but which struct is there is looked up when all the others are
      // known, just as for an assignment: the function finds what they made of it
      const last = e.args.map((a, i) => a.kind === 'Ref' && e.args.slice(i + 1).some((b) => !sure(b) || stops(b)));
      if (V.mustHold && last.some(Boolean)) e.args.forEach((a, i) => { last[i] = a.kind === 'Ref'; });      // (a tester looks at what's known about each: from left to right)
      if (!last.some(Boolean)) return values(e.args, (a, i) => typed(expr(a), i));
      const at = [], later = V.changedLater(e.args, prog.structs);
      const out = inOrder(e.args.map((a, i) => () => { if (last[i]) { at[i] = structAt(a.e); return 'null'; } const x = typed(expr(a), i); return later[i] ? `$cp(${x})` : x; }));
      const known = out.map((x) => { if (settled(x)) return x; const k = fresh('k'); emit(`const ${k} = ${x};`); return k; });
      return known.map((x, i) => (at[i] ? typed(at[i](), i) : x));
    }
    const checker = (t) => { const key = 'fn:' + V.showType(t); if (!checkers.has(key)) { const n = `$ck${checkers.size}`; checkers.set(key, ''); checkers.set(key, `function ${n}(v) { return ${typeTest(t, 'v')}; }`); } return checkers.get(key).match(/function (\$\w+)/)[1]; };
    const article = (n) => n.startsWith('[') ? 'an array ' + n : /^(map|fn)/.test(n) ? n : (/^[aeiouAEIOU]/.test(n) ? 'an ' : 'a ') + n;

    // a contract clause as a JS condition; clauses that index arrays run guarded, so a read
    // outside the array makes the clause false instead of failing the program
    let oldSnaps = new Map();
    const NOT_CODE = new Set(['rec', 'ty', 'scope', 'sig', 'fn', 'module', 'modRec', 'refs', 'resultRec']);
    // the parameters and globals read inside old(...)
    const oldVars = (n, inOld = false, out = new Set()) => {
      if (!n || typeof n !== 'object') return out;
      if (inOld && n.kind === 'Ident' && n.rec && (n.rec.param || n.rec.global)) out.add(n.rec);
      for (const k in n) if (!NOT_CODE.has(k)) oldVars(n[k], inOld || n.kind === 'Old', out);
      return out;
    };
    const indexes = (e) => JSON.stringify(e, (k, v) => (['rec', 'ty', 'scope', 'sig', 'fn', 'module', 'modRec', 'refs', 'resultRec'].includes(k) ? undefined : v)).includes('"kind":"Index"');
    let specMode = false;
    const cond = (c) => {
      const saved = specMode; specMode = true;
      try { return indexes(c.expr) ? `$cok(() => (${expr(c.expr)}))` : `(${expr(c.expr)})`; } finally { specMode = saved; }
    };
    const isInt = (n) => !!(n && n.ty && n.ty.k === 'int');
    const dense = (e) => !!(e.obj && e.obj.ty && (e.obj.ty.k === 'arr' || e.obj.ty.k === 'bytes') && isInt(e.idx));
    const mapped = (e) => !!(e.obj && e.obj.ty && e.obj.ty.k === 'map' && e.idx.ty && e.idx.ty.k === 'str');
    // `xs[i] or d`, `if m[k]`: one test on a typed array or map instead of an exception. Reading the array
    // and the index may fail too (`xs[ys[i]]`, `xs[i % n]`), and that's the same failure.
    const direct = (e) => !V.mustHold && e.kind === 'Index' && (dense(e) || mapped(e)) && readOnly(e.obj) && readOnly(e.idx);
    // For tests/places_fuzz.js, which looks whether what places.js says about e holds: gives what to call instead of f
    const held = (e, f) => (V.mustHold ? V.mustHold(e, f) : f);
    const sure = (e) => {   // can't fail
      switch (e.kind) {
        case 'Ident': case 'Num': case 'Str': case 'Bool': return true;
        case 'Field': return sure(e.obj);
        case 'Unary': return sure(e.e);
        case 'Bin': return sure(e.l) && sure(e.r) && !(e.idiv && !(e.r.kind === 'Num' && e.r.value !== 0));
        case 'Call': return !!e.callee.builtin && ['len', 'str', 'has'].includes(e.callee.name) && e.args.every(sure);
      }
      return false;
    };
    // Could working this out stop the program? (An int that gets too large; asked of what can't fail.)
    const stops = (e) => (e.kind === 'Bin' ? ('+-*'.includes(e.op) && !(e.ty && (e.ty.k === 'float' || e.ty.k === 'str'))) || stops(e.l) || stops(e.r)
      : e.kind === 'Unary' ? e.op === '-' || stops(e.e) : e.kind === 'Field' ? stops(e.obj) : e.kind === 'Call' && e.args.some(stops));
    function lookup(e, r, miss) {   // r = the element, or run what miss() emits
      const o = fresh('o'), i = fresh('i'), safe = sure(e.obj) && sure(e.idx), f = safe ? null : fresh('f');
      const none = safe ? miss : () => emit(`${f} = true;`);
      if (!safe) { emit(`let ${f} = false;`); emit('try {'); ind++; }
      const [lo, li] = each([e.obj, e.idx], expr);
      emit(`const ${o} = ${lo}, ${i} = ${li};`);
      if (dense(e)) emit(`if (${i} >= 0 && ${i} < ${o}.length) ${r} = ${o}[${i}]; else {`);
      else { emit(`${r} = ${o}.get(${i});`); emit(`if (${r} === undefined && !${o}.has(${i})) {`); }
      ind++; none(); ind--; emit('}');
      if (safe) return;
      ind--; emit(`} catch ($e) { if ($e !== $FAIL) throw $e; ${f} = true; }`);
      emit(`if (${f}) {`); ind++; miss(); ind--; emit('}');
    }
    // V.watch is for tests/whole_fuzz.js, which looks at every whole number that's worked out
    function expr(e) { const x = plain(e); return V.watch && isInt(e) ? V.watch(e, x) : x; }
    function plain(e) {
      switch (e.kind) {
        case 'Num':
          if (!e.isFloat && e.raw && !Number.isSafeInteger(Number(e.raw.replace(/_/g, '')))) return `${BigInt(e.raw.replace(/_/g, ''))}n`;
          return e.isFloat && Number.isInteger(e.value) ? e.value.toFixed(1) : String(e.value);
        case 'Str': return JSON.stringify(e.value);
        case 'Bool': return String(e.value);
        case 'Null': return 'null';
        case 'Ident': return e.constInt ? (e.constInt[0] === '-' ? '(-9223372036854775808n)' : '9223372036854775807n') : e.constPI ? 'Math.PI' : e.builtin ? (['int', 'floor', 'round'].includes(e.name) ? `((x) => $${e.name === 'int' ? 'b.int' : e.name}(x, ${e.line}))` : `$b.${e.name}`)
          : e.rec.kind === 'extern' ? (e.rec.fn.lib ? `$native(${JSON.stringify(e.name)}, ${JSON.stringify(e.rec.fn.lib)})` : `$host.${e.name}`) : e.rec.js;
        case 'Array': return `$new([${each(e.items, cpVal).join(', ')}])`;
        case 'StructLit': {
          // Fields keep the declared order (as printing and native code do) but are evaluated in the order written.
          const inOrder = !e.order || e.fields.every((f, i) => f.name === e.order[i]);
          if (inOrder) return `$new({ $s: ${JSON.stringify(e.name)}, ${each(e.fields, f => cpVal(f.value)).map((v, i) => `${e.fields[i].name}: ${v}`).join(', ')} })`;
          return `((${e.fields.map((f, i) => '$' + i).join(', ')}) => $new({ $s: ${JSON.stringify(e.name)}, ${e.order.map(n => [n, e.fields.findIndex(f => f.name === n)]).filter(([, i]) => i >= 0).map(([n, i]) => `${n}: $${i}`).join(', ')} }))(${each(e.fields, f => cpVal(f.value)).join(', ')})`;
        }
        case 'Ref': return expr(e.e);   // inout: the callee works on the caller's struct itself
        case 'Unary': return e.op === '-' && isInt(e.e) && isInt(e) ? `${specMode ? '$sneg' : '$ineg'}(${expr(e.e)}${specMode ? '' : `, ${e.line}`})` : `(${e.op}${expr(e.e)})`;
        case 'Bin': {
          if ((e.op === '&&' || e.op === '||') && !specMode) {   // the right side runs only if the left doesn't settle it
            const l = expr(e.l), [pre, r] = capture(() => expr(e.r));
            if (!pre.length) return `(${l} ${e.op} ${r})`;
            const v = fresh('r'); emit(`let ${v} = ${l};`); emit(`if (${e.op === '&&' ? v : '!' + v}) {`); ind++; pushLines(pre); emit(`${v} = ${r};`); ind--; emit('}');
            return v;
          }
          const [a, b] = values([e.l, e.r], expr);
          const P = specMode ? '$s' : '$i', at = specMode ? '' : `, ${e.line}`;
          if (e.idiv) return e.op === '/' ? `${held(e, P + 'div')}(${a}, ${b}${at})` : `${held(e, '$imod')}(${a}, ${b})`;
          if (isInt(e.l) && isInt(e.r)) {
            if (e.op === '+') return `${P}add(${a}, ${b}${at})`;
            if (e.op === '-') return `${P}sub(${a}, ${b}${at})`;
            if (e.op === '*') return `${P}mul(${a}, ${b}${at})`;
            if (['&', '|', '^', '<<', '>>', '>>>'].includes(e.op)) return `($bits(${a}) ${e.op} $bits(${b}))`;
          }
          // an int beyond 2^53 is a BigInt, which doesn't mix with floats
          const ff = (k) => (k.ty && k.ty.k) === 'float', f = (x, k, other) => (isInt(k) && k.kind !== 'Num' && ff(other) ? num(x, k) : x);
          if (ff(e.l) !== ff(e.r) && (isInt(e.l) || isInt(e.r))) {
            const fa = f(a, e.l, e.r), fb = f(b, e.r, e.l);
            return e.op === '==' ? `(${fa} === ${fb})` : e.op === '!=' ? `(${fa} !== ${fb})` : `(${fa} ${e.op} ${fb})`;
          }
          if (e.dyndiv) return `$ddiv(${a}, ${b})`;
          if (e.op === '==' || e.op === '!=') {
            const prim = ['int', 'float', 'bool', 'str'].includes(e.l.ty && e.l.ty.k);
            const floats = !prim && V.holdsFloat(e.l.ty, prog.structs || new Map(), prog.enums || new Map(), true) && V.holdsFloat(e.r.ty, prog.structs || new Map(), prog.enums || new Map(), true);
            const eq = prim ? `(${a} === ${b})` : `$eq(${a}, ${b}${floats ? ', 1' : ''})`;
            return e.op === '==' ? eq : `!${eq}`;
          }
          return `(${a} ${e.op} ${b})`;
        }
        case 'Index': return `${held(e, dense(e) ? '$ia' : mapped(e) ? '$im' : '$idx')}(${each([e.obj, e.idx], expr).join(', ')})`;
        case 'Quant': {
          const v = declare(e.rec), lo = fresh('lo'), hi = fresh('hi');
          const body = expr(e.body), each = `for (let ${v} = ${lo}; ${v} < ${hi}; ${small(e.lo) ? `${v}++` : `${v} = $sadd(${v}, 1)`})`;
          return e.q === 'forall'
            ? `((${lo}, ${hi}) => { ${each} if (!(${body})) return false; return true; })(${expr(e.lo)}, ${expr(e.hi)})`
            : `((${lo}, ${hi}) => { ${each} if (${body}) return true; return false; })(${expr(e.lo)}, ${expr(e.hi)})`;
        }
        case 'Old': {
          // the wrapper copied the parameters at entry; read them instead of the live ones
          const saved = new Map(); for (const [rec, snap] of oldSnaps) { saved.set(rec, rec.js); rec.js = snap; }
          try { return expr(e.expr); } finally { for (const [rec, js] of saved) rec.js = js; }
        }
        case 'Field': return e.modRec ? e.modRec.js : `${expr(e.obj)}.${e.name}`;
        case 'Call': {
          const ft = e.callee.ty;
          if (e.callee.builtin) {
            const n = e.callee.name;
            if (n === 'print') {       // every argument first, left to right, and only then their text
              let vals = values(e.args, expr);
              if (e.args.length > 1 && e.args.slice(1).some(a => !readOnly(a))) vals = vals.map(x => { if (settled(x)) return x; const c = fresh('k'); emit(`const ${c} = ${x};`); return c; });
              return `$b.print(${vals.map((x, i) => { const k = e.args[i].ty && e.args[i].ty.k; return k === 'float' ? `$showf(${x})` : k === 'str' ? x : `$show(${x})`; }).join(', ')})`;
            }
            const k0 = e.args[0] && e.args[0].ty && e.args[0].ty.k;
            if (n === 'str' && k0 === 'int') return `String(${expr(e.args[0])})`;
            if (n === 'len' && ['arr', 'str', 'bytes', 'map'].includes(k0)) return `(${expr(e.args[0])}).${k0 === 'map' ? 'size' : 'length'}`;
            if (n === 'str' && e.args[0] && e.args[0].ty && e.args[0].ty.k === 'float') return `$showf(${expr(e.args[0])})`;
            if (['int', 'floor', 'round'].includes(n) && k0 === 'int') return expr(e.args[0]);
            if (['int', 'floor', 'round'].includes(n)) return `${n !== 'int' || k0 === 'float' ? '$' + n : k0 === 'str' ? '$ints' : '$b.int'}(${expr(e.args[0])}, ${e.line})`;
            if ((n === 'min' || n === 'max') && e.args.every(isInt)) return `$i${n}(${each(e.args, expr).join(', ')})`;
            if (n === 'float' && (k0 === 'int' || k0 === 'float')) return k0 === 'int' ? num(expr(e.args[0]), e.args[0]) : expr(e.args[0]);
            if (n === 'embed') return JSON.stringify(e.embedded);
            if (n === 'embed_bytes') return `$new($b64(${JSON.stringify(e.embedded)}))`;
            if (n === 'push') return `$b.push(${each(e.args, (a, i) => (i ? cpVal(a) : expr(a))).join(', ')})`;
            if (suspends(ft)) return `(await $b.${n}($t, ${callArgs(e).join(', ')}))`;
            const got = `${held(e, `$b.${n}`)}(${callArgs(e).join(', ')})`;
            return ['slice', 'concat', 'values'].includes(n) && e.ty && (e.ty.k === 'any' || (e.ty.k === 'arr' && V.mayHoldStruct(e.ty.of || e.ty))) ? `$cps(${got})` : got;
          }
          let callee = expr(e.callee); const [pre, args] = capture(() => callArgs(e)), r = e.callee.rec || e.callee.modRec;
          if (pre.length && !(r && r.kind)) { const c = fresh('k'); emit(`const ${c} = ${callee};`); callee = c; }      // (a function in a variable: the one that's there before the arguments are worked out)
          pushLines(pre);
          if (suspends(ft)) return `(await ${callee}($t${args.length ? ', ' : ''}${args.join(', ')}))`;
          return `${callee}(${args.join(', ')})`;
        }
        case 'Lambda': {
          const ls = fnText('', e.params, e.body, e.sig.ret, suspends(e.sig));
          return '(' + ls.join('\n' + '  '.repeat(ind)) + ')';
        }
        case 'Or': {
          const r = fresh('r');
          emit(`let ${r};`);
          if (direct(e.l)) { lookup(e.l, r, () => emit(`${r} = ${expr(e.r)};`)); return r; }
          transaction(() => emit(`${r} = ${expr(e.l)};`), () => emit(`${r} = ${expr(e.r)};`), e.l);
          return r;
        }
        case 'If': case 'Try': case 'Block': case 'Unsafe': case 'Arena': case 'Match': return exprOrValue(e);
        case 'EnumLit': {
          const en = prog.enums && prog.enums.get(e.en), v = en.variants[e.idx];
          return `$new({ $s: ${JSON.stringify(e.en)}, $v: ${JSON.stringify(e.tag)}${each(v.fields, (f, i) => cpVal(e.args[i])).map((x, i) => `, ${v.fields[i].name}: ${x}`).join('')} })`;
        }
        case 'Sync': case 'Race': {
          const thunks = e.branches.map(b => {
            const [out] = capture(() => {
              ind = 1;
              if (b.kind === 'ExprStmt') emit(`return ${exprOrValue(b.expr)};`); else stmt(b);
            });
            return ['async ($t) => {', ...out, '}'].join('\n' + '  '.repeat(ind));
          });
          return `(await $${e.kind === 'Sync' ? 'sync' : 'race'}($t, [${thunks.join(', ')}]))`;
        }
        case 'Spawn': {
          const [out] = capture(() => { ind = 1; blockStmts(e.body); });
          return `$spawn($t, async ($t) => {\n${out.map(l => '  '.repeat(ind) + l).join('\n')}\n${'  '.repeat(ind)}})`;
        }
      }
      throw new Error('jsgen: unknown expression ' + e.kind);
    }

    // Top level: declare function names first so recursion and forward calls work.
    predeclare(prog.body);
    // Sprout.load: hand the host this file's functions before the top level runs (function
    // declarations are hoisted), so a game loop or an editor can call them, and call new ones later.
    if (prog.exportFns) {
      const fs = prog.body.filter(s => s.kind === 'Fn' && s.rec && s.rec.js).map(s => `${JSON.stringify(s.name)}: ${s.rec.js}`);
      emit(`if ($host.$exports) $host.$exports({ fns: { ${fs.join(', ')} }, fail: $FAIL, stats: typeof $wa !== 'undefined' ? $wa.stats : null });`);
    }
    prog.body.forEach(stmt);
    for (const c of checkers.values()) emit(c);
    prog.shaken = shaken;
    return { runtime: RUNTIME, body: lines.join('\n') };
  }

  // Compile a whole program to a standalone JS function body.
  // steps: loop turns and calls it may take before $host.$tooLong(), which throws or gives the count to go on from (0: any number)
  function toJS(prog, steps = 0) {
    const { runtime, body } = genJS(prog, { budget: !!steps });
    const limit = steps ? `let $steps = 0; const $tick = () => { if (++$steps > ${steps}) $steps = $host.$tooLong(); };\n` : '';
    const hasW = prog.wasm && prog.wasm.bytes;
    const w = hasW ? `${V.WASM_RUNTIME}\n${V.wasmLayouts(prog.wasm.types)}\n` : '';
    const init = hasW ? `  const $W = await $wasmInit(${prog.forWeb ? `$chars(${V.wasmChars(prog.wasm.bytes)})` : `$b64(${JSON.stringify(V.wasmB64(prog.wasm.bytes))})`}, ${JSON.stringify(prog.wasm.strs || [])}${prog.wasm.base ? `, ${prog.wasm.base}` : ''});\n` : '';
    return `${runtime}\n${limit}${w}async function $main($t) {\n${init}${body}\n}\nreturn $main({ c: false, p: null }).then(() => Promise.all($tasks)).catch(e => { throw e === $FAIL ? new Error('unhandled failure' + ($why ? ': ' + $why : '')) : e; });`;
  }

  V.genJS = genJS; V.toJS = toJS; V.JS_RUNTIME = RUNTIME;
})(globalThis.Sprout = globalThis.Sprout || {});
