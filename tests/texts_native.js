// The text functions of the native runtime (C_RUNTIME in src/llvm.js) by themselves, called from C, against what JavaScript's own
// make of the same texts: every length around 16, 32 and 160, accents, emoji and halves of them, zeros; whole numbers of every size;
// maps with keys that come and go; lists of texts sorted. Each once on the heap and once in an arena.
//   node tests/texts_native.js [count] [seed]      (needs clang; VALGRIND=1 also checks memory; SPROUT=folder as elsewhere; CFLAGS=...)
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const S = require(process.env.SPROUT ? path.resolve(process.env.SPROUT, 'src/load.js') : '../src/load.js');
const N = +(process.argv[2] || 4000); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (p) => rnd(100) < p;
// ---- texts, written as the runtime keeps them: UTF-8, with halves of pairs in three bytes
const bytes = (s) => { const b = []; for (const ch of s) { const c = ch.codePointAt(0); if (c < 0x80) b.push(c); else if (c < 0x800) b.push(0xC0 | c >> 6, 0x80 | c & 63); else if (c < 0x10000) b.push(0xE0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63); else b.push(0xF0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63); } return Buffer.from(b); };
const T = (s) => 's' + bytes(s).toString('hex');
const PLAIN = 'abcxyz ,.-_019AZ', KINDS = [
  () => PLAIN[rnd(PLAIN.length)], () => pick(['a', 'b']), () => pick(['é', 'ß', 'ж', 'a', 'ü', 'Ñ']), () => pick(['€', '\u{D7FF}', '\uE000', '\uFFFD', 'ﬀ', 'z']), () => pick(['😀', '𐀀', '\u{10FFFF}', '\uFF5E', 'q']),
  () => pick(['\uD83D', '\uDE00', '\uD800', '\uDFFF', '😀', '\uE001', 'x']), () => pick(['\0', 'a', '\0', 'b']), () => String.fromCharCode(33 + rnd(90))];
const len = () => pick([0, 1, 2, 3, 4, 7, 8, 9, 14, 15, 16, 17, 23, 31, 32, 33, 47, 48, 63, 64, 65, 159, 160, 161, 200, 700, rnd(16), rnd(16), rnd(16), rnd(40), rnd(40)]);
function text(n = len(), kind = often(55) ? rnd(2) : rnd(KINDS.length)) { let s = ''; const f = KINDS[kind], g = often(20) ? KINDS[rnd(KINDS.length)] : f; while (s.length < n) s += often(90) ? f() : g(); return s; }
const whole = (s) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);      // no halves of pairs
const int = () => { const k = rnd(8); let v = k < 3 ? BigInt(rnd(130)) : k < 5 ? 10n ** BigInt(rnd(19)) + BigInt(rnd(3) - 1) : k < 7 ? BigInt(rnd(1e9)) * BigInt(rnd(1e9)) * BigInt(rnd(9) + 1) : pick([9223372036854775807n, -9223372036854775808n, 0n, -1n, 99n, 100n, 255n, 256n]); if (often(30)) v = -v; return BigInt.asIntN(64, v); };
const real = new Float64Array(1), bits = new BigUint64Array(real.buffer), F = (x) => { real[0] = x; return String(bits[0]); };
const lines = [], add = (...a) => lines.push(a.join(' '));
const decimal = () => { let s = ''; for (let i = rnd(3) ? rnd(8) : rnd(24); i >= 0; i--) s += rnd(10); return s; };
const number = () => { let s = often(70) ? decimal() : ''; if (often(60)) s += '.' + (often(90) ? decimal() : ''); if (often(30)) s += pick(['e', 'E']) + pick(['', '+', '-']) + (often(80) ? rnd(30) : rnd(400)); return pick(['', '', '', '-', '+']) + s; };
const OPS = {
  concat() { const a = text(), b = text(); add('concat', T(a), T(b), T(a + b)); },
  cati() { const a = text(), n = int(); add('cati', T(a), n, T(a + n)); },
  cat() { const p = []; for (let i = 2 + rnd(often(50) ? 4 : 15); i > 0; i--) p.push(often(40) ? int() : text(often(80) ? rnd(9) : len())); add('cat', p.length, ...p.map((x) => typeof x === 'bigint' ? x : T(x)), T(p.join(''))); },
  append() { const p = []; for (let i = 1 + rnd(9); i > 0; i--) p.push(text(often(80) ? rnd(9) : len())); add('append', p.length, ...p.map(T), T(p.join(''))); },
  grow() { const p = [[text(often(60) ? rnd(9) : len())]]; for (let i = 1 + rnd(6); i > 0; i--) p.push(Array.from({ length: 1 + rnd(often(80) ? 4 : 16) }, () => often(40) ? int() : text(often(80) ? rnd(9) : len()))); add('grow', T(p[0][0]), p.length - 1, ...p.slice(1).flatMap((q) => [q.length, ...q.map((x) => typeof x === 'bigint' ? x : T(x))]), T(p.flat().join(''))); },
  // Places with texts in them that grow, and try blocks around it: 0 to 2 are like globals, 3 and 4 like variables of a function.
  tries() {
    let now = Array.from({ length: 5 }, () => (often(60) ? '' : text(often(80) ? rnd(20) : len()))); const p = now.map(T), open = [], from = p.length; p.unshift(now.length);
    for (let i = 4 + rnd(often(80) ? 30 : 120); i > 0; i--) {
      const k = rnd(5), o = rnd(20);
      if (o < 11) { const q = Array.from({ length: 1 + rnd(3) }, () => (often(30) ? int() : text(often(80) ? rnd(12) : len(), often(80) ? 0 : undefined))); if (often(8)) { p.push('s', k); now[k] += now[k]; } else { p.push('+', k, q.length, ...q.map((x) => (typeof x === 'bigint' ? x : T(x)))); now[k] += q.join(''); } }
      else if (o < 13) { const j = rnd(5); p.push('=', k, j); now[k] = now[j]; }
      else if (o < 14) { const x = text(rnd(40)); p.push(':', k, T(x)); now[k] = x; }
      else if (o < 17) { if (open.length < 6) { p.push('('); open.push([...now]); } }
      else if (open.length) { const was = open.pop(); if (often(50)) p.push(')'); else { p.push('!'); now = was; } }
      if (often(25)) p.push('?', ...now.map(T));
    }
    while (open.length) { const was = open.pop(); if (often(50)) p.push(')'); else { p.push('!'); now = was; } }
    add('tries', ...p, '.', ...now.map(T));
  },
  cmp() { const a = text(), b = often(50) ? text() : often(50) ? a.slice(0, rnd(a.length + 1)) + text(rnd(4)) : a; add('cmp', T(a), T(b), a < b ? -1 : a > b ? 1 : 0); },
  units() { const a = text(); add('units', T(a), a.length, ...a.split('').map(T)); },
  slice() { const a = text(), i = rnd(a.length + 1), j = i + rnd(a.length + 1 - i); add('slice', T(a), i, j, T(a.slice(i, j))); add('slice', T(a), i, a.length + 1, '-'); add('slice', T(a), i + 1, i, '-'); },
  far() { const a = text(700 + rnd(3000), 2 + rnd(4)), p = []; for (let k = 0; k < 40; k++) { const i = rnd(a.length); p.push(i, T(a[i])); } add('far', T(a), 40, ...p); },
  next() { const a = text(), p = [...a]; add('next', T(a), p.length, ...p.map(T)); },
  find() { let a = text(), b = often(60) ? a.slice(rnd(a.length + 1)).slice(0, rnd(6)) : text(rnd(20)); if (!whole(a) || !whole(b)) return; add('find', T(a), T(b), a.indexOf(b), +a.startsWith(b), +a.endsWith(b)); b = a.slice(rnd(a.length + 1)); if (whole(b)) add('find', T(a), T(b), a.indexOf(b), +a.startsWith(b), 1); b = a.slice(0, rnd(a.length + 1)); if (whole(b)) add('find', T(a), T(b), 0, 1, +a.endsWith(b)); },
  repeat() { const a = text(rnd(20)), n = rnd(9) - 1; add('repeat', T(a), n, T(a.repeat(Math.max(n, 0)))); },
  trim() { const sp = () => { let s = ''; for (let i = rnd(4); i > 0; i--) s += pick([' ', '\n', '\t', '\u00A0', '\u3000', '\uFEFF', '\r']); return s; }, a = sp() + text() + sp(); add('trim', T(a), T(a.trim())); },
  cases() { let a = ''; for (let i = len(), f = KINDS[rnd(3)]; i > 0; i--) a += often(90) ? f() : pick(['é', 'ß', 'Ж', 'q', '€', '😀']); add('upper', T(a), T(a.toUpperCase())); add('lower', T(a), T(a.toLowerCase())); },
  split() { const a = text(), b = often(50) ? pick([',', ' ', 'a', '\0', '']) : a.slice(rnd(a.length + 1)).slice(0, 1 + rnd(3)); if (b && (!whole(a) || !whole(b))) return; const p = a.split(b), c = text(rnd(4)); add('split', T(a), T(b), p.length, ...p.map(T)); add('join', p.length, ...p.map(T), T(c), T(p.join(c))); add('replace', T(a), T(b), T(c), T(p.join(c))); },
  to_int() {
    let a = often(60) ? decimal() : often(50) ? String(int()) : pick(['0x', '0b', '0o', '']) + decimal(); if (often(30)) a = pick(['-', '+', ' ', '_', '\n', 'é']) + a; if (often(15)) a += pick([' ', '_1', 'a', '.', '\0', '\0' + '1', '\u3000']);
    if (often(10)) a = a.replace(/\d/, (d) => (often(50) ? '0'.repeat(rnd(300)) : '_'.repeat(rnd(4))) + d + '_'.repeat(rnd(2)));
    const t = a.trim().replace(/_/g, ''); let ok = /^[-+]?(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|[0-9]+)$/.test(t), v = ok ? BigInt(t.replace(/^[-+]/, '')) : 0n; if (t[0] === '-') v = -v; if (v !== BigInt.asIntN(64, v)) { ok = false; v = 0n; }
    add('to_int', T(a), +ok, v); if (often(10)) for (const b of ['9223372036854775807', '9223372036854775808', '-9223372036854775808', '-9223372036854775809', '18446744073709551616', '0x7fffffffffffffff', '0x8000000000000000', '-0x8000000000000000', '0b' + '1'.repeat(63), '0b' + '1'.repeat(64)]) { const w = b[0] === '-' ? -BigInt(b.slice(1)) : BigInt(b), fits = w === BigInt.asIntN(64, w); add('to_int', T(b), +fits, fits ? w : 0n); }
    // int(): the whole number a text begins with. One that's too large stops the program: a few of those, each in a process of its own
    const m = /^([-+]?)(0[xX][0-9a-fA-F]+|[0-9]+)/.exec(a.trim()), w = !m ? 0n : m[1] === '-' ? -BigInt(m[2]) : BigInt(m[2]); if (w === BigInt.asIntN(64, w)) add('begins', T(a), w); else if (!often(97) && process.env.VALGRIND !== '1') add('stops', T(a));
    // float() of a number in another base: as many digits as you like, rounded once
    const base = rnd(3), many = pick(['0x', '0o', '0b', '0X', '0B'].slice(base)) + Array.from({ length: 1 + (often(10) ? rnd(1200) : rnd([18, 24, 70][base])) }, () => often(30) ? 0 : rnd([16, 8, 2][base]).toString(16)).join(''); add('number', T(many), F(Number(many)));
  },
  to_float() { let a = number(); if (often(3)) a = a.replace(/\d/, (d) => '0'.repeat(rnd(1200)) + d); if (often(20)) a = pick([' ', 'x', '\n', '']) + a + pick(['', ' ', '.', 'e', '\0', '\0' + '1']); const t = a.trim(), ok = /^[-+]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][-+]?[0-9]+)?$/.test(t); add('to_float', T(a), +ok, ok ? F(Number(t)) : 0); add('number', T(a), F(Number(a))); },
  of_int() { const n = int(); add('of_int', n, T(String(n))); },
  bytes() { let b = often(50) ? bytes(text()) : Buffer.from(Array.from({ length: len() }, () => often(70) ? 97 : rnd(256))); add('bytes', 's' + b.toString('hex'), T(new TextDecoder('utf-8', { ignoreBOM: true }).decode(b))); },
  char() { const c = pick([rnd(128), rnd(0x800), rnd(0x10000), rnd(0x110000), 0xD800 + rnd(2048)]), s = String.fromCodePoint(c); add('char', c, T(s)); },
  map() {
    const m = new Map(), keys = Array.from({ length: 1 + rnd(often(80) ? 12 : 300) }, (_, i) => often(50) ? 'key' + i : text(often(70) ? rnd(18) : len())), p = [];
    for (let i = rnd(keys.length * 5); i >= 0; i--) { const k = pick(keys), o = rnd(5); if (o < 3) { m.delete(k) && p.push('-', T(k)); m.set(k, i); p.push('+', T(k), i); } else if (o === 3) { p.push('-', T(k)); m.delete(k); } else p.push('?', T(k), m.has(k) ? m.get(k) : -1); }
    add('map', ...p, '.', m.size, ...[...m].flatMap(([k, v]) => [T(k), v]));
  },
  sort() {
    const n = often(70) ? rnd(40) : rnd(900), front = often(40) ? text(pick([3, 8, 11, 16, 20]), 0) : '', kind = rnd(KINDS.length + 3), xs = [];
    for (let i = 0; i < n; i++) xs.push(front + (kind >= KINDS.length ? 'k' + rnd(kind === KINDS.length ? 30 : 1e6) + '-' + rnd(10) : text(often(80) ? rnd(14) : len(), kind)));
    add('sort', n, ...xs.map(T), ...xs.slice().sort().map(T));
  },
};
if (process.env.ONLY) for (const k in OPS) if (!process.env.ONLY.split(',').includes(k)) delete OPS[k];
for (let i = 0; i < N; i++) OPS[pick(Object.keys(OPS))]();
const MAIN = String.raw`
#include <sys/wait.h>
#include <unistd.h>
static char *line, *at; static long ln, bad; static int inside;
static char *word(void){ while (*at == ' ') at++; char *w = at; while (*at && *at != ' ') at++; if (*at) *at++ = 0; return w; }
static long long num(void){ char *w = word(); return *w == '-' && !w[1] ? -999 : strtoll(w, 0, 10); }
static int hx(char c){ return c <= '9' ? c - '0' : c - 'a' + 10; }
static char buf[1 << 20]; static int64_t raw(char *w){ int64_t n = 0; for (w++; *w; w += 2) buf[n++] = (char)(hx(w[0]) << 4 | hx(w[1])); return n; }
/* a string, with something else in the room behind it where that's allowed */
static char *S(void){ int64_t n = raw(word()); char *p = sprout_str_new(buf, n); sprout_str *s = VS(p); if (n >= 16) for (int64_t i = n + 1; i < SPROUT_ROOM_END(s) - s->d; i++) s->d[i] = (char)(i * 37 + n); return p; }
static void wrong(const char *what){ if (bad++ < 12) printf("WRONG line %ld%s: %s\n", ln, inside ? " in an arena" : "", what); }
static void drop(char *p){ sprout_str_release(p); }
static void is(char *got, char *want){
  if (!got) { if (strcmp(want, "-")) wrong("nothing"); return; }
  if (*want == '-') { wrong("something"); drop(got); return; }
  int64_t n = raw(want); sprout_str *s = VS(got); int64_t u = 0; for (int64_t i = 0; i < n; i++) u += ((buf[i] & 0xC0) != 0x80) + ((unsigned char)buf[i] >= 0xF0);
  if (s->len != n || memcmp(got, buf, (size_t)n)) wrong("other bytes");
  else if (s->u16 != u) wrong("other length"); else if (got[n]) wrong("no zero at the end");
  else if (n < 16) for (int64_t i = n; i < 16; i++) if (got[i]) { wrong("no zeros behind it"); break; }
  char *b = sprout_str_new(buf, n); if (!sprout_str_eq(b, got) || sprout_hash(b) != sprout_hash(got)) wrong("not equal to the same string"); drop(b); drop(got);
}
static void run(void){
  char *op = word(); _Bool ok;
  #define OP(x) else if (!strcmp(op, x))
  if (0) {}
  OP("concat") { char *a = S(), *b = S(); is(sprout_str_concat(a, b), word()); drop(a); drop(b); }
  OP("cati") { char *a = S(); int64_t v = num(); is(sprout_str_cat_int(a, v), word()); drop(a); }
  #define PIECES int64_t n = num(), v[16], nums = 0; for (int i = 0; i < n; i++) { while (*at == ' ') at++; if (*at == 's') v[i] = (int64_t)(intptr_t)S(); else { nums |= 1 << i; v[i] = num(); } }
  #define DROP for (int i = 0; i < n; i++) if (!(nums >> i & 1)) drop((char *)(intptr_t)v[i]);
  #define ODD(i) (!(nums >> (i) & 1) && *(unsigned char *)(intptr_t)v[i] == 0xED)
  OP("cat") {
    PIECES char *w = word(); is(sprout_str_cat(n, v, nums), w);
    char b[1 << 13], *o = b; int64_t u = 0; for (int i = 0; i < n; i++) { if (ODD(i)) o = 0; if (!o || o > b + 4000) { o = 0; break; } if (nums >> i & 1) { int64_t k = sprout_put_int(o, v[i]); o += k; u += k; } else { char *p = (char *)(intptr_t)v[i]; int64_t k = VS(p)->len; if (k > 4000) { o = 0; break; } if (k <= 16) memcpy(o, p, 16); else sprout_put_text(o, p, k); o += k; u += VS(p)->u16; } }
    if (o && o > b) is(sprout_str_from(b, o - b, u), w); DROP      /* the way the compiler writes it out */
  }
  /* x = x + pieces: in the place that has it, with somebody else having it too (then that one stays as it was), and as one more of ours */
  #define PUT(x, r) { char *q_ = r; if (q_) { drop(x); x = q_; } }
  OP("grow") {
    char *x = S(); int how = 0;
    for (int64_t k = num(); k > 0; k--) {
      PIECES how = (int)((ln + k) % 4); char *also = how == 1 || how == 2 ? sprout_keep(x) : 0, *was = also ? sprout_str_new(also, VS(also)->len) : 0;
      char *r = sprout_str_grow(x, n, v, nums, how == 2 ? 4 : how == 3 ? 3 : 2); if (how == 1 && VS(x)->rc > 0 && !r) { int64_t e = 0; for (int i = 0; i < n; i++) e += nums >> i & 1 ? 1 : VS((char *)(intptr_t)v[i])->len; if (e) wrong("grew, though somebody else has it"); } PUT(x, r)
      if (how == 1 && !sprout_str_eq(also, was)) wrong("somebody else's changed"); if (also) { drop(also); drop(was); } DROP
    }
    is(x, word());
  }
  OP("append") { int64_t n = num(); char *x = S(); for (int i = 1; i < n; i++) { char *b = S(); PUT(x, sprout_str_append(x, b, 2)) drop(b); } is(x, word()); }
  OP("tries") {
    static char *at_[5], *kept[8][5]; static int64_t was[8][5], mark[8]; int deep = 0; char *w; for (int64_t k = 0, n = num(); k < n; k++) { char *x = S(); sprout_set_logged((void **)&at_[k], x, 's', 1, 0); }
    #define STORE(k, x, own) { if ((k) < 3) sprout_set_logged((void **)&at_[k], x, 's', own, 0); else sprout_set_out((void **)&at_[k], x, 's', own); }
    #define SEE for (int j = 0; j < 5; j++) { if (VS(at_[j])->rc > 0) VS(at_[j])->rc++; is(at_[j], word()); }
    while (*(w = word()) != '.') {
      if (*w == '+') { int64_t k = num(); PIECES char *r = sprout_str_grow(at_[k], n, v, nums, k < 3 ? 3 : 2); if (r) STORE(k, r, 1) DROP }
      else if (*w == 's') { int64_t k = num(); char *r = sprout_str_append(at_[k], at_[k], k < 3 ? 3 : 2); if (r) STORE(k, r, 1) }
      else if (*w == '=') { int64_t k = num(), j = num(); STORE(k, at_[j], 0) }
      else if (*w == ':') { int64_t k = num(); char *x = S(); STORE(k, x, 1) }
      else if (*w == '(') { for (int j = 3; j < 5; j++) was[deep][j] = sprout_str_hold(&kept[deep][j], at_[j]); mark[deep++] = sprout_tx_enter(); }
      else if (*w == ')') { deep--; for (int j = 3; j < 5; j++) sprout_str_unheld(&kept[deep][j]); sprout_tx_ok(); }
      else if (*w == '!') { deep--; for (int j = 3; j < 5; j++) { sprout_str_back(kept[deep][j], was[deep][j]); sprout_set((void **)&at_[j], kept[deep][j], 's', 0); sprout_str_unheld(&kept[deep][j]); } sprout_tx_undo(mark[deep]); }
      else SEE
    }
    SEE for (int j = 0; j < 5; j++) sprout_set((void **)&at_[j], 0, 's', 1);
  }
  OP("cmp") { char *a = S(), *b = S(); int w = (int)num(); if (sprout_str_cmp(a, b) != w || sprout_str_cmp(b, a) != -w || sprout_str_cmp(a, a)) wrong("other order"); if (sprout_str_eq(a, b) != !w) wrong("other equality"); drop(a); drop(b); }
  OP("units") { char *a = S(); int64_t n = num(); if (sprout_str_len(a) != n) wrong("other length"); for (int64_t i = 0; i < n; i++) is(sprout_str_at(a, i), word()); if (sprout_str_at(a, n) || sprout_str_at(a, -1)) wrong("something past the end"); drop(a); }
  OP("slice") { char *a = S(); int64_t i = num(), j = num(); is(sprout_str_slice(a, i, j), word()); drop(a); }
  OP("far") { char *a = S(); for (int64_t n = num(); n > 0; n--) { int64_t i = num(); is(sprout_str_at(a, i), word()); } drop(a); }
  OP("next") { char *a = S(); int64_t pos = 0, n = num(); for (int64_t i = 0; i < n; i++) is(sprout_str_next(a, &pos), word()); if (pos != VS(a)->len) wrong("not at the end"); drop(a); }
  OP("find") { char *a = S(), *b = S(); if (sprout_str_find(a, b) != num()) wrong("found elsewhere"); if (sprout_str_starts_with(a, b) != num()) wrong("starts with"); if (sprout_str_ends_with(a, b) != num()) wrong("ends with"); drop(a); drop(b); }
  OP("repeat") { char *a = S(); int64_t n = num(); is(sprout_str_repeat(a, n), word()); drop(a); }
  OP("trim") { char *a = S(); is(sprout_str_trim(a), word()); drop(a); }
  OP("upper") { char *a = S(); is(sprout_str_upper(a), word()); drop(a); }
  OP("lower") { char *a = S(); is(sprout_str_lower(a), word()); drop(a); }
  OP("split") { char *a = S(), *b = S(); VA *xs = sprout_str_split(a, b); int64_t n = num(); if (xs->len != n) wrong("other pieces"); else for (int64_t i = 0; i < n; i++) { char *x = (char *)(intptr_t)xs->data[i]; if (VS(x)->rc > 0) VS(x)->rc++; is(x, word()); } sprout_release(xs, 'a'); drop(a); drop(b); }
  OP("join") { int64_t n = num(); VA *xs = sprout_arr_new(0); xs->ed = "s"; for (int64_t i = 0; i < n; i++) sprout_push_str(xs, S()); char *b = S(); is(sprout_str_join(xs, b), word()); sprout_release(xs, 'a'); drop(b); }
  OP("replace") { char *a = S(), *b = S(), *c = S(); is(sprout_str_replace(a, b, c), word()); drop(a); drop(b); drop(c); }
  OP("to_int") { char *a = S(); int64_t v = sprout_to_int(a, &ok); if (ok != num()) wrong("a number or not"); else if (ok && v != num()) wrong("other number"); drop(a); }
  OP("to_float") { char *a = S(); double x = sprout_to_float(a, &ok); if (ok != num()) wrong("a number or not"); else if (ok) { uint64_t u; memcpy(&u, &x, 8); if (u != strtoull(word(), 0, 10)) wrong("other number"); } drop(a); }
  OP("number") { char *a = S(); double x = sprout_str_number(a); uint64_t u; memcpy(&u, &x, 8); if (u != strtoull(word(), 0, 10)) wrong("other number"); drop(a); }
  OP("stops") { char *a = S(); int how = 0; fflush(stdout); pid_t kid = fork(); if (!kid) { for (int i = 2; i < 64; i++) close(i); sprout_str_parse_int(a, 1); _exit(0); } if (kid < 0 || waitpid(kid, &how, 0) != kid || !WIFEXITED(how) || WEXITSTATUS(how) != 3) wrong("goes on with a number that's too large"); drop(a); }
  OP("begins") { char *a = S(); if (sprout_str_parse_int(a, 1) != num()) wrong("other number"); drop(a); }
  OP("of_int") { char *w = word(); is(sprout_str_of_int(strtoll(w, 0, 10)), word()); }
  OP("bytes") { int64_t n = raw(word()); VB *b = sprout_bytes_from_ptr(buf, n); is(sprout_text(b), word()); sprout_release(b, 'y'); }
  OP("char") { int64_t c = num(); char *a = sprout_str_char(c); if (sprout_str_code(a) != c) wrong("other code"); is(a, word()); }
  OP("map") {
    sprout_map *m = sprout_map_new(); char *w;
    while (*(w = word()) != '.') { char *k = S(); if (*w == '+') *sprout_map_slot(m, k, "i") = num(); else if (*w == '-') sprout_map_remove(m, k); else { int64_t *v = sprout_map_get(m, k); if ((v ? *v : -1) != num()) wrong("other value"); } drop(k); }
    int64_t n = num(), i = 0, last = 0, seen = 0; if (sprout_map_len(m) != n) wrong("other size");
    for (char *k; (k = sprout_map_walk(m, &i, &last)); seen++) if (seen < n) { int64_t v = *sprout_map_get(m, k); if (VS(k)->rc > 0) VS(k)->rc++; is(k, word()); if (v != num()) wrong("other value"); }
    if (seen != n) wrong("other keys"); sprout_release(m, 'm');
  }
  OP("sort") { int64_t n = num(); VA *xs = sprout_arr_new(0); xs->ed = "s"; for (int64_t i = 0; i < n; i++) sprout_push_str(xs, S()); sprout_arr_sort(xs, 's'); for (int64_t i = 0; i < n; i++) { char *x = (char *)(intptr_t)xs->data[i]; if (VS(x)->rc > 0) VS(x)->rc++; is(x, word()); } sprout_release(xs, 'a'); }
  else wrong(op);
}
int main(int c, char **v){
  FILE *f = fopen(v[1], "r"); size_t cap = 0; char *l = 0, *copy = 0; ssize_t n;
  while ((n = getline(&l, &cap, f)) > 0) {
    if (l[n - 1] == '\n') l[n - 1] = 0; ln++; copy = realloc(copy, (size_t)n + 1); memcpy(copy, l, (size_t)n + 1);
    at = l; run(); at = copy; inside = 1; int64_t tok = sprout_arena_enter(); run(); sprout_arena_exit(tok); inside = 0;
  }
  free(l); free(copy); fclose(f); printf("%ld lines, %ld wrong\n", ln, bad); return bad > 0;
}
`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-texts-')), c = path.join(dir, 't.c'), exe = path.join(dir, 't'), cases = path.join(dir, 'cases');
fs.writeFileSync(c, (process.env.RUNTIME ? fs.readFileSync(process.env.RUNTIME, 'utf8') : S.C_RUNTIME) + MAIN); fs.writeFileSync(cases, lines.join('\n') + '\n');
const VG = process.env.VALGRIND === '1', cc = spawnSync('clang', ['-O2', '-w', ...(VG ? ['-DSPROUT_NO_POOL', '-DSPROUT_ARENA_CHECK', '-g'] : ['-march=native']), ...(process.env.CFLAGS || '').split(' ').filter(Boolean), c, '-o', exe, '-lm'], { encoding: 'utf8' });
if (cc.status !== 0) { console.log('texts_native: clang failed\n' + cc.stderr.slice(0, 2000)); process.exit(1); }
const r = VG ? spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe, cases], { encoding: 'utf8' }) : spawnSync(exe, [cases], { encoding: 'utf8' });
const out = (r.stdout + (r.status === 1 ? '' : r.stderr)).trim().split('\n'); console.log(out.slice(0, 40).join('\n'));
for (const m of out.join('\n').matchAll(/WRONG line (\d+)/g)) console.log('  ' + m[1] + ': ' + lines[m[1] - 1].slice(0, 300));
if (r.status !== 0 || !/ 0 wrong/.test(r.stdout)) { console.log(`texts_native: WRONG (${r.signal || 'exit ' + r.status}); the cases are in ${cases}`); process.exit(1); }
fs.rmSync(dir, { recursive: true, force: true });
console.log(`native texts: ${lines.length} lines, each on the heap and in an arena${VG ? ', memory checked' : ''}: 0 wrong`);
