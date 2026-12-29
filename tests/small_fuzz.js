// Random loops over small lists: WebAssembly and native against JavaScript. Both keep such lists in registers for as long as the loop
// runs, if they're as long as they look (small.js). Here lists are often longer or shorter than they look, or the same list has two
// names, or the call fails afterwards and all of it must be undone. Native needs clang; NATIVE=0 leaves it out, VALGRIND=1 checks its memory too.
//   node tests/small_fuzz.js [programs] [seed]        (each program holds 20 functions; SPROUT=folder tests the compiler there)
const S = require(process.env.SPROUT ? process.env.SPROUT + '/src/load.js' : '../src/load.js'), { buildNative } = require(process.env.SPROUT ? process.env.SPROUT + '/src/native.js' : '../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 20); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
let id = 0;
const num = () => pick(['0.5', '1.5', '0.25', '-0.7', '3.1', '0.1', '2.0', '-1.0', '0.0', '-0.0', '1e-3']);

// A place in a list: a number the loop can know beforehand (nearly always)
const spot = (v) => pick([() => String(rnd(v.n)), () => String(rnd(v.n)), ...v.i.flatMap((i) => [() => i, () => i, () => i, () => `(${i} + ${rnd(3)}) % n`, () => `n - 1 - ${i}`]), () => (rnd(12) ? '0' : pick(['n', 'k', String(v.n), 's']))])();
const at = (v) => `${pick(v.lists)}[${spot(v)}]`;
function F(v, d) {                 // a float
  if (d <= 0) return pick([() => at(v), () => at(v), () => at(v), () => (v.f.length ? pick(v.f) : at(v)), () => pick(['x', 't', 'u']), num, () => `float(${pick(['s', 'k', 'n', ...v.i])})`])();
  return pick([
    () => `(${F(v, d - 1)} ${pick(['+', '-', '*', '+', '-', '*', '/'])} ${F(v, d - 1)})`, () => `(${F(v, d - 1)} ${pick(['+', '-', '*'])} ${F(v, d - 1)})`, () => `(${F(v, d - 1)} ${pick(['+', '-', '*'])} ${F(v, d - 1)})`,
    () => `sqrt(${rnd(3) ? `abs(${F(v, d - 1)})` : F(v, d - 1)})`, () => `abs(${F(v, d - 1)})`, () => `-(${F(v, d - 1)})`, () => `(if ${test(v)} { ${F(v, d - 1)} } else { ${F(v, d - 1)} })`,
    () => `(${at(v)} or ${num()})`, () => `sq(${F(v, d - 1)})`, () => (rnd(4) ? F(v, 0) : `bump(${pick(v.lists)}, ${spot(v)})`), () => `dot(${pick(v.lists)}, ${pick(v.lists)}, ${rnd(4) ? 'n' : rnd(v.n + 1)})`, () => `${F(v, d - 1)} / (1.0 + abs(${F(v, 0)}))`, () => F(v, 0),
  ])();
}
const whole = (v) => pick([...v.i, ...v.i, 'n', String(rnd(5)), ...v.i.map((i) => `${i} * 2`), ...v.i.map((i) => `${i} % 2`)]);
const test = (v) => (rnd(25) ? `${whole(v)} ${pick(['<', '<=', '>', '==', '!=', '>='])} ${whole(v)}${rnd(5) ? '' : ` ${pick(['&&', '||'])} ${whole(v)} < ${whole(v)}`}` : pick([`${at(v)} > 0.5`, 's < 3', 'k > 1']));
// Something that keeps the numbers from running away, most of the time
const calm = (v, d) => (rnd(8) ? pick([() => `${F(v, d)} * 0.3`, () => `(${F(v, d)}) / (1.0 + abs(${F(v, d)}))`, () => `${F(v, d - 1)} * 0.25 + ${F(v, d - 1)} * 0.25`])() : F(v, d));
function part(v, d) {
  const r = rnd(d > 0 ? 17 : 11), l = 'v' + id++;
  if (!rnd(40)) return pick([() => `if ${v.i.length ? test(v) : `n ${pick(['==', '==', '>'])} ${v.n}`} { ${pick(['break', 'break', 'continue'])} }`, () => { const i = spot(v); return `${at(v)} = ${pick(['0.0', '-0.0'])}; ${v.lists[0]}[${i}] = ${pick(['0.0', '-0.0'])}; if n > 0 { t = 1.0 / ${v.lists[0]}[${i}] }`; }, () => `${v.lists[0]}[0] += bump(${v.lists[0]}, 0)`])();
  if (r < 4) return `${at(v)} = ${calm(v, 2)}`;
  if (r === 4 && !rnd(3)) { const x = F(v, 0), y = F(v, 0); return `${at(v)} = (${x} - ${y}) * 0.3; ${pick(['t', 'u'])} = (${y} - ${x}) * 0.3`; }
  if (r === 4) return `${at(v)} ${pick(['+=', '-=', '*='])} ${calm(v, 1)}`;
  if (r === 5) { const x = calm(v, 2); v.f.push(l); return `let ${l} = ${x}`; }
  if (r === 6) { const x = F(v, 1); v.f.push(l); v.m.push(l); return `var ${l}: float = ${x}`; }
  if (r === 7) return `${pick(['t', 'u', ...v.m, ...v.m])} ${pick(['=', '='])} ${calm(v, 2)}`;
  if (r === 8) { const i = spot(v), a = pick(v.lists), b = pick(v.lists), j = rnd(3) ? i : spot(v); return `let ${l} = ${a}[${i}]; ${a}[${i}] = ${b}[${j}]; ${b}[${j}] = ${l}`; }        // a swap
  if (r === 9) return !rnd(40) ? `total = total * 0.5 + ${F(v, 0)}` : rnd(2) ? `put(${pick(v.lists)}, ${spot(v)}, ${calm(v, 1)})` : `${at(v)} = ${at(v)}`;
  if (r === 10) return rnd(6) ? `if ${test(v)} { ${body(v, 0)} } else { ${body(v, 0)} }` : `if ${test(v)} { ${pick(v.i.length || !rnd(3) ? ['continue', 'break'] : [body(v, 0)])} }`;
  if (r === 11) { const i = 'w' + id++, w = `{ ${body({ ...v, i: [...v.i, i], f: [...v.f], m: [...v.m] }, d - 1)} }`; return `var ${i} = 0; while ${i} < ${pick(['n', '2', 'len(a)'])} ${w.slice(0, -2)}; ${i} += 1 }`.replace(/continue/g, 'break'); }
  if (r === 12) { const xs = v.lists.slice(0, 1 + rnd(3)), i = 'i' + id++, w = { ...v, i: [...v.i, i], f: [...v.f], m: [...v.m] }, e = () => pick([`${pick(xs)}[${i}]`, num(), 'x']); return `for ${i} in 0..n { ${xs.map((x) => `${x}[${i}] = ${x}[${i}] * ${num()} + ${e()} * 0.3`).join('; ')} }`; }     // the same for several lists
  const i = 'i' + id++, lo = pick(['0', '0', '0', '1', ...v.i.map((j) => `${j} + 1`), ...v.i.map((j) => `${j} + 1`)]), hi = pick(['n', 'n', 'n', 'n', 'n - 1', 'len(a)', String(1 + rnd(v.n))]);
  return `for ${i} in ${lo}..${hi} { ${body({ ...v, i: [...v.i, i], f: [...v.f], m: [...v.m] }, d - 1)} }`;
}
const body = (v, d) => { const w = { ...v, f: [...v.f], m: [...v.m] }; return Array.from({ length: 1 + rnd(d > 0 ? 4 : 3) }, () => part(w, d)).join('; '); };
const LISTS = ['a', 'b', 'c'];
const list = (n) => `[${Array.from({ length: n }, () => pick(['1.5', '0.25', '3.1', '-2.7', '0.1', '9.0', '1e-3', '10.3', '-0.0'])).join(', ')}]`;
function fn(k) {
  const n = 1 + rnd(5), v = { n, i: [], f: [], m: [], lists: LISTS.slice(0, 1 + rnd(3)) }, size = pick(['let n = len(a)', `let n = ${n}`, 'let n = m']);
  const loop = `for s in ${pick(['0', '0', '0', '2', 'k'])}..${pick(['steps', 'steps', 'steps', 'steps - 1'])} { ${body(v, 2)} }`;
  const names = rnd(4) ? LISTS : LISTS.map(() => pick(LISTS)), wrong = rnd(3) ? '' : pick([`push(a, 0.7)`, `push(${pick(LISTS)}, 0.7)`, `let gone = pop(${pick(LISTS)})`, 'a = [2.5]']), fails = !rnd(3), big = n > 1 && !rnd(6) && size.includes('m') ? 40 : 0;
  const all = !rnd(4) ? `try { ${loop}; if steps % 3 == 2 { fail } } else { t -= 1.0 }` : loop;
  const f = `fn f${k}(a: [float], b: [float], c: [float], x: float, m: int, k: int, steps: int) -> float <fails> {\n  var t = 0.5\n  var u = 1.25\n  ${size}\n  ${all}\n  ${fails ? 'if steps % 3 == 1 { fail }\n  ' : ''}t + u * 3.0\n}\n`;
  const show = LISTS.map((l) => `print(${l})`).join('; '), call = `f${k}(${names.join(', ')}, ${num()} * 1.0, ${n}, ${rnd(5) - 1}, q)`;
  // (h: so that a call that fails, and what's undone, are both in WebAssembly)
  return f + `fn h${k}(a: [float], b: [float], c: [float], q: int) -> float <fails> { let r = ${rnd(2) ? call : `(${call} or -3.0)`}; a[0] = a[0] * 0.5; r }\n`
    + `fn g${k}(q: int) -> float <fails> {\n  ${LISTS.map((l) => `var ${l} = ${big && rnd(3) ? `array(40, ${num()})` : list(n)}`).join('\n  ')}\n  ${wrong}\n  let r = h${k}(a, b, c, q)\n  ${show}\n  r\n}\n`
    + `for q in 0..5 { print(${k}, q, g${k}(q) or -77.0) }\nprint(${k}, g${k}(${pick([1024, 1025, 1026, 2050])}) or -77.0)`;
}
const HELP = `var total = 0.5\nfn bump(v: [float], i: int) -> float <fails> { v[i] = v[i] * 0.5 + 0.1; v[i] }\nfn sq(x: float) -> float { x * x }\nfn put(v: [float], i: int, x: float) <fails> { v[i] = x }\nfn dot(p: [float], q: [float], n: int) -> float <fails> {\n  var t = 0.0\n  for i in 0..n { t += p[i] * q[i] }\n  t\n}\n`;
(async () => {
  let bad = 0, small = 0, dropped = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-small-')), native = process.env.NATIVE !== '0';
  const wrong = (name, how, want, got, src) => {
    if (bad++ < 3) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`${name}: ${how} differs at line ${i + 1}\n  js   ${String(a[i]).slice(0, 300)}\n  ${how} ${String(b[i]).slice(0, 300)}`); }
    if (process.env.SAVE) fs.writeFileSync(path.join(process.env.SAVE, `small${bad}.spr`), src);
  };
  for (let i = 0; i < N; i++) {
    const ok = Array.from({ length: 20 }, (_, k) => fn(k)).filter((u) => { const e = S.compile(HELP + u, { official: true }).errors; if (e.length && process.env.WHY) console.log(e[0].message, u); dropped += e.length > 0; return !e.length; });
    const src = `${HELP}${ok.join('\n')}\nprint(total)`, go = async (o) => { const L = []; let end = ''; try { const r = await S.run(src, { official: true, out: (x) => L.push(x), ...o }); if (r.wasm && o.wasm === 'always') { small += r.wasm.small || 0; if (r.wasm.error) end = 'the generator failed: ' + r.wasm.error; } } catch (e) { end = e.message; } return L.join('\n') + '|' + end; };
    const want = await go({ wasm: false });
    for (const [how, o] of [['WebAssembly', { wasm: 'always' }], ['mixed', {}]]) { const got = await go(o); if (got !== want) wrong(`program ${i}`, how, want, got, src); }
    if (native) {
      const c = S.compile(src, { official: true }), r = S.nativeReport(c.ast), exe = path.join(dir, 'p' + i); if (!r.ok) { wrong(`program ${i}`, 'native', '', 'not native: ' + r.reason, src); continue; }
      const vg = !!process.env.VALGRIND; buildNative(S, r, exe, { portable: vg || i % 2 === 1, check: vg });       // (valgrind can't run the newest instructions)
      const p = cp.spawnSync(...(vg ? ['valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe]] : [exe, []]), { encoding: 'utf8', maxBuffer: 1 << 28 }); fs.unlinkSync(exe);
      const got = p.stdout.replace(/\n$/, '') + '|' + (p.status ? `status ${p.status} ${p.stderr.slice(0, 300)}` : ''); if (got !== want) wrong(`program ${i}`, 'native', want, got, src);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`small: ${N} programs, ${small} loops kept their lists in registers (${dropped} functions didn't compile), ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
