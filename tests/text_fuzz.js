// Random programs on strings, lists and structs with strings in them, and maps a function keeps to itself:
// WebAssembly has its own strings and maps for those (src/text.js), and loops there give back the memory a
// round took. JavaScript must agree, and so must native code.
//   node tests/text_fuzz.js [programs] [seed]        NATIVE=0 leaves native out
//   STRESS=1: long strings from 12 letters on, so that joining is put off nearly every time
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const real = fs.readFileSync;
if (process.env.STRESS) fs.readFileSync = (p, ...a) => { const s = real(p, ...a); return String(p).endsWith('text.js') ? s.replace('JOIN = 256', 'JOIN = 12').replace('i32(JOIN - 24)', 'i32(1)') : s; };
const S = require(process.env.SPROUT || '../src/load.js'); fs.readFileSync = real;
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => pick(a)();
let fresh = 0, inLoop = 0, inTry = false, clean = false, names = [];
// A loop gives memory back only if it puts no string or list in a variable from outside, so half of them don't.
const OUTER = /(^|[^\w.])(s|u|xs|m|w|p|p\.name|p\.tags) (\+)?= |swap\(/;
const may = (s) => (inTry || rnd(12) === 0 ? s : `try { ${s} } else { t += 1 }`);   // something that can fail: hardly ever outside a try, or the program would show nothing
const LIT = ['""', '"\\0"', '"a"', '"b"', '"ab"', '"é"', '"😀"', '"key"', '"the quick brown fox"', '"\\n"', '"0"', '"-12"', '"1.5"', '" x "'];
const num = () => one([() => 't', () => 'i0', () => String(rnd(12)), () => `len(${str(0)})`, () => 'len(xs)', () => `len(${pick(['m', 'w'])})`, () => 'p.n', () => 't * 1000003', () => `-${rnd(200)}`, () => '(m["a"] or 3)', () => `(find(${str(0)}, ${str(0)}) or -1)`, () => `(code(${str(0)}) or 7)`, () => `(to_int(${str(0)}) or 9)`]);
const atom = () => one([() => pick(LIT), () => pick(LIT), () => 's', () => 'u', () => 'p.name', () => `str(${num()})`, () => `(xs[${idx()}] or ${pick(LIT)})`, () => `(p.tags[${idx()}] or s)`, () => `(w[${pick(['s', '"a"', '"b"', 'u'])}] or "none")`, () => (names.length ? pick(names) : 'u')]);
const idx = () => pick(['0', '1', 't % 3', 'i0', 'len(xs) - 1', '2']);
function str(d = 2) {
  if (!d) return atom();
  return one([atom, atom, () => `(${str(d - 1)} + ${str(d - 1)})`, () => `(${str(d - 1)} + str(${num()}))`, () => `(${str(d - 1)} + str(${num()}) + ${str(d - 1)})`, () => `(str(${num()}) + ":" + ${str(d - 1)} + str(${cond(0)}))`,
    () => `(slice(${str(d - 1)}, ${pick(['0', '1', 't % 4'])}, ${pick(['2', '1', 't % 5', '3'])}) or "cut")`, () => `(${str(d - 1)}[${idx()}] or "no")`, () => `upper(${str(d - 1)})`, () => `lower(${str(0)})`, () => `trim(${str(0)})`, () => `replace(${str(d - 1)}, ${pick(['"a"', '"k"', 'u'])}, ${str(0)})`,
    () => `repeat(${str(0)}, ${rnd(4)})`, () => `char(${pick(['65 + t % 26', '233', '128512', '97'])})`, () => `(risky(${str(d - 1)}) or ${str(0)})`, () => `join(${pick(['xs', 'p.tags'])}, ${pick(LIT)})`, () => `mk(${str(0)}).name`, () => `str(float(${num()}) / 4.0)`]);
}
const cond = (d = 1) => one([() => `${str(d)} == ${str(d)}`, () => `${str(d)} != ${pick(LIT)}`, () => `${str(d)} < ${str(d)}`, () => `${str(d)} >= ${str(0)}`, () => `t % 3 == 0`, () => `has(m, ${str(d)})`, () => `starts_with(${str(d)}, ${str(0)})`, () => `ends_with(${str(d)}, ${str(0)})`, () => `(p.name[0] or "") == "a"`, () => `len(xs) > 4`]);
const key = () => pick(['s', 'u', '"a"', '"k" + str(i0 % 5)', 'p.name', '"a" + s', '""']);
const keep = (v, e) => `${v} = cap(${e})`;
function act(d) { let r; do r = act1(d); while (clean && OUTER.test(r)); return r; }
function act1(d) {
  return one([
    () => may(pick([`t = (t + code(${str()})) % 1009`, `t = to_int(${str(0)}) % 1009`, `s = slice(${str()}, 1, ${rnd(5)})`, `u = ${str(1)}[${idx()}]`, `t = t + find(${str()}, ${pick(LIT)})`])),
    () => keep('s', str()), () => keep('s', str()), () => keep('u', str()), () => keep('s', `s + ${atom()}`), () => `s += ${pick(LIT)}`, () => `if len(xs) < 60 { push(xs, cap(${str()})) }`, () => `if len(xs) < 60 { push(xs, s) }`, () => may(`xs[${idx()}] = cap(${str()})`),
    () => `m[${key()}] = ${num()} % 1000`, () => { const k = pick(['s', 'u', '"a"']); return `m[${k}] = (m[${k}] or 0) + 1`; }, () => { const k = pick(['s', 'u']); return `m[${k}] = (m[${k}] or t) * 2 % 1009 + (m[${key()}] or 1)`; }, () => may(`m[${key()}] += ${rnd(9)}`), () => { const k = pick(['s', 'u', '"a"']); return `m[${k}] = if ${cond(0)} { ${pick([`remove(m, ${k})`, `m[${key()}] = 5`, `m[${k}] = 8`, `m["n" + str(t)] = 1`])}; (m[${k}] or 2) + 1 } else { (m[${k}] or 0) + (m[${key()}] or 1) }`; },
    () => keep('u', `(w[${key()}] or "-") + "w"`), () => `w[${key()}] = cap(${str()})`, () => may(`w[${key()}] += "+"`) + `; if len(w[u] or "") > 500 { w[u] = "" }`, () => `remove(${pick(['m', 'w'])}, ${key()})`, () => { const k = pick(['s', 'u', '"a"', '"z" + str(t)']); return `try { ${pick([`m[${k}] = 1`, `remove(m, ${k})`, `for j in 0..7 { m["g" + str(j)] = j }`])}; if t % 3 > 0 { fail } } else { t += 1 }\nif has(m, ${pick([k, '"g3"'])}) { t += 5 }`; }, () => `for k in m { ${pick(['remove(m, k)', 'remove(m, "a")', 't += 1'])}; if len(m) < 30 { m[cap(k) + "+" + str(t % 9)] = t; m["h" + str(t)] = 1 } else { break }; t = (t * 3 + 1) % 1009 }`, () => `p.name = cap(${str(1)})`, () => `p = mk(${str(1)})`, () => `if len(p.tags) < 40 { push(p.tags, cap(${str(1)})) }`,
    () => `note(p, ${str(1)})`, () => `swap(&p, ${str(1)})`, () => `t = (t * 7 + ${num()} % 1000) % 1009`, () => `t = (t + tally(${str(1)})) % 1009`, () => `p.tags = split(${str(1)}, ${pick(['"a"', '" "', '","', 's'])}); if len(p.tags) > 40 { p.tags = [] }`, () => `sort(xs)`, () => `xs = keys(${pick(['m', 'w'])})`, () => `xs = values(w)`, () => `m = dict()`,
    () => (inTry ? `if ${cond()} { fail }` : keep('s', str())), ...(inLoop ? [() => `if ${cond()} { ${pick(['break', 'continue'])} }`, () => (rnd(6) ? `t += 3` : `if ${cond(0)} { return s + u }`)] : []),
    ...(d ? [() => `if ${cond()} { ${acts(d - 1)} } else { ${acts(d - 1)} }`, () => `try { ${tryActs(d - 1)} } else { ${acts(d - 1)} }`, () => `try { ${tryActs(d - 1)} } else { t += 2 }`, () => loop(d), () => loop(d), () => loop(d), () => { const v = 'v' + fresh++; const e = str(); names.push(v); const r = `let ${v} = ${e}\n${acts(d - 1)}`; names.pop(); return `if true { ${r} }`; }] : []),
  ]);
}
const acts = (d) => { const n = names.length, r = Array.from({ length: 1 + rnd(3) }, () => act(d)).join('\n'); names.length = n; return r; };
const tryActs = (d) => { const was = inTry; inTry = true; const r = acts(d) + (rnd(3) ? `\nif ${pick(['t % 2 == 0', 't % 3 > 0', 'true'])} { fail }` : ''); inTry = was; return r; };
function loop(d) {
  const v = 'c' + fresh++, w = 'k' + fresh++, was = clean; inLoop++; if (rnd(2)) clean = true;
  const body = (x) => { if (x) names.push(x); const r = acts(d - 1); if (x) names.pop(); return r; };
  const r = one([
    () => `for ${v} in 0..${1 + rnd(6)} { ${body()} }`, () => `for ${v} in slice(s, 0, 7) or s { ${body(v)} }`, () => `${rnd(2) ? 'm["q" + str(t)] = 1; m["r"] = 2; w["r" + str(t % 5)] = u\n' : ''}for ${v} in ${pick(['m', 'w'])} { t += 1; if len(m) + len(w) > 40 { break }; ${body(v)} }`,
    () => `for ${v} in ${pick(['p.tags', 'xs', 'keys(m)', 'split(s, "a")', '["x", u, s]'])} { if len(${v}) > 90 { break }; ${body(v)} }`,
    () => `var ${w} = ${1 + rnd(6)}\nwhile ${w} > 0${rnd(2) ? ` and len(s + str(${w})) < 90` : ''} { ${w} -= 1; ${body()} }`,
  ]);
  inLoop--; clean = was; return r;
}
const program = () => { fresh = 0; names = []; inLoop = 0; inTry = clean = false; return `struct P { name: str, tags: [str], n: int }
fn cap(s: str) -> str { if len(s) > 300 { slice(s, 0, 9) or "" } else { s } }   # (or strings double without end)
fn mk(s0: str) -> P { let s = cap(s0); P { name: s + "'", tags: [s, "t", str(len(s))], n: len(s) } }
fn risky(s: str) -> str <fails> { if len(s) % 3 == 1 { fail }; s + "?" }
fn note(p: P, s: str) { if len(p.tags) < 40 { push(p.tags, cap(s) + "n") } }
fn swap(p: inout P, s: str) { p.name = cap(s) + "s"; p.n += 1 }
fn tally(s: str) -> int { var m: map[int] = dict(); var t = 0; for c in s { m[c] = (m[c] or 0) + 1 }; for k in m { t = t * 3 % 1000 + (m[k] or 0) }; t }
fn show(p: P) -> str { p.name + "/" + join(p.tags, ",") + "/" + str(p.n) }
fn go(xs0: [str], n: int) -> str <fails> {
  var xs = xs0
  var m: map[int] = dict()
  var w: map[str] = dict()
  var s = "a"
  var u = "start"
  var t = n
  var p = mk("p")
  for i0 in 0..${pick([1, 3, 8, 20])} {
    ${(inLoop = 1, Array.from({ length: 2 + rnd(5) }, () => act(2)).join('\n'))}
  }
  var out = s + "|" + u + "|" + str(t) + "|" + show(p) + "|" + join(xs, ";")
  for k in m { out = out + k + "=" + str(m[k] or 0) + " " }
  for k in w { out = out + k + "=" + (w[k] or "") + " " }
  out
}
for i in 0..6 { let xs = ["one", "a", "zz"]; print(go(xs, i) or "failed"); print(xs) }`; };
(async () => {
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => L.push(s), ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP' + (/internal|undefined|wasm|memory access/i.test(e.message || e) ? e.stack || e : '')); } return L.join('\n').trim(); };
  let ran = 0, bad = 0, invalid = 0, inWasm = 0, why = {}, not = {}; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-'));
  while (ran < N && bad < 6) {
    const src = program(), js = await run(src, { wasm: false });
    if (js === null) { const e = S.compile(src).errors[0].message; why[e] = (why[e] || 0) + 1; if (++invalid > 40 * N) { console.log(why); process.exit(1); } continue; }
    const c = S.compile(src, { wasm: 'always' }).wasm; if (c.error) { bad++; console.log(c.error); }
    ran++; const got = { WebAssembly: await run(src, { wasm: 'always' }), ...(ran % 3 ? {} : { mixed: await run(src, {}), 'JavaScript strings': await run(src, { wasm: 'always', wasmText: false }) }) };
    if (c.fns.includes('go')) inWasm++; else { const r = (c.skipped.find((s) => s.name === 'go') || {}).reason; not[r] = (not[r] || 0) + 1; }
    if (process.env.NATIVE !== '0' && ran % 4 === 0 && !js.includes('STOP')) {
      const f = path.join(dir, 'p.sp'); fs.writeFileSync(f, src);
      const c = spawnSync('node', [path.join(__dirname, '../bin/sprout'), 'build', f, '-o', path.join(dir, 'p')], { encoding: 'utf8' });
      got.native = c.status ? 'NO BUILD ' + c.stdout + c.stderr : spawnSync(path.join(dir, 'p'), { encoding: 'utf8' }).stdout.trim();
    }
    for (const k in got) if (got[k] !== js) { if (bad++ < 2) { const x = js.split('\n'), y = got[k].split('\n'), i = Math.max(0, x.findIndex((l, j) => l !== y[j])); if (process.env.SAVE) fs.writeFileSync(process.env.SAVE, src); console.log(`WRONG ${k} (program ${ran})\n${src}\nline ${i + 1}: JavaScript ${x[i]}\n${k} ${y.slice(i, i + 6).join('\n')}`); } }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`text: ${ran} programs, ${bad} wrong; ${inWasm} ran in WebAssembly (${invalid} generated programs weren't valid)`); if (process.env.SHOW) console.log(why, not);
  process.exit(bad ? 1 : 0);
})();
