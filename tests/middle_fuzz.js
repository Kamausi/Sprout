// Loops that ask in every round whether they're at the edge of a row, and so are done in three parts (middle.js). Rows of every length from
// nothing on, with questions about their edges in every form. The parts have to do the same as the loop as written: as JavaScript
// (where they're put in for this test only, and each round also checks that it lies where its part says), as WebAssembly and natively.
//   node tests/middle_fuzz.js [programs] [seed]        0 programs: only the cases. NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; }, maybe = (n) => rnd(n) === 0;

// Every function gets two lists, a list of floats, the width of a row, and a number. h is what it answers: whatever a round does ends up in it.
const F = (name, body) => `fn ${name}(xs: [int], ys: [int], fs: [float], w: int, k: int) -> int {\n  var h = 7\n${body}\n  h\n}`;
const HASH = 'h = (h * 31 + v % 1000 + 1000) % 1000003';
const ASK = (conds) => F('f', `  for x in 0..w {\n    var v = 0\n${conds.map((c, i) => `    if ${c} { v += ${i + 1} } else { v = v * 2 % 1009 }`).join('\n')}\n    v += xs[x] or 0\n    ${HASH}\n  }`);
const CASES = [
  ['the left and the right one, around the corner', F('f', `  for x in 0..w {\n    let l = if x == 0 { w - 1 } else { x - 1 }\n    let r = if x == w - 1 { 0 } else { x + 1 }\n    try { ys[x] = xs[l] * 3 + xs[x] - xs[r] } else { h += 1 }\n    let v = l * 7 + r\n    ${HASH}\n  }`)],
  ['with a remainder', F('f', `  for x in 0..w {\n    let r = (x + 1) % w or 0\n    let l = (x + w - 1) % w or 0\n    let q = (x + w) % w or 0\n    let far = (x + 5) % w or 0\n    let v = r * 100 + l * 10 + q + far + (xs[r] or k)\n    ${HASH}\n  }`)],
  ['a remainder of something else', F('f', `  for x in 0..w {\n    let a = (x + 1) % k or 5\n    let b = (x - 1) % w or 0\n    let c = (x + 1) % 3\n    let d = (w - 1) % w or 0\n    let e = x % (w - 1) or 9\n    let g = x % (w + 1) or 9\n    let v = a + b * 10 + c * 100 + d + e + g + (xs[x] or 0)\n    ${HASH}\n  }`)],
  ['it stops at the edges', F('f', `  for x in 0..w {\n    let l = max(x - 1, 0)\n    let r = min(x + 1, w - 1)\n    let a = min(0, x - 1)\n    let b = max(w - 1, x + 1)\n    let v = (xs[l] or k) + (xs[r] or k) * 3 + a + b\n    ${HASH}\n  }`)],
  ['equal at the edge', F('f', `  for x in 0..w {\n    let a = min(x, 0)\n    let b = max(0, x)\n    let c = min(x, w - 1)\n    let d = max(w - 1, x)\n    let v = a + b * 3 + c * 5 + d * 7 + (xs[x] or 0)\n    ${HASH}\n  }`)],
  ['every way to ask', ASK(['x == 0', 'x != 0', 'x < 1', 'x <= 0', 'x > 0', 'x >= 1', '0 == x', '0 < x', '1 > x', 'x == w - 1', 'x != w - 1', 'x < w - 1', 'x <= w - 2'])],
  ['every other way to ask', ASK(['x > w - 2', 'x >= w - 1', 'x + 1 == w', 'x + 1 < w', 'w - 1 > x', 'w > x + 1', 'x - 1 < 0', 'x < 0', 'x >= 0', 'x < w', 'x >= w', 'x == w', 'x == 0 - 1'])],
  ['ways to ask that nobody answers', ASK(['1 - x > 0', '0 - x == 0', 'w - x == 1', 'w - 1 - x == 0', 'x + w > 5', 'x > 0 - w', 'x + x < 2', 'x + x > w + w - 3', 'x - w == -1'])],
  ['further in', F('f', `  for x in 0..w {\n    var v = 0\n${['x < 3', 'x > 3', 'x == 2', 'x == 4', 'x != 3', 'x > w - 4', 'x < w - 3', 'x == w - 3', 'x == w - 5', 'x + 4 < w', 'x < 5', 'x - 4 >= 0'].map((c, i) => `    if ${c} { v += ${i + 1} } else { v = v * 2 % 1009 }`).join('\n')}\n    v += xs[x] or 0\n    ${HASH}\n  }`)],
  ['both at once', F('f', `  for x in 0..w {\n    var v = 0\n    if x > 0 && x < w - 1 { v = (xs[x - 1] or k) + (xs[x + 1] or k) } else if x == 0 || w == 1 { v = 1 } else { v = 2 }\n    if !(x == 0 || x == w - 1) { v += 3 }\n    if (x == 0) != (x == w - 1) { v += 5 }\n    if x == 0 && xs[0] > 0 { v += 9 }\n    ${HASH}\n  }`)],
  ['not from 0', F('f', `  for x in 1..w - 1 {\n    let l = if x == 1 { w - 2 } else { x - 1 }\n    let r = if x == w - 2 { 1 } else { x + 1 }\n    let v = (xs[l] or 0) * 3 + (xs[r] or 0) + x\n    ${HASH}\n  }\n  for x in -3..w + 2 {\n    let v = (if x < 0 { 1 } else if x > w - 1 { 2 } else { xs[x] or 3 })\n    ${HASH}\n  }`)],
  ['a list has ends too', F('f', `  for i in 0..len(xs) {\n    let v = (if i > 0 { xs[i - 1] or 0 } else { k }) + (if i + 1 < len(xs) { xs[i + 1] or 0 } else { 5 })\n    ${HASH}\n  }\n  for i in 0..len(xs) - 1 {\n    let v = (if i == len(xs) - 2 { 100 } else { xs[i + 2] or 77 }) - (xs[i] or 0)\n    ${HASH}\n  }`)],
  ['as many as it says', F('f', `  for x in 0..40 {\n    let v = (if x == 0 { 39 } else { x - 1 }) + ((x + 1) % 40) * 3 + ((x + 39) % 40) * 5 + (xs[x] or 1)\n    ${HASH}\n  }\n  for x in 2..18 { let v = (if x > 2 { xs[x] or 0 } else { 3 }) + (if x == 17 { 4 } else { 0 })\n    ${HASH} }`)],
  ['the row has no end in sight', F('f', `  let far = 9223372036854775807 - (k + 1000) % 4\n  for x in 0..far {\n    if x < far + 1 - 1 { h += 1 }\n    if x == 0 { h += 5 }\n    try { h += xs[x] * 2 } else { return h }\n    if x > w { return h }\n  }`)],
  ['the row has no end in sight, and it asks for its end', F('f', `  let far = 9223372036854775807 - (k + 1000) % 4\n  for x in 0..far {\n    if x < far + 1 - 1 { h += 1 }\n    if x == far - 1 { h += 9 }\n    if x == 0 { h += 5 }\n    try { h += xs[x] * 2 } else { return h }\n    if x > w { return h }\n  }`)],
  ['the counter against itself', F('f', `  for x in 0..w {\n    if x + 1 > x { h += 3 }\n    if x == x { h += 5 }\n    if x - 1 >= x { h += 7 }\n    if x + 3 < x + 1 { h += 2 }\n    if w - 1 < w { h += 1 }\n    if x == 0 { h += 11 }\n    let v = xs[x] or 0\n    ${HASH}\n  }`)],
  ['a contract for every round', F('f', `  var n = 0\n  for x in 0..w invariant n * 2 <= x * 2 + w * 0 {\n    if x == 0 { h += 11 }\n    if x < w - 1 { n += 1 }\n    let v = xs[x] or 0\n    ${HASH}\n  }\n  for x in 0..w invariant h % 1000003 < 1000003 - x * 0 { let v = (if x == 0 { xs[w - 1] or 1 } else { xs[x - 1] or 2 })\n    ${HASH} }`)],
  ['one side whole, the other with a point', F('f', `  for x in 0..w {\n    let a = (if x == 0 { 1 } else { fs[x] or 0.5 }) / 2\n    let b = 7 / (if x == w - 1 { 2 } else { 2.5 })\n    let v = int(a * 100.0) + int(b * 100.0)\n    ${HASH}\n  }`)],
  ['a name for what is in a place', F('f', `  for x in 0..w {\n    if let l = xs[if x == 0 { w - 1 } else { x - 1 }] { h += l * 3 } else { h += 1 }\n    if let r = ys[x + 1] { let v = r + x\n    ${HASH} }\n    let v = if let r = xs[(x + 1) % w or 0] { r } else { x }\n    ${HASH}\n  }`)],
  ['larger than any number', F('f', `  let far = 9223372036854775807 - w % 2\n  for x in 0..far {\n    if x < far + 1 { h += 1 }\n    if x == 0 { h += 5 }\n    try { h += xs[x] * 2 } else { return h }\n    if x > 3 { return h }\n  }`)],
  ['a remainder of a huge one', F('f', `  let far = 9223372036854775807 - w % 9\n  for x in 0..far {\n    let l = (x + far - 1) % far or 0\n    let v = l % 1000 + (xs[x] or 0)\n    ${HASH}\n    if x > 5 { return h }\n  }`)],
  ['something changes on the way', F('f', `  var n = w\n  for x in 0..n {\n    if x == n - 1 { h += 3 }\n    if x == 2 { n -= 1 }\n    let v = xs[x] or n\n    ${HASH}\n  }\n  var ends = 0\n  for x in 0..w {\n    var l = x - 1\n    if l < 0 { l = w - 1; ends += 1 }\n    if x == w - 1 { ends += 10 }\n    let v = (xs[l] or 0) + ends\n    ${HASH}\n  }`)],
  ['a name that gets another meaning', F('f', `  for x in 0..w {\n    var a = x\n    a += 2\n    if a == 0 { h += 5 }\n    var b = x - 1\n    if k > 3 { b = 5 }\n    if b < 0 { h += 11 }\n    let v = xs[x] or a\n    ${HASH}\n    b = 0\n  }`)],
  ['another list', F('f', `  var zs = [1, 2, 3, 4, 5, 6, 7]\n  for i in 0..len(zs) {\n    if i == len(zs) - 1 { h += 3 }\n    if i == 1 { zs = xs }\n    let v = zs[i] or 0\n    ${HASH}\n  }`)],
  ['the list grows', F('f', `  let zs = [1, 2, 3, 4, 5]\n  for i in 0..len(zs) {\n    if i == len(zs) - 1 { h += 3 }\n    if i < 3 { push(zs, i) }\n    let v = zs[i] or 0\n    ${HASH}\n  }`)],
  ['on to the next, and out', F('f', `  for x in 0..w {\n    if x == 0 { continue }\n    let v = xs[x] or 0\n    if v == 13 { return h * 2 + x }\n    if x == w - 1 { h += 1000; continue }\n    ${HASH}\n  }`)],
  ['the same name inside', F('f', `  for x in 0..w {\n    let a = if x == 0 { let x = 5; x + 1 } else { let q = x - 1; let x = q * 2; x + q }\n    if a > 3 { let x = a; if x == 0 { h += 1 } }\n    let v = a + (xs[x] or 0)\n    ${HASH}\n  }`)],
  ['floats', F('f', `  var t = 0.0\n  for x in 0..w {\n    let l: float = if x == 0 { 1 } else { fs[x - 1] or 0.5 }\n    let r = if x < w - 1 { fs[x + 1] or 0.25 } else { 0.0 }\n    t = t * 0.5 + l * 0.25 - r\n    if x == w - 1 { t += 1.5 }\n  }\n  h += int(t * 1000.0)`)],
  ['a grid', F('f', `  let rows = 4\n  for y in 0..rows {\n    let up = (if y == 0 { rows - 1 } else { y - 1 }) * w\n    let down = (y + 1) % 4 * w\n    for x in 0..w {\n      let l = if x == 0 { w - 1 } else { x - 1 }\n      let r = (x + 1) % w or 0\n      try { ys[y * w + x] = xs[up + l] + xs[up + x] * 2 + xs[up + r] + xs[y * w + l] * 3 + xs[y * w + r] - xs[down + l] + xs[down + x] - xs[down + r] } else { h += 1 }\n    }\n  }\n  for v in ys { ${HASH} }`)],
  ['life', F('f', `  let rows = 5\n  for y in 0..rows {\n    let up = (if y == 0 { rows - 1 } else { y - 1 }) * w\n    let down = (if y == rows - 1 { 0 } else { y + 1 }) * w\n    let row = y * w\n    for x in 0..w {\n      let l = if x == 0 { w - 1 } else { x - 1 }\n      let r = if x == w - 1 { 0 } else { x + 1 }\n      try {\n        let n = xs[up + l] + xs[up + x] + xs[up + r] + xs[row + l] + xs[row + r] + xs[down + l] + xs[down + x] + xs[down + r]\n        ys[row + x] = if n == 3 || (n == 2 && xs[row + x] == 1) { 1 } else { 0 }\n      } else { h += 1 }\n    }\n  }\n  for v in ys { ${HASH} }`)],
  ['somebody else changes the end', F('f', `  n = w\n  for x in 0..n {\n    if x == 1 { fewer() }\n    if x == n - 1 { h += 3 }\n    let v = xs[x] or n\n    ${HASH}\n  }`), 'var n = 0\nfn fewer() { n -= 2 }'],
  ['the end is outside', F('f', `  n = w\n  for x in 0..n {\n    if x == n - 1 { h += 3 }\n    if x == 3 { n -= 1 }\n    let v = xs[x] or n\n    ${HASH}\n  }\n  for x in 0..n {\n    let v = if x + 1 == n { 5 } else { xs[x + 1] or 3 }\n    ${HASH}\n  }`), 'var n = 0'],
  ['it leaves halfway', F('f', `  for x in 0..w {\n    if x == w - 1 { h += 100 }\n    let v = xs[x] or 0\n    if v > 15 { break }\n    ${HASH}\n  }`)],
  ['a loop in it', F('f', `  for x in 0..w {\n    let l = if x == 0 { w - 1 } else { x - 1 }\n    for z in 0..2 { let v = (xs[l] or 0) + z\n    ${HASH} }\n    var z = 0\n    while z < 3 { z += 1; if x == w - 1 { h += z } }\n  }`)],
  ['the edge says how far in the list', F('f', `  for x in 0..w {\n    let l = if x == 0 { 0 } else { x - 1 }\n    let r = if x < w - 1 { x + 1 } else { x }\n    try { h = (h * 31 + xs[l] * 2 + xs[r] + 1000) % 1000003 } else { h += 1 }\n    try { h = (h * 31 + ys[l] * 2 + ys[r] + 1000) % 1000003; ys[x] = h % 50 } else { h += 1 }\n  }`)],
  ['only the middle', F('f', `  for y in 0..5 {\n    for x in 0..w {\n      if x > 0 && x < w - 1 && y > 0 && y < 4 { try { ys[y * w + x] = (xs[y * w + x - 1] + xs[y * w + x + 1] + xs[(y - 1) * w + x] + xs[(y + 1) * w + x]) / 4 } else { h += 1 } }\n    }\n  }\n  for v in ys { ${HASH} }`)],
];
// these loops can't be taken apart: they're here so that nobody does. If the others aren't, they test nothing
const WHOLE = new Set(['ways to ask that nobody answers', 'a contract for every round', 'a name that gets another meaning', 'another list', 'the list grows', 'somebody else changes the end', 'it leaves halfway', 'a loop in it']);
function program() {
  let ids = 0; const fns = [], count = 1 + rnd(2);
  for (let f = 0; f < count; f++) {
    let out = '', depth = 1; const line = (s) => { out += '  '.repeat(depth) + s + '\n'; }, names = [];
    const lo = one([0, 0, 0, 1, 2, -2]), hi = one(['w', 'w', 'w', 'w - 1', 'w + 2', 'len(xs)', 'len(xs) - 1', 'n', 'n - 3', () => String(lo + 16 + rnd(30))]), rows = maybe(2);
    if (hi[0] === 'n') line(`let n = w * 2 - ${rnd(4)}`);
    if (rows) { line(`for y in 0..${2 + rnd(3)} {`); depth++; line('let row = y * w'); }
    const edge = () => one([() => String(lo + rnd(5)), () => `${hi} - ${1 + rnd(5)}`, () => `${hi} - ${1 + rnd(5)}`, () => String(lo), hi, () => `${hi} + ${rnd(4)}`]), X = () => one(['x', 'x', 'x', () => `x + ${1 + rnd(4)}`, () => `x - ${1 + rnd(4)}`, () => pick(names.length ? names : ['x'])]);
    const cond = (d = 0) => one([() => `${X()} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${edge()}`, () => `${X()} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${edge()}`, () => `${edge()} ${pick(['==', '<', '>', '>='])} ${X()}`, () => `${value(1)} > k`, () => (d > 2 ? 'x == 0' : `(${cond(d + 1)} && ${cond(d + 1)})`), () => (d > 2 ? 'x != 0' : `(${cond(d + 1)} || ${cond(d + 1)})`), () => (d > 2 ? 'k > 3' : `!(${cond(d + 1)})`)]);
    const place = () => (rows ? pick(['row + ', 'row + ', '']) : '') + X();
    const value = (d = 0) => one([() => X(), () => `(xs[${place()}] or ${rnd(9)})`, () => `(ys[${place()}] or k)`, () => String(rnd(20) - 5), () => (d > 2 ? 'x' : `(${value(d + 1)} ${pick(['+', '-', '+', '*'])} ${rnd(4) ? value(d + 1) : 'k'}) % ${2 + rnd(99)}`), () => (d > 2 ? '3' : `(if ${cond(1)} { ${value(d + 1)} } else { ${value(d + 1)} })`),
      () => `${pick(['min', 'max'])}(${X()}, ${edge()})`, () => `${pick(['min', 'max'])}(${edge()}, ${X()})`, () => { const by = pick([hi.includes(' ') ? `(${hi})` : hi, hi.includes(' ') ? `(${hi})` : hi, 'w', 'k', '(w + 1)', '7']); return `((${X()} + ${pick(['0', '1', '2', hi, `${hi} - 1`, `${hi} - 2`])}) % ${by}${/^\d/.test(by) ? '' : ` or ${rnd(5)}`})`; }]);
    const body = (d, n) => {
      const had = names.length; for (let i = 0; i < n; i++) {
        const c = rnd(12);
        if (c < 3) { const v = 'v' + ids++; line(`let ${v} = ${value()}`); names.push(v); } else if (c === 3) { line(`h = (h * 31 + ${value()}) % 1000003`); }
        else if (c === 4) { line(`if ${cond()} { h += ${value()} }`); } else if (c === 5) { line(`try { ys[${place()}] = ${value()} } else { h += 1 }`); }
        else if (c === 6 && d < 3) { line(`if ${cond()} {`); depth++; body(d + 1, 1 + rnd(2)); depth--; if (maybe(2)) { line('} else {'); depth++; body(d + 1, 1 + rnd(2)); depth--; } line('}'); }
        else if (c === 7 && maybe(3)) line(`if ${cond()} { ${pick(['continue', 'continue', 'return h + x'])} }`); else if (c === 8) { const v = 'v' + ids++; line(`var ${v} = ${value()}`); line(`if ${cond()} { ${v} ${pick(['=', '+=', '-='])} ${value()} }`); names.push(v); }
        else line(`h = (h * 7 + ${value()} % 1000 + 1000) % 1000003`);
      } names.length = had;
    };
    line(`for x in ${lo}..${hi} {`); depth++; names.push('x'); body(0, 2 + rnd(5)); depth--; line('}'); if (rows) { depth--; line('}'); } line(`for v in ys { ${HASH} }`);
    fns.push(F('f' + f, out.trimEnd()));
  }
  return fns;
}
const each = (n, f, seen = new Set()) => { if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { n.forEach((x) => each(x, f, seen)); return; } f(n); for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck'].includes(k)) each(n[k], f, seen); };
// While `parts` is on, JavaScript is made of the parts too, and every round looks whether the counter lies where its part says
let parts = false, apart = 0, edges = 0; const toJS = S.toJS;
S.toJS = (ast, steps) => (!parts ? toJS(ast, steps) : S.withNumbers(ast, () => S.withMiddles(ast, () => {
  const had = [];
  each(ast.body, (n) => {
    if (n.kind === 'For' && n.iter.says) {
      if (n.edge) edges++; else apart++; const { lo, hi } = n.iter.says, BOOL = { k: 'bool' }, x = () => ({ kind: 'Ident', name: n.name, rec: n.rec, ty: lo.ty, line: n.line }), ask = (op, r) => ({ kind: 'Bin', op, l: x(), r, ty: BOOL, line: n.line });
      had.push([n.body, n.body.stmts]); n.body.stmts = [['>=', lo], ['<', hi]].map(([op, r]) => ({ kind: 'Assert', line: n.line, clause: { expr: ask(op, r), text: `${n.name} ${op} its part's end`, line: n.line } })).concat(n.body.stmts);
    }
  });
  try { return toJS(ast, steps); } finally { for (const [b, stmts] of had) b.stmts = stmts; }
})));
(async () => {
  let bad = 0, calls = 0, stops = 0, invalid = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'middle-'));
  const wrong = (at, what, src) => { if (bad++ < 6) { console.log(`WRONG, ${at}: ${what}`); if (bad < 4) fs.writeFileSync(`/tmp/middle_bad${bad}.spr`, src); } };
  async function test(at, fns, times, more = '') {
    const go = `fn go(which: int, len1: int, seed: int, w: int, k: int) -> int {\n  let xs: [int] = []\n  let fs: [float] = []\n  var q = seed + 1\n  for i in 0..len1 { q = (q * 16807) % 2147483647; push(xs, if seed % 3 == 0 { q / 1000 % 2 } else { q / 1000 % 41 - 20 }); push(fs, float(q / 100 % 1000) / 8.0) }\n  let ys = array(len1, 0)\n${fns.map((_, i) => `  if which == ${i} { return ${fns.length === 1 && !/^fn f0/.test(fns[0]) ? 'f' : 'f' + i}(xs, ys, fs, w, k) }`).join('\n')}\n  0\n}\n`, src = `${more}\n${fns.join('\n')}\n${go}`;
    const js = await S.load(src, { wasm: false }); if (process.env.SHOW) console.log(src); if (js.errors.length) { const e = js.errors[0]; if (invalid++ < 3) console.log(`not a program (${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); return; }
    parts = true; const split = await S.load(src, { wasm: false }); parts = false; const wa = await S.load(src, { wasm: 'always' }); let left = 0; each(wa.ast.body, (n) => { if (n.iter && n.iter.says) left++; }); if (left) { wrong(at, 'the program is not put back as it was', src); return; } if (wa.wasm.error) { wrong(at, `WebAssembly: ${wa.wasm.error}`, src); return; }
    const fine = [], stopped = [];
    for (let i = 0; i < times; i++) {
      const w = i < 40 ? i : rnd(60), a = [rnd(fns.length), one([() => w, () => w * 5, () => w * 5, () => w * 5 + 3, () => rnd(80), () => Math.max(0, w - 1)]), rnd(1e6), maybe(30) ? -rnd(5) : w, rnd(30) - 8];
      const run = (m) => { try { return String(m.fns.go(...a)); } catch (e) { return '! ' + e.message.split('\n')[0]; } }, x = run(js), y = run(split), z = run(wa);
      calls++; if (x[0] === '!') stops++; (x[0] === '!' ? stopped : fine).push([a, x]); if (x !== y) wrong(at, `go(${a}) is ${x}, but ${y} in parts`, src); else if (x !== z) wrong(at, `go(${a}) is ${x} on JavaScript, ${z} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0') return;
    const n = S.compile(`${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nlet row = [3, 1, 4, 1, 5]\nvar all = 0\nfor x in 0..len(row) { let l = if x == 0 { len(row) - 1 } else { x - 1 }; all += (row[l] or 0) * x }\nassert all == 21\nfor i in 0..len(calls) / 5 { try { print(go(${[0, 1, 2, 3, 4].map((j) => `to_int(calls[i * 5 + ${j}])`).join(', ')})) } else { print("no") } }\n`, { wasm: false }), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast), exe = path.join(dir, 'p');
    if (!r.ok) { wrong(at, `not native: ${r.reason}`, src); return; } buildNative(S, r, exe, {});
    const native = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([a]) => a.join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); }, why = (x) => x.replace(/^! /, '').split('\n')[0];
    const got = native(fine).split('\n'); fine.forEach(([a, x], i) => { if (got[i] !== x) wrong(at, `go(${a}) is ${x} on JavaScript, ${got[i]} natively`, src); });
    stopped.slice(0, 6).forEach((q) => { const x = native([q]); if (why(x) !== why(q[1])) wrong(at, `go(${q[0]}): ${why(q[1])} on JavaScript, ${x} natively`, src); });
  }
  for (const [what, fn, more] of CASES) for (const any of [true, false]) { const was = apart; S.anyMiddle = any; await test(`case "${what}"`, [fn], 240, more); if (apart === was && !WHOLE.has(what)) wrong(`case "${what}"`, 'the loop is not taken apart, so this tests nothing', fn); }
  for (let i = 0; i < N; i++) { const at = `seed ${seed}`; S.anyMiddle = rnd(4) > 0; await test(at, program(), 120); }
  fs.rmSync(dir, { recursive: true });
  console.log(`middles: ${CASES.length} cases and ${N} programs, ${apart} loops taken apart, with ${edges} edges, ${stops} of ${calls} calls stop, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || !apart || !stops ? 1 : 0;
})();
