// Random expressions and assignments whose parts change what the other parts are reading: calls that
// grow, empty or replace the very array, map, struct or string next to them. JavaScript, WebAssembly
// and native must agree on the order things happen in, and native must never touch freed memory.
//   node tests/order_fuzz.js [programs] [seed]        VALGRIND=1 also checks every memory access
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 30); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const HEAD = `struct P { xs: [int], name: str, n: int }
var a = [1, 2, 3]
var s = "s" + str(0)
var g = [[1, 2], [3]]
var w = ["w" + str(0), "w" + str(1)]
var m: map[str] = dict()
var mi: map[int] = dict()
var p = P { xs: [1, 2], name: "p" + str(0), n: 1 }
var ps = [P { xs: [1], name: "q" + str(0), n: 1 }]
fn reset() {
  a = [1, 2, 3]; s = "s" + str(0); g = [[1, 2], [3]]; w = ["w" + str(0), "w" + str(1)]
  m = dict(); m["k" + str(0)] = "v" + str(0); mi = dict(); mi["k"] = 1
  p = P { xs: [1, 2], name: "p" + str(0), n: 1 }; ps = [P { xs: [1], name: "q" + str(0), n: 1 }]
}
fn show() { print(a, s, g, w, m, mi); print(p.xs, p.name, p.n, len(ps)); for q in ps { print(q.xs, q.name, q.n) } }
`;
const small = () => pick(['0', '0', '0', '1', '1', '2']);
const change = (d) => pick([
  () => `for i in 0..${pick([3, 40])} { push(a, i) }`, () => `for i in 0..20 { push(g, [i]) }`, () => `for i in 0..20 { push(w, str(i)) }`,
  () => `if let x = pop(a) { }`, () => `while len(a) > ${rnd(2)} { if let x = pop(a) { } }`, () => `while len(w) > 0 { if let x = pop(w) { } }`,
  () => `a = [${rnd(9)}]`, () => `s = "t" + str(${rnd(99)})`, () => `s += "u" + str(${rnd(9)})`, () => `g = [[${rnd(9)}]]`, () => `try { g[0] = [${rnd(9)}, 5] } else { }`, () => `w = ["n" + str(${rnd(9)})]`,
  () => `try { w[0] = "e" + str(${rnd(9)}) } else { }`, () => `m = dict()`, () => `for i in 0..30 { m["z" + str(i)] = str(i) }`, () => `m["k0"] = "c" + str(${rnd(9)})`, () => `for i in 0..30 { mi["z" + str(i)] = i }`,
  () => `p.xs = [${rnd(9)}]`, () => `p.name = "r" + str(${rnd(9)})`, () => `p = P { xs: [7], name: "f" + str(${rnd(9)}), n: 2 }`, () => `ps = [P { xs: [8], name: "h" + str(${rnd(9)}), n: 3 }]`, () => `try { ps[0].name = "i" + str(${rnd(9)}) } else { }`,
])();
const F = 6;
const int = (d) => (d <= 0 ? pick([String(rnd(9)), 'p.n', 'len(a)']) : pick([() => `ci${rnd(F)}()`, () => `ci${rnd(F)}()`, () => `a[${ix(d - 1)}]`, () => `(${int(d - 1)} + ${int(d - 1)})`, () => `len(${str(d - 1)})`, () => `g[${ix(d - 1)}][${ix(d - 1)}]`,
  () => `{ ${change()}; ${int(d - 1)} }`, () => `ps[${ix(d - 1)}].n`, () => `len(${arr(d - 1)})`, () => `takes(${str(d - 1)}, ${int(d - 1)}, ${arr(d - 1)})`, () => `(if ${str(d - 1)} == ${str(d - 1)} { 1 } else { 2 })`, () => `mi["k"]`])());
const ix = (d) => (d > 0 && rnd(3) === 0 ? `(ci${rnd(F)}() % 2)` : small());
const str = (d) => (d <= 0 ? pick(['s', 'p.name', '"lit"', 'w[0]', 'm["k0"]']) : pick([() => `cs${rnd(F)}()`, () => `cs${rnd(F)}()`, () => `(${str(d - 1)} + ${str(d - 1)})`, () => `w[${ix(d - 1)}]`, () => `ps[${ix(d - 1)}].name`, () => `str(${int(d - 1)})`, () => `join(${str(d - 1)}, ${str(d - 1)}, ${int(d - 1)})`,
  () => `{ ${change()}; ${str(d - 1)} }`, () => `m["k" + str(${rnd(2)})]`, () => 's', () => `replace(${str(d - 1)}, "s", ${str(d - 1)})`])());
const arr = (d) => (d <= 0 ? pick(['a', 'g[0]', 'p.xs']) : pick([() => 'a', () => `g[${ix(d - 1)}]`, () => `ps[${ix(d - 1)}].xs`, () => `[${int(d - 1)}, ${int(d - 1)}]`, () => `{ ${change()}; ${arr(d - 1)} }`, () => `ca${rnd(F)}()`])());
const act = () => pick([
  () => `a[${ix(2)}] ${pick(['=', '+=', '-='])} ${int(2)}`, () => `g[${ix(2)}][${ix(2)}] ${pick(['=', '+='])} ${int(2)}`, () => `g[${ix(2)}] = ${arr(2)}`, () => `w[${ix(2)}] ${pick(['=', '+='])} ${str(2)}`, () => `s ${pick(['=', '+='])} ${str(2)}`, () => `s = s + ${str(2)} + ${str(1)}`,
  () => `m["k" + str(${ix(1)})] ${pick(['=', '+='])} ${str(2)}`, () => `mi["k"] ${pick(['=', '+='])} ${int(2)}`, () => `p.name ${pick(['=', '+='])} ${str(2)}`, () => `p.n ${pick(['=', '+='])} ${int(2)}`, () => `p.xs[${ix(1)}] ${pick(['=', '+='])} ${int(2)}`,
  () => `ps[${ix(1)}].name ${pick(['=', '+='])} ${str(2)}`, () => `ps[${ix(1)}].xs = ${arr(2)}`, () => `print([${str(2)}, ${str(2)}, ${str(2)}])`, () => `print(${str(2)}, ${arr(2)}, ${int(2)})`, () => `push(g, ${arr(2)})`, () => `push(w, ${str(2)})`,
  () => `let q = P { xs: ${arr(2)}, name: ${str(2)}, n: ${int(2)} }; print(q.xs, q.name, q.n)`, () => `var l = ${str(1)}; l += ${str(2)}; print(l)`,
  ...Array(3).fill(() => `for i in ${pick([() => 'len(a) - 1', () => 'len(g) - 1', () => 'len(s)', () => 'p.n', () => `a[${ix(1)}]`, () => int(2)])()}..${pick([() => `{ ${change()}; ${int(1)} + ${rnd(9)} }`, () => int(2)])()} { if i > 9 { break }; print(i) }`),
])();
function program() {
  const parts = [HEAD], C = () => Array.from({ length: 1 + rnd(2) }, change).join('; ');
  parts.push('fn takes(x: str, y: int, z: [int]) -> int { ' + C() + '; len(x) + y + len(z) }', 'fn join(x: str, y: str, z: int) -> str { ' + C() + '; x + y + str(z) }');
  for (let i = 0; i < F; i++) parts.push(`fn ci${i}() -> int { ${C()}; ${rnd(9)} }`, `fn cs${i}() -> str { ${C()}; "c" + str(${rnd(99)}) }`, `fn ca${i}() -> [int] { ${C()}; ${pick(['[4, 5]', 'a'])} }`);
  for (let i = 0; i < 25; i++) parts.push(`fn t${i}() <fails> { ${act()}; ${act()}; if ${rnd(4)} == 0 { fail } }\nreset()\ntry { t${i}() } else { print("undone") }\nshow()`);
  return parts;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-')), exe = path.join(dir, 'p'); let done = 0, bad = 0, steps = 0, undone = 0, dropped = 0;
  const run = async (src, o) => { const L = []; let stop = ''; try { await S.run(src, { official: true, out: (x) => L.push(x), ...o }); } catch (e) { stop = e.message; } return (L.join('\n').trim() + '|' + stop).trim(); };
  while (done < N) {
    const parts = program(), head = parts.slice(0, 3 + 3 * F).join('\n');
    if (S.compile(head, { official: true }).errors.length) { console.log(S.compile(head, { official: true }).errors[0].message); process.exit(1); }
    const kept = parts.slice(3 + 3 * F).filter((x) => { const ok = !S.compile(head + '\n' + x, { official: true }).errors.length; dropped += !ok; return ok; });
    const src = [head, ...kept].join('\n'), c = S.compile(src, { official: true }), rep = S.nativeReport(c.ast);
    if (!rep.ok) { console.log('not native: ' + rep.reason); process.exit(1); }
    buildNative(S, rep, exe, { portable: !!process.env.VALGRIND, check: !!process.env.VALGRIND });
    const x = process.env.VALGRIND ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8' }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 });
    const js = await run(src, { wasm: false }), all = { mixed: await run(src, {}), 'all-wasm': await run(src, { wasm: 'always' }), native: x.stdout.trim() + '|' + x.stderr.trim() };
    done++; steps += kept.length; undone += (js.match(/undone/g) || []).length;
    for (const k in all) if (all[k] !== js) { bad++; if (bad < 4) { const a = js.split('\n'), b = all[k].split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH (${k}) at line ${i + 1}:\n js     ${a[i]}\n ${k} ${b[i]} (exit ${x.status})`); fs.writeFileSync(`/tmp/order_bad${bad}.spr`, src); } }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`order: ${done} programs, ${steps} steps (${undone} failed and rolled back, ${dropped} didn't compile), ${bad} disagreements`);
  process.exit(bad ? 1 : 0);
})();
