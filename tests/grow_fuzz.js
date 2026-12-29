// Random programs that put more behind their texts (s += x, s = s + x, m[k] = (m[k] or "") + x) wherever a text can be: in variables,
// globals, fields, lists and maps, while others have the same text, in loops over the text itself, in arenas, and in try blocks that
// fail, stand inside each other or are left early. All backends must agree with JavaScript.
// Then LONG: for each of those places, a text of 200,000 letters made one letter at a time. Native code must do that in about the time
// and memory it takes to write them down once, not copy the whole text for every letter.
//   node tests/grow_fuzz.js [programs] [seed]        NATIVE=0 leaves native code out (and so LONG); VALGRIND=1 also checks its memory;
//   SPROUT=folder tests the compiler in another folder; ONLY=long only does LONG, and no programs only CASES and LONG
const path = require('path'), fs = require('fs'), os = require('os'), { spawnSync } = require('child_process');
const dir = process.env.SPROUT ? path.resolve(process.env.SPROUT) : path.join(__dirname, '..'), S = require(path.join(dir, 'src/load.js')), { buildNative } = require(path.join(dir, 'src/native.js'));
const N = process.env.ONLY === 'long' ? 0 : +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const native = process.env.NATIVE !== '0' && spawnSync('clang', ['--version']).status === 0, mem = process.env.VALGRIND === '1';
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (p) => rnd(100) < p;

const HEAD = `struct P { s: str, n: int, t: str }
struct Q { p: P, name: str, k: int }
enum E { None, One(s: str, n: int), Two(a: str, b: str) }
fn sum(s: str) -> int { var h = len(s); for c in s { h = (h * 31 + (code(c) or 0)) % 1000003 }; h }
fn look(s: str) -> str { if len(s) < 50 { s } else { (slice(s, 0, 20) or "") + "~" + str(len(s)) + "~" + str(sum(s)) } }
fn all(xs: [str]) -> str { var r = ""; for x in xs { r += look(x) + "|" }; r }
fn both(p: P) -> str { look(p.s) + "&" + look(p.t) + "&" + str(p.n) }
fn echo(s: str) -> str { s }
fn total(ns: [int]) -> int { var t = 0; for x in ns { t = (t * 31 + x) % 1000003 }; t }
`;
const LITS = ['""', '"a"', '"bc"', '" "', '"0123456789abcdef"', '"a text of more than sixteen bytes"', '"fifteen bytes a"', '"é"', '"😀"', '"\\u{D83D}"', '"\\u{DE00}"', '"\\0"', '"ünï"', '"xyz, and then some more"'];
const lit = () => (often(70) ? LITS[1 + rnd(5)] : pick(LITS));
let below = [], names = 0, size = 0, most = 1;
const name = (a) => a + ++names, idx = () => pick(['0', '0', '1', '2', 'n % 3', '4']), key = () => pick(['"k1"', '"k2"', '"k" + str(n % 3)', '"a longer key than most of them"']);
// c: { vars, structs, lists, plists, maps (what can be used here), globals, fails (a failure is caught), loop, fn, deep, plain }
// plain: a function that WebAssembly can run: no structs, globals, enums and arenas, and only lists and maps of its own
// cost: how many times this runs, about. most: the same for the part of the function that runs most often
const places = (c) => [...c.vars, ...c.structs.flatMap((s) => [`${s}.s`, `${s}.t`]), ...(c.globals ? ['g', 'g', 'gp.s', 'gp.t', 'gq.p.s', 'gq.name'] : [])];
const failing = (c) => pick([() => `${pick(c.lists)}[${idx()}]`, () => `${pick(c.lists)}[${idx()}]`, () => `${pick(c.maps)}[${key()}]`, ...(c.plain ? [] : [() => `${pick(c.plists)}[${idx()}].${pick(['s', 't'])}`])])();
const read = (c) => (often(70) ? pick([...places(c), ...c.lets]) : c.fails && often(50) ? failing(c) : `(${failing(c)} or ${lit()})`);
const spot = (c) => pick([...c.structs, ...(c.globals ? ['gp', 'gq.p'] : [])]);
const call = (c) => {
  const f = pick(below.filter((f) => (!f.globals || c.globals) && (f.plain || !c.plain) && c.cost * f.most < 9000)); if (!f) return null;
  most = Math.max(most, c.cost * f.most); const p = f.plain ? '' : c.fails && often(30) ? `${pick(c.plists)}[${rnd(3)}]` : spot(c), x = `${f.name}(${text(c, 0)}, ${pick(['n', 'n + 1', String(rnd(5))])}${f.plain ? '' : `, &${p}, ${pick(c.plists)}, ${pick(c.lists)}, ${pick(c.maps)}, ns`})`;
  return (f.fails || p.includes('[')) && !(c.fails && often(50)) ? `(${x} or ${lit()})` : x;
};
const yes = (c) => pick([() => `n % ${2 + rnd(3)} == ${rnd(2)}`, () => `len(${read(c)}) % ${2 + rnd(3)} == ${rnd(2)}`, () => `${read(c)} == ${read(c)}`, () => `${read(c)} < ${read(c)}`, () => `ends_with(${read(c)}, ${lit()})`, () => `trim(${read(c)}) == ${lit()}`, () => (c.count ? `${c.count} > ${rnd(6)}` : 'n > 1')])();
const text = (c, d = 2) => pick([lit, lit, lit, () => 'str(n)', () => read(c), () => read(c), () => `str(len(${read(c)}))`,
  ...(d > 0 ? [() => `${text(c, d - 1)} + ${text(c, d - 1)}`, () => `(if ${yes(c)} { ${text(c, d - 1)} } else { ${text(c, d - 1)} })`, () => `(slice(${read(c)}, 0, ${rnd(30)}) or ${lit()})`, () => pick(['trim', 'upper', 'echo', 'look'])[0] && `${pick(['trim', 'upper', 'echo', 'look'])}(${read(c)})`,
    () => `replace(${read(c)}, "a", ${lit()})`, () => call(c) || lit(), () => call(c) || lit(), () => `{ ${more(c, 0)}; ${read(c)} }`] : [])])();
const rest = (c, d) => { let s = ''; for (let i = 1 + rnd(3); i > 0; i--) s += ' + ' + (often(30) ? pick(['n', '7', '-3', 'n * 1000003', '1.5', 'true']) : text(c, d)); return s; };
// something more behind a text. Kept short enough: texts that are put behind themselves double every time
const room = (c, p, x) => (/^(\S+|\(\S+ or ""\))$/.test(p) || often(80) ? `if len(${p}) < ${pick([90, 200, 600])} { ${x} }` : x);
const put = (c, p, d) => { const e = text(c, d); return often(60) ? `${p} += ${e}` : `${p} = ${p}${rest(c, d)}`; };
function more(c, d = 2) {
  if (often(75)) { const p = pick(places(c)); return room(c, p, put(c, p, d)); }
  if (often(40)) { const m = pick(c.maps), k = key(); return room(c, `(${m}[${k}] or "")`, `${m}[${k}] = (${m}[${k}] or ${often(80) ? '""' : lit()})${rest({ ...c, fails: false }, d)}`); }
  const p = failing(c), x = room(c, `(${p} or "")`, put({ ...c, fails: true }, p, d)); return c.fails ? x : `try { ${x} } else { }`;
}
const block = (c, n = 1 + rnd(4)) => { const k = { ...c, vars: [...c.vars], lets: [...c.lets], structs: [...c.structs], deep: c.deep - 1 }, out = []; for (let i = 0; i < n; i++) out.push(step(k)); return out.join('\n'); };
const over = (c, many = 60) => { most = Math.max(most, c.cost * many); return { ...c, loop: true, cost: c.cost * many }; };
function step(c) {
  size++; const deep = c.deep > 0 && c.cost < 300 && size < 110;
  return pick([...Array(7).fill(() => more(c)), ...Array(2).fill(() => { const p = pick(places(c)); return often(80) ? `${p} = ${read(c)}` : `${p} = ${text(c)}`; }),
    () => { const x = read(c), v = name('l'); c.lets.push(v); return `let ${v} = ${x}`; }, () => { const x = read(c), v = name('v'); c.vars.push(v); return `var ${v} = ${x}`; },
    ...(c.plain ? [] : [() => { const x = `P { s: ${read(c)}, n: n, t: ${read(c)} }`, y = often(60) ? x : spot(c), v = name('p'); c.structs.push(v); return `var ${v} = ${y}`; }, () => { const a = spot(c); return `${a} = ${spot(c)}`; }]),
    () => `if len(${c.keep}) < 60 { push(${c.keep}, ${read(c)}) }`, () => `if len(${c.keep}) < 60 { push(${c.keep}, ${read(c)}) }`, () => (c.globals ? `if len(seen) < 60 { seen[${read(c)}] = n }` : more(c)), () => (c.globals ? `if has(seen, ${read(c)}) { ${more(c)} }` : more(c)),
    () => { const x = c.fails && often(60) ? failing(c) : null, y = failing(c); return x ? `${x} = ${read(c)}` : `try { ${y} = ${read({ ...c, fails: true })} } else { ${more(c)} }`; },
    () => { const p = pick(places(c)), v = name('l'); return `let ${v} = ${p}; ${more(c)}; ${p} = ${v}`; }, () => (call(c) ? `let ${name('u')} = ${call(c)}` : more(c)),
    ...(c.fails ? [() => `if ${yes(c)} { fail }`, () => `if ${yes(c)} { fail }`, () => 'let ' + name('u') + ' = ' + failing(c)] : []), ...(c.fn && c.deep < 3 ? [() => `if ${yes(c)} { return ${read(c)} }`] : []), ...(c.loop ? [() => `if ${yes(c)} { ${pick(['break', 'continue', 'continue'])} }`] : []),
    ...(deep ? [...Array(4).fill(() => `try {\n${block({ ...c, fails: true })}${often(35) ? `\nif ${yes(c)} { fail }` : ''}\n} else {\n${block(c, 1)}\n}`), () => `if ${yes(c)} {\n${block(c)}\n} else {\n${block(c, 1)}\n}`, () => { const v = name('l'), b = block({ ...c, lets: [...c.lets, v] }); return `if let ${v} = ${failing(c)} {\n${b}\n}`; },
      ...Array(2).fill(() => { const i = name('i'), k = pick([3, 9, 30, 70]); return `for ${i} in 0..${k} {\n${block({ ...over(c, k), count: i })}\n}`; }), () => { const i = name('i'), k = pick([5, 40]); return `var ${i} = 0; while ${i} < ${k}${often(30) ? ` && ${yes({ ...c, fails: false })}` : ''} {\n${i} += 1\n${block({ ...over(c, k), count: i })}\n}`; },
      // a loop that native code has two copies of, one without checks
      ...Array(2).fill(() => { const i = name('i'), k = pick(['3', '4', 'n', 'n + 1']), x = `for ${i} in 0..${k} {\nns[${i}] ${pick(['+= 1', `= ns[${i}] % 100 + 3`])}\n${block({ ...over(c, 4), count: i, fails: true })}\n}`; return c.fails ? x : `try {\n${x}\n} else { ${more(c)} }`; }),
      () => { const v = name('c'); return `for ${v} in ${read(c)} {\n${block({ ...over(c), lets: [...c.lets, v] })}\n}`; }, () => { const v = name('w'); return `for ${v} in ${often(70) ? pick(c.lists) : `split(${read(c)}, ${lit()})`} {\n${block({ ...over(c, 9), lets: [...c.lets, v] })}\n}`; },
      ...(c.plain ? [] : [() => { const v = name('q'); return `for &${v} in ${pick(c.plists)} {\n${block({ ...over(c, 4), structs: [...c.structs, v] })}\n}`; }]), () => { const v = name('k'), m = pick(c.maps); return `for ${v} in ${m} {\n${block({ ...over(c, 5), lets: [...c.lets, v] })}\n}`; },
      ...(c.plain ? [] : [() => { const a = name('l'), b = name('l'), e = name('l'); return `match ${pick([`E.One(${read(c)}, n)`, `E.Two(${read(c)}, ${read(c)})`])} { None => { }, One(${a}, ${name('l')}) => {\n${block({ ...c, lets: [...c.lets, a] }, 2)}\n}, Two(${b}, ${e}) => {\n${block({ ...c, lets: [...c.lets, b, e] }, 2)}\n} }`; }]),
      ...(c.arena || c.plain ? [] : [() => `arena {\n${block({ ...c, arena: true })}\n}`])] : [])])();
}
function program() {
  below = []; names = 0; const src = [HEAD]; size = 0;
  src.push(`var g = ${lit()}\nvar gp = P { s: ${lit()}, n: 1, t: ${lit()} }\nvar gq = Q { p: P { s: ${lit()}, n: 2, t: ${lit()} }, name: ${lit()}, k: 3 }\nlet kept: [str] = []\nlet xs: [str] = [${lit()}, ${lit()}, ${lit()}]\nlet ps = [P { s: ${lit()}, n: 4, t: ${lit()} }, P { s: ${lit()}, n: 5, t: ${lit()} }, P { s: g, n: 6, t: g }]\nlet m: map[str] = dict()\nm["k1"] = ${lit()}\nlet seen: map[int] = dict()\nlet ns = [1, 2, 3, 4]`);
  for (let k = 0; k < 5; k++) {
    size = 0; most = 1; const plain = often(k < 2 ? 70 : 20), globals = !plain && often(60), fails = often(40), c = { vars: ['u', 'v'], lets: ['a'], structs: plain ? [] : ['o', 'p'], lists: ['ys', 'ys', 'zs'], plists: plain ? [] : ['qs'], maps: ['d'], keep: 'zs', globals, fails, plain, fn: true, deep: 3, cost: 1 };
    if (globals) { c.lists.push('xs'); c.plists.push('ps'); c.maps.push('m'); if (often(50)) c.keep = 'kept'; }
    const body = Array.from({ length: 3 + rnd(5) }, () => step(c)).join('\n');
    src.push(`fn f${k}(a: str, n: int${plain ? '' : ', p: inout P, qs: [P], ys: [str], d: map[str], ns: [int]'}) -> str${fails ? ' <fails>' : ''} {\nvar u = a\nvar v = ${lit()}\n${plain ? `let ys = [${lit()}, a, ${lit()}]\nlet d: map[str] = dict()\nd["k1"] = a\nlet ns = array(n + 3, 1)\n` : `var o = P { s: a, n: n, t: ${lit()} }\n`}let zs = [a, v]\n${body}\nlook(u) + "/" + look(v) + "/" + ${plain ? '' : 'both(o) + "/" + '}all(zs)${plain ? ' + "/" + all(ys)' : ''} + str(total(ns))\n}`);
    below.push({ name: `f${k}`, globals, fails, plain, most });
  }
  src.push('fn show() { print(look(g), both(gp), both(gq.p), look(gq.name)); print(all(xs), len(kept), sum(all(kept))); for q in ps { print(both(q)) }; for k in m { print(k, look(m[k] or "?")) }; var h = 0; for k in seen { h = (h * 7 + sum(k)) % 1000003 }; print(len(seen), h, ns) }\nlet n = 2');
  const top = { vars: [], lets: [], structs: ['gp'], lists: ['xs'], plists: ['ps'], maps: ['m'], keep: 'kept', globals: true, fails: false, deep: 2, cost: 1 };
  for (let k = 0; k < 6; k++) {
    size = 60; const f = pick(below), x = `${f.name}(${pick(['g', lit(), 'gp.s'])}, ${rnd(5)}${f.plain ? '' : `, &${pick(['gp', 'gq.p'])}, ps, xs, m, ns`})`;
    src.push(often(70) ? `print(${f.fails ? `${x} or "failed"` : x})` : step(top), 'show()');
  }
  return src.join('\n');
}

// What went wrong once, or would if one of the rules were left out: name -> [outside the function, what's in it]. Each gives a text.
const LONGISH = '"a text that is long enough to grow, "';
const CASES = {
  'two halves that meet are one character': ['', `var s = ${LONGISH}; s += str(n); s += "\\u{D83D}"; s += "\\u{DE00}"; let h = "\\u{DE00}" + str(n); s += "\\u{D83D}"; s += h; let t = ${LONGISH} + str(n) + "😀😀" + str(n); str(len(s)) + " " + str(s == t) + s`],
  'a few pieces at once, the first and last of them halves': ['', `var s = ${LONGISH}; s += "\\u{D83D}"; let h = "\\u{DE00}"; let k = "\\u{D83D}"; for i in 0..n { s = s + h + str(i) + "," + k }; s += h; str(len(s)) + " " + str(s == ${LONGISH} + "😀0,😀1,😀2,😀") + s`],
  'shorter again, and then longer with other letters': ['', `let xs = [repeat("é", 1500)]; var r = ""
    try { xs[0] += repeat("é", 20) } else { }
    try { xs[0] += repeat("ab", 450); if (slice(xs[0], 2290, 2293) or "-") == "aba" { fail } } else { r += "!" }
    try { xs[0] += repeat("é123456789", 90) } else { }
    r + (slice(xs[0] or "", 2290, 2293) or "-") + str(len(xs[0] or ""))`],
  'the inner try fails first, then the outer one': ['', `let xs = [${LONGISH}]; try { xs[0] += str(n) } else { }; try { try { xs[0] += "in"; fail } else { }; xs[0] += "out"; fail } else { }; xs[0] or ""`],
  'a failure after growing in a function that is called': ['fn into(xs: [str], n: int) <fails> { xs[0] += str(n); if n > 2 { fail }; xs[0] += "." }', `let xs = [${LONGISH}]; try { xs[0] += str(n) } else { }; try { into(xs, 1); into(xs, 2); into(xs, n) } else { }; try { into(xs, 1) } else { }; xs[0] or ""`],
  'in a struct in an arena, which counts nothing': ['', `var a = ${LONGISH}; a += str(n); a += "!"; var out = ""; arena { var p = P { s: a, n: 1, t: "" }; p.s += "x"; p.s += str(n); p.s = p.s + a + "y"; out = p.s + "|" + a }; a + "|" + out`],
  'in two structs in an arena that count it once': ['', `var a = ${LONGISH}; a += str(n); var out = ""; arena { var p = P { s: a, n: 1, t: "" }; a = ""; var q = p; p.s += "x"; p.s += str(n); q.s = q.s + "y" + n; let r = q; q.s += "z"; out = p.s + "|" + q.s + "|" + r.s }; a + "|" + out`],
  'a key looked for before it grows': ['', `let m: map[int] = dict(); m[${LONGISH} + "3!?"] = 1; m[${LONGISH} + "3!?3"] = 1; var s = ${LONGISH}; s += str(n); s += "!"; let x = has(m, s); s += "?"; let y = has(m, s); s += str(n); str(x) + str(y) + str(has(m, s))`],
  // (a list written out keeps a reference of its own until the function ends, a try one to each variable that's changed in it, and a map one to its keys)
  'a list from split goes away meanwhile': ['fn swap(n: int) -> str <fails> { var xs = split("a text that is long enough to grow; b", ";"); var i = 0; xs[i] += { i += 1; xs = split("x;y", ";"); str(n) }; xs[i] }', 'swap(n) or "failed"'],
  'a map in a list goes away meanwhile': ['fn none30() -> map[str] { let m: map[str] = dict(); m }', `let ms = [none30()]; var r = ""; try { ms[0]["k"] = ${LONGISH} } else { }; try { ms[0]["k"] += { ms[0] = none30(); str(n) } } else { r = "failed " }; r + str(len(ms[0] or none30()))`],
  'a global map goes away meanwhile': ['var gm: map[str] = dict()', `gm = dict(); gm["k"] = ${LONGISH}; try { gm["k"] += { gm = dict(); str(n) } } else { }; str(len(gm))`],
  'a global key goes away meanwhile': ['var gk = ""\nlet gn: map[str] = dict()', `gn["a key that is long enough 3"] = ${LONGISH}; gk = "a key that is long enough " + str(n); try { gn[gk] += { gk = "another key, just as long " + str(n); str(n) } } else { }; var r = str(len(gn)); for q in gn { r += q + ":" + (gn[q] or "") }; r`],
  'the list goes away meanwhile': ['', `var xs = [${LONGISH} + str(n)]; try { xs[0] += { xs = ["another text, just as long as it was"]; str(n) } } else { }; xs[0] or "gone"`],
  'the list moves meanwhile': ['', `let xs = [${LONGISH}]; try { xs[0] += str(n); xs[0] += { for i in 0..200 { push(xs, str(i)) }; str(n) } } else { }; (xs[0] or "gone") + str(len(xs))`],
  'the element goes away meanwhile': ['', `let xs = ["", ${LONGISH}]; var r = ""; try { xs[1] += str(n); xs[1] += { pop(xs) or "none"; str(n) } } else { r = "failed" }; r + str(len(xs))`],
  'the map moves meanwhile': ['', `let m: map[str] = dict(); m["k"] = ${LONGISH}; try { m["k"] += str(n); m["k"] += { for i in 0..200 { m["n" + str(i)] = "x" }; str(n) } } else { }; (m["k"] or "gone") + str(len(m))`],
  'the map or its key goes away meanwhile': ['', `var m: map[str] = dict(); var k = "a key that is long enough " + str(n); m[k] = ${LONGISH}; try { m[k] += { k = "another key, just as long " + str(n); "y" }; m[${LONGISH}] = "z" } else { }; var r = ""; for q in m { r += q + ":" + (m[q] or "") + " " }; try { m[k] = "t"; m[k] += { m = dict(); str(n) } } else { r += "failed" }; r + str(len(m))`],
  'the map goes away meanwhile, and nothing can fail': ['', `var m: map[str] = dict(); m["k"] = ${LONGISH}; m["k"] = (m["k"] or "") + n; let old = m; m["k"] = (m["k"] or "") + { m = dict(); str(n) }; m["k"] = (m["k"] or "none") + { m = dict(); m["k"] = "new"; str(n) }; (old["k"] or "?") + (m["k"] or "?") + str(len(m))`],
  'the key goes away meanwhile, and nothing can fail': ['', `let m: map[str] = dict(); var k = "a key that is long enough " + str(n); m[k] = ${LONGISH}; m[k] = (m[k] or "") + { k = "another key, just as long " + str(n); str(n) }; m[k] = (m[k] or "none") + { k = "a third key, just as long as the others " + str(n); str(n) }; var r = ""; for q in m { r += q + ":" + (m[q] or "") + " " }; r`],
  'the struct is another one meanwhile': ['', `let ps = [P { s: ${LONGISH}, n: 1, t: "" }]; try { ps[0].s += str(n); ps[0].s += { ps[0] = P { s: "another one, and just as long", n: 2, t: "t" }; str(n) } } else { }; both(ps[0] or P { s: "gone", n: 0, t: "" })`],
  'from another place': ['', `var p = P { s: ${LONGISH}, n: n, t: "tee, and that is long enough too" }; var q = P { s: "queue, which is long enough as well", n: n, t: "x" }; let xs = [p.s, q.s, "a third one that is long enough"]; let ys = [q.t, p.t]
    let m: map[str] = dict(); m["a"] = p.s; m["b"] = q.s
    p.s = q.s + "1"; q.t = p.t + "2"; p.t = p.s + "3"; q.s = q.t + str(n)
    try { xs[0] = xs[1] + "4"; xs[2] = ys[1] + "5"; xs[1] = xs[1] + "6"; ys[0] = xs[2] + "7"; m["a"] = m["b"] + "8"; m["b"] = m["a"] + "9" } else { }
    p.s + p.t + q.s + q.t + join(xs, ";") + join(ys, ";") + (m["a"] or "") + (m["b"] or "")`],
  'a key that is not there yet': ['', `let m: map[str] = dict(); for i in 0..n { m["k"] = (m["k"] or ${LONGISH}) + str(i); m["e" + str(i % 2)] = (m["e" + str(i % 2)] or "") + "x" }; (m["k"] or "") + str(len(m)) + (m["e0"] or "")`],
  // (these two crashed: the first look-up left out a check that only the second could, and a try in the second copy of a loop put back a text that wasn't there yet)
  'in a loop that has two copies': ['', `let xs = array(n + 1, 1); let ys = ["a", "b", "c", "d"]; var r = ""; for i in 0..n + 2 { try { xs[i] = xs[i] + i; ys[i] = ys[i] + str(xs[i]); var s = "start of a longer text"; s += str(xs[i]); if xs[i] % 2 == 0 { fail }; r += s } else { r += "!" } }; r + join(ys, ",")`],
  'made in a try, in a loop that has two copies': ['', `let xs = [1, 2, 3, 4]; let ys = [5, 6, 7, 9]; var r = ""
    try { for i in 0..n + 1 { xs[i] = xs[i] + ys[i]; for j in 0..3 { try { var s = "start of a longer text"; s += str(xs[i] + j); s += "."; if xs[i] % 2 == 0 { fail }; r += s } else { r += "!" } } } } else { r += "?" }
    r + str(xs[3] or 0)`],
};
const cases = Object.entries(CASES).map(([what, [head, body]], i) => ({ what, src: `${head}\nfn case${i}(n: int) -> str { ${body} }` }));
const CASED = [HEAD, ...cases.map((x) => x.src), ...cases.map((x, i) => `print("${i}: " + case${i}(3))`)].join('\n');

// Texts that get long, one letter at a time: name -> [outside the function, what's in it]. Its last line gives a number.
const LONG = {
  'a variable that is looked at': ['', 'var s = ""; for i in 0..n { s += "a"; t += len(s) % 7; if s == "b" { t += 1 } }; t + len(s)'],
  'a global': ['var g0 = ""', 'g0 = ""; for i in 0..n { g0 = g0 + "a"; t += len(g0) % 7 }; t + len(g0)'],
  'a field': ['struct A0 { s: str, n: int }', 'var o = A0 { s: "", n: 0 }; for i in 0..n { o.s += "a"; o.n += len(o.s) % 7 }; o.n + len(o.s)'],
  'a field of a field': ['struct A1 { s: str }\nstruct B1 { a: A1 }\nvar g1 = B1 { a: A1 { s: "" } }', 'for i in 0..n { g1.a.s = g1.a.s + "a" + i % 10 }; len(g1.a.s)'],
  'an element': ['', 'let xs = ["", ""]; try { for i in 0..n { xs[i % 2] += "a" }; t = len(xs[0]) + len(xs[1]) } else { }; t'],
  'an element, by a number in a struct': ['struct A8 { i: int, k: int }\nstruct B8 { a: A8, s: str }', 'let xs = ["", ""]; let o = B8 { a: A8 { i: 1, k: 0 }, s: "" }; let q = A8 { i: 0, k: 2 }; let is = [1, 0]; try { for i in 0..n { xs[o.a.i] = xs[o.a.i] + "a"; xs[q.i] = xs[q.i] + "b" + i % 10; xs[is[0]] = xs[is[0]] + "c" } } else { }; t = len(xs[0] or "") + len(xs[1] or "") * 2; t'],
  'a field of an element': ['struct A2 { s: str }', 'let xs = [A2 { s: "" }]; try { for i in 0..n { xs[0].s += "a" }; t = len(xs[0].s) } else { }; t'],
  'a value in a map': ['', 'let m: map[str] = dict(); for i in 0..n { m["k"] = (m["k"] or "") + "a" }; len(m["k"] or "")'],
  'a value in a map, with +=': ['', 'let m: map[str] = dict(); m["k"] = ""; try { for i in 0..n { m["k"] += "a" } } else { }; len(m["k"] or "")'],
  'a struct that is handed over': ['struct A3 { s: str }\nfn add3(a: inout A3, i: int) { a.s += str(i % 10) }', 'var a = A3 { s: "" }; for i in 0..n { add3(&a, i) }; len(a.s)'],
  'each of a list': ['struct A4 { s: str }', 'let xs = [A4 { s: "" }, A4 { s: "b" }]; for i in 0..n { for &x in xs { x.s += "a" } }; for x in xs { t += len(x.s) }; t'],
  'a field in an arena': ['struct A7 { s: str, n: int }', 'arena { var o = A7 { s: "", n: 0 }; for i in 0..n { o.s += "a"; o.n += len(o.s) % 7 }; t = o.n + len(o.s) }; t'],
  'a variable in an arena': ['', 'arena { var s = ""; for i in 0..n { s += "a"; let u = s; t += len(u) % 7 }; t += len(s) }; t'],
  'a copy that is no longer used': ['', 'var s = ""; for i in 0..n { s += "a"; let u = s; if ends_with(u, "a") { t += 1 } }; t + len(s)'],
  'a copy, in a round that is left early': ['', 'var s = ""; for i in 0..n { s += "a"; let u = s; if i % 2 == 0 { continue }; if ends_with(u, "a") { t += 1 } }; t + len(s)'],
  'a copy in an inner loop that is left early': ['', 'var s = ""; for i in 0..n { s += "a"; for j in 0..3 { let u = s; if ends_with(u, "a") { break } } }; len(s)'],
  'a copy that is no longer used when it grows': ['', 'var s = ""; for i in 0..n { let u = s; if ends_with(u, "b") { t += 1 }; let w = u; t += len(w) % 2; s += "a" }; t + len(s)'],
  'a copy of the struct it is in': ['struct A20 { s: str, n: int }', 'var o = A20 { s: "", n: 0 }; for i in 0..n { o.s += "a"; let q = o; t += len(q.s) % 3 }; t + len(o.s)'],
  'a struct made with it': ['struct A21 { s: str, n: int }', 'var s = ""; for i in 0..n { s += "a"; if (A21 { s: s, n: i }).n % 3 == 0 { t += 1 }; let q = A21 { s: s, n: 1 }; t += len(q.s) % 3 }; t + len(s)'],
  'in a list of its own': ['', 'var s = ""; for i in 0..n { s += "a"; let xs = [s, "b"]; t += len(xs); for x in [s] { t += len(x) % 3 } }; t + len(s)'],
  'in a map of its own': ['', 'var s = ""; for i in 0..n { s += "a"; let m: map[str] = dict(); m["k"] = s; t += len(m["k"] or "") % 3 }; t + len(s)'],
  'in an enum': ['enum E22 { None, One(s: str, n: int) }', 'var s = ""; for i in 0..n { s += "a"; match E22.One(s, i) { None => { }, One(a, k) => { t += len(a) % 3 } } }; t + len(s)'],
  'given back by a function': ['fn same23(s: str) -> str { s }', 'var s = ""; for i in 0..n { s += same23("a"); let u = same23(s); t += len(u) % 3; if len(same23(s)) > n { t += 1 } }; t + len(s)'],
  'in a loop over itself': ['', 'var s = repeat("a", n / 2); for c in s { s += c; t += len(s) % 3 }; t + len(s)'],
  'something that gives the same text back': ['', 'var s = ""; for i in 0..n { s += "a"; if trim(s) == "b" { t += 1 }; t += len(trim(s)) % 3 }; t + len(s)'],
  'the same in the condition': ['', 'var s = ""; while len(trim(s)) < n { if trim(s) != "b" { s += "a" } }; len(s)'],
  'kept for the other side': ['var g5 = 0\nfn tick5(i: int) -> str { g5 += i; "a" }', 'var s = ""; for i in 0..n { s += "a"; if s + "" == tick5(i) { t += 1 }; if s < tick5(1) { t += 1 } }; t + len(s)'],
  'if let': ['', 'let m: map[str] = dict(); m["k"] = ""; for i in 0..n { if let x = m["k"] { t += len(x) % 3 }; m["k"] = (m["k"] or "") + "a" }; t + len(m["k"] or "")'],
  'a try around everything': ['', 'var s = ""; try { for i in 0..n { s += "a"; if i > n { fail } } } else { }; len(s)'],
  'a try around everything, with a field': ['struct A6 { s: str }\nvar g6 = A6 { s: "" }', 'try { for i in 0..n { g6.s += "a"; if i > n { fail } } } else { }; len(g6.s)'],
  'a try each round': ['', 'var s = ""; for i in 0..n { try { s += "a"; if i > n { fail } } else { t += 1 } }; t + len(s)'],
  'a try each round, with a global': ['var g7 = ""', 'for i in 0..n { try { g7 += "a"; if i > n { fail } } else { t += 1 } }; t + len(g7)'],
  'a try that fails every other round': ['var g8 = ""', 'var s = ""; for i in 0..n { try { s += "ab"; g8 += "cd"; if i % 2 == 0 { fail } } else { t += 1 } }; t + len(s) + len(g8)'],
  'a try inside a try': ['var g9 = ""', 'try { for i in 0..n { try { g9 += "ab"; if i % 2 == 0 { fail } } else { t += 1 }; if i > n { fail } } } else { }; t + len(g9)'],
  'a function that can fail': ['fn next10(i: int, n: int) -> str <fails> { if i % 3 == 0 { fail }; str(i % 10) }', 'var s = ""; for i in 0..n { s += next10(i, n) or "-" }; len(s)'],
  'a try with a copy in it': ['', 'var s = ""; for i in 0..n { try { s += "a"; let u = s; if ends_with(u, "b") { fail } } else { }; try { let w = s; if len(w) % 2 == 0 { fail } } else { t += 1 } }; t + len(s)'],
};
const long = Object.entries(LONG).map(([what, [head, body]], i) => ({ what, src: `${head}\nfn long${i}(n: int) -> int { var t = 0; ${body} }` }));
const longs = (n) => long.map((x) => x.src).join('\n') + '\n' + long.map((x, i) => `let t${i} = now(); let r${i} = long${i}(${n}); let d${i} = now() - t${i}; print(r${i}${n > 9999 ? `, int(d${i} * 1000.0)` : ''})`).join('\n');

(async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'grow-')), exe = path.join(at, 'x'), stats = { calls: 0, bails: 0 }; let ran = 0, wrong = 0, invalid = 0, inWeb = 0, onJs = 0, stopped = 0, left = 0, slow = 0;
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { steps: 3000000, out: (s) => L.push(s), ...o, host: { wasmStats: o.wasm === false ? {} : stats } }); if (r.errors && r.errors.length) L.push('ERRORS ' + r.errors.map((e) => `${e.line}: ${e.message}`).join(' | ')); } catch (e) { L.push(e.message); } return Buffer.from(L.join('\n').trim()).toString(); };
  const tell = (what, src, want, got) => { const x = want.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]); if (src === CASED && cases[i]) what = `${cases[i].what} (${what})`; const file = `/tmp/grow_bad${wrong}.spr`; fs.writeFileSync(file, src); if (wrong++ < 4) console.log(`WRONG ${what} (in ${file}), line ${i + 1}:\n  want ${String(x[i]).slice(0, 400)}\n  got  ${String(y[i]).slice(0, 400)}`); };
  const build = (src, o) => { const c = S.compile(src, {}); if (c.errors.length) return `${c.errors[0].line}: ${c.errors[0].message}`; const r = S.nativeReport(c.ast); if (!r.ok) return r.reason; buildNative(S, r, exe, o || {}); return null; };
  const start = (o) => (mem ? spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 100000, maxBuffer: 1e9 }) : spawnSync(exe, { encoding: 'utf8', timeout: 30000, maxBuffer: 1e9, ...o }));
  const both = (x) => (x.stdout.trim() + '\n' + x.stderr.trim()).trim();
  for (const src of [...(process.env.ONLY === 'long' ? [] : [CASED]), ...(N ? [longs(300)] : []), ...Array(N)]) {
    let p = src, js = '';
    for (let k = 0; k < (src ? 1 : 40) && (!k || js === 'ERRORS'); k++) { p = src || program(); js = await run(p, { wasm: false }); if (/^ERRORS|too many steps/i.test(js)) { invalid++; if (process.env.SHOW) { console.log(js.slice(0, 300)); fs.writeFileSync('/tmp/grow_invalid.spr', p); } js = 'ERRORS'; } }
    if (js === 'ERRORS' && src) { wrong++; console.log(`WRONG: ${src === CASED ? 'the cases' : 'the long ones'} don't compile: ${(await run(src, { wasm: false })).slice(0, 300)}`); }
    if (js === 'ERRORS') continue; if (!src) ran++;
    if (/overflow|contract|never ends/.test(js.split('\n').pop())) stopped++;
    const c = S.compile(p, { wasm: 'always' }); if (c.wasm.error) { wrong++; console.log(`WRONG: ${c.wasm.error}`); } inWeb += c.wasm.fns.length; onJs += c.wasm.skipped.length;
    for (const o of [{ wasm: 'always' }, {}]) { const got = await run(p, o); if (got !== js) { tell(JSON.stringify(o), p, js, got); break; } }
    if (!native) continue;
    let why; try { why = build(p, mem ? { portable: true, check: true } : {}); } catch (e) { tell('native doesn\'t build: ' + e.message.split('\n').slice(0, 3).join(' '), p, '-', ''); continue; }
    if (why) { left++; if (src) { wrong++; console.log(`WRONG: ${src === CASED ? 'the cases' : 'the long ones'} aren't native: ${why}`); } else if (process.env.SHOW) console.log(why); continue; }
    const x = start(), got = both(x); if (got !== js) tell(`native${x.signal ? ` (${x.signal})` : ''}`, p, js, got);
  }
  if (native && !mem) {      // how long each of them takes: about 5 ms. Copying all of the text for every letter takes a second, or more memory than this
    const src = longs(200000), why = build(src); if (why) { wrong++; console.log(`WRONG: not native: ${why}`); }
    const x = process.platform === 'linux' ? spawnSync('bash', ['-c', `ulimit -v 700000; exec ${exe}`], { encoding: 'utf8', timeout: 60000 }) : start(), L = x.stdout.trim().split('\n');
    long.forEach((k, i) => { const ms = L[i] ? +L[i].split(' ')[1] : NaN; if (!(ms < 250)) { slow++; wrong++; console.log(`SLOW: ${k.what}: ${Number.isNaN(ms) ? `it didn't finish (${x.signal || x.stderr.trim().slice(0, 100) || x.status})` : ms + ' ms'}`); } });
    if (process.env.SHOW) console.log(L.map((l, i) => `${l.split(' ')[1]} ms ${long[i].what}`).join('\n'));
  }
  fs.rmSync(at, { recursive: true, force: true });
  console.log(`growing texts: ${process.env.ONLY === 'long' ? 0 : cases.length} cases, ${ran} programs and ${long.length} long ones, ${wrong} wrong${slow ? ` (${slow} of them slow)` : ''}; ${inWeb} functions in WebAssembly and ${onJs} not, ${stopped} stopped early, ${left} not native (${invalid} generated programs weren't valid)`);
  process.exit(wrong ? 1 : 0);
})();
