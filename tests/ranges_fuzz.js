// Random programs on whole numbers. Every value a variable gets must lie in the range that ranges.js gives it, and leaving out
// checks and dividing the cheap way (see `divide` in wasm.js and llvm.js) must not change an answer, or miss a number that doesn't fit.
//   node tests/ranges_fuzz.js [programs] [seed]        NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; };
// numbers where something changes: by powers of two, by what fits in 32 bits or in a double, and a few that do nothing special
const POWER = () => 2 ** pick([1, 2, 3, 5, 7, 8, 13, 16, 17, 19, 30, 31, 32, 33, 40, 48, 49, 50, 51, 52]);
const CLOSE = () => Math.max(1, POWER() + pick([-1, -1, 0, 1])), BY = () => one([CLOSE, CLOSE, CLOSE, CLOSE, () => Math.max(5, POWER() + pick([-3, -1, 1, 3])), '1', '2', '3', '7', '10', '97', '1000', '65535', '16807', '1000003', '1000000007', '2147483647', '9007199254740991']);
const num = () => one([() => String(rnd(10)), () => String(rnd(300)), () => String(-rnd(300)), () => String(BY()), () => '-' + BY()]);
let made = 0, depth = 0;
function body(k) {
  const vars = [], fixed = ['a', 'b'], me = (x) => `@${x}@`, name = (w) => `${w}${made++}`;
  const v = () => pick([...vars, ...vars, ...fixed]);
  const little = () => `(${E(1)} % ${BY()})`;                       // an expression that's likely to stay small
  const under = () => `(${E(0)} & 2147483647)`;                      // below 2^31, and what it takes to leave 64 bits
  const more = () => one([under, () => `max(${pick(['a', 'b'])}, 0)`, () => `(${E(0)} & ${1 + rnd(300)})`, () => `max(${E(1)}, 0)`, () => `max(${E(0)}, ${rnd(3)})`, () => `(${E(0)} & ${pick([1, 7, 255, 65535, 2147483647])})`, () => `(max(${E(0)}, 0) % ${BY()})`, () => `min(max(${E(0)}, 0), ${BY()})`, () => `((${E(0)} & 2147483647) * ${pick([1, 2, 3, 5, 8, 4096])})`, 'len(xs)']);   // at least 0
  const tilt = () => `(${E(0)} % ${pick([7, 10, 97, BY()])} ${pick(['-', '+'])} ${pick([5, 50, 90, BY()])})`;        // further on one side of 0 than on the other
  const edge = () => { const c = Number(BY()), k = pick([2, 2, 3, 4, 5, 8, 13]); if (!rnd(3)) return `((${E(0)} & ${4 ** k - 1}) % ${2 ** k - 1})`; return `(min(max(${E(0)}, 0), ${Math.min(c + pick([-1, 0, 0, 1]), 2 ** 53 - 1)}) ${pick(['%', '%', '/'])} ${c})`; };
  const E = (d) => d <= 0 ? one([v, v, v, num]) : one([
    v, () => `(${E(d - 1)} % ${BY()})`, () => `(${E(d - 1)} % ${BY()})`, () => `(${E(d - 1)} % ${BY()})`, () => `(${E(d - 1)} / ${BY()})`, () => `(${E(d - 1)} / ${BY()})`, () => `(${E(d - 1)} ${pick(['/', '%'])} -${BY()} or ${E(0)})`,
    edge, edge, () => `(${more()} ${pick(['/', '%'])} ${pick([more, more, tilt])()} or ${E(0)})`, () => `(${more()} ${pick(['/', '%'])} (${more()} + 1) or ${E(0)})`, () => `(${more()} ${pick(['&', '|', '^', '+', '-', '*'])} ${more()})`, () => `(${more()} ${pick(['<<', '>>'])} ${rnd(40)})`, () => `(${more()} % ${BY()})`, () => `(${more()} / ${BY()})`,
    () => `(${E(d - 1)} ${pick(['/', '%'])} ${tilt()} or ${E(0)})`, () => `(-${tilt()})`, () => `(${tilt()} * ${tilt()})`, () => `(${E(0)} * ${E(0)} / ${BY()})`, () => `(${E(0)} * ${E(0)})`, () => `(${under()} * ${under()} / ${pick([3, 7, 10])})`, () => `(${more()} & ${E(0)})`,
    () => `((${E(0)} % ${2 ** pick([31, 33, 48, 52]) + 1}) * (${E(0)} % ${2 ** pick([33, 48, 52]) - 1}))`, () => `z0(${E(0)})`,
    () => `(${little()} ${pick(['+', '-', '*'])} ${little()})`, () => `(${E(d - 1)} ${pick(['+', '-'])} ${E(d - 1)})`, () => `(${little()} * ${num()})`, () => `(${E(d - 1)} * ${rnd(9)})`,
    () => { const by = E(d - 1), sure = /^\d*[1-9]\d*$/.test(by); return `(${E(d - 1)} ${pick(['/', '%'])} ${by}${sure ? '' : ` or ${E(0)}`})`; }, () => `(${little()} ${pick(['/', '%'])} (${little()} + ${BY()}) or ${E(0)})`,
    () => `(${E(d - 1)} ${pick(['&', '|', '^'])} ${E(d - 1)})`, () => `(${E(d - 1)} & ${BY()})`, () => `(${E(d - 1)} ${pick(['<<', '>>'])} ${rnd(40)})`, () => `(-${E(d - 1)})`,
    () => `${pick(['min', 'max'])}(${E(d - 1)}, ${E(d - 1)})`, () => `(if ${C()} { ${E(d - 1)} } else { ${E(d - 1)} })`, () => `(xs[${E(d - 1)} & 7] or ${E(0)})`, () => (k === RAW ? `(raw[${E(d - 1)} & 3] or ${E(0)})` : v()),
    () => 'len(xs)', () => `try { let q = ${E(d - 1)} / ${E(0)}; q } else { ${E(d - 1)} }`, () => (k ? `f${rnd(k)}(${little()}, ${E(0)})` : v()),
  ]);
  const C = () => `${E(1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${E(1)}`;
  const block = (n) => { const had = vars.length, hadF = fixed.length, t = lines(n); vars.length = had; fixed.length = hadF; return t; };
  const lines = (n) => { depth++; const L = Array.from({ length: n }, line); depth--; return L.join('\n'); };
  const make = (w, e) => { const x = name(w === 'var' ? 'v' : 'l'); (w === 'var' ? vars : fixed).push(x); return `${w} ${x} = ${e}\n${me(x)}`; };
  const line = () => {
    const x = vars.length ? pick(vars) : null;
    if (!x || rnd(4) === 0) { const e = E(2); return make(pick(['var', 'let', 'var']), e); }
    return one([
      () => `${x} = ${E(2)}\n${me(x)}`, () => `${x} = ${E(3)}\n${me(x)}`, () => `${x} ${pick(['+=', '-='])} ${E(1)}\n${me(x)}`, () => `${x} ${pick(['+=', '-=', '*='])} ${little()}\n${me(x)}`, () => `${x} = (${x} * ${pick([31, 16807, 3])} + ${rnd(9)}) % ${BY()}\n${me(x)}`, () => `${x} *= ${BY()}\n${me(x)}`,
      () => `${x} = ${one([() => `(${E(0)} & 255) / ((${E(0)} & 1) + 1) or 1`, () => `max(${pick(['a', 'b'])}, 0) >> ${rnd(3)}`, () => `(${pick(['a', 'b'])} & ${1 + rnd(60)}) ${pick(['|', '^'])} (${v()} & ${1 + rnd(60)})`, () => `(${pick(['a', 'b'])} ${pick(['/', '/', '%'])} -1 or ${E(0)})`, () => `(-${under()}) * ${under()} * ${pick([1, 2, 5])}`])}\n${me(x)}`,
      () => `${x} = ${one([() => `${pick(['a', 'b'])} * ${pick([3, 5, 1000, 1000003])}`, () => `${under()} * ${under()}`, () => `${under()} * ${under()} / 3`, () => `${pick(['a', 'b'])} + ${pick(['a', 'b'])}`])}\n${me(x)}\n${x} = (${x} * ${pick([31, 16807, 1000003])} + 7) % ${BY()}\n${me(x)}`,
      ...(depth > 3 ? [] : [
        () => `if ${C()} {\n${block(1 + rnd(2))}\n} else {\n${block(1)}\n}`, () => `if ${C()} { ${rnd(5) ? `${x} = ${E(1)}\n${me(x)}` : `return ${E(1)}`} }`,
        () => { const i = name('i'), lo = one([() => String(rnd(5)), () => '-' + rnd(9), little]), l = name('l'), had = fixed.length; fixed.push(l, i); const t = `let ${l} = ${lo}\n${me(l)}\nfor ${i} in ${l}..${l} + ${rnd(7)} {\n${me(i)}\n${block(1 + rnd(2))}\n}`; fixed.length = had; return t; },
        () => { const i = name('i'), had = fixed.length, head = `for ${i} in ${rnd(3)}..min(${E(1)}, ${rnd(9)}) {`; fixed.push(i); const t = `${head}\n${me(i)}\n${block(1 + rnd(2))}\n}`; fixed.length = had; return t; },
        () => { if (k !== RAW) return `${x} += 1\n${me(x)}`; const i = name('i'), had = fixed.length; fixed.push(i); const t = `for ${i} in raw {\n${me(i)}\n${block(1)}\n}`; fixed.length = had; return t; },
        // each of these gets what the next one had: it takes a while until all that they can be is known
        () => { const [r, p, c, i, w] = ['v', 'v', 'v', 'i', 'w'].map(name), t = `var ${r} = 0\nvar ${p} = 0\nvar ${c} = 0\nvar ${w} = 0\nwhile ${w} < 6 {\nfor ${i} in ${c}..${c} + 2 {\n${me(i)}\n${r} = ${p}\n${me(r)}\n${p} = ${i}\n${me(p)}\n}\n${c} += ${1 + rnd(4)}\n${me(c)}\n${w} += 1\n${me(w)}\n}`; vars.push(r, p, c); return t; },
        () => { const w = name('w'), had = fixed.length; const t0 = `var ${w} = ${rnd(9)}\n${me(w)}\n`; fixed.push(w); const t = `${t0}while ${w} < ${3 + rnd(12)} {\n${block(1 + rnd(2))}\n${w} += ${1 + rnd(3)}\n${me(w)}\n}`; fixed.length = had; return t; },
        () => `try {\n${x} = ${E(2)}\n${me(x)}\nif ${C()} { fail }\n${block(1)}\n} else {\n${me(x)}\n${x} ${pick(['=', '+='])} ${E(1)}\n${me(x)}\n}`,
      ]),
    ]);
  };
  const t = lines(5 + rnd(4)), sum = [...vars, ...fixed].map((x) => `h = (h * 31 + ${x} % 1000003) % 1000000007`).join('\n');
  return `${t}\nvar h = 7\n${sum}\n${one(['h', () => `h % ${BY()}`, () => E(2)])}`;
}
const FNS = 5, RAW = FNS - 1;      // the last one looks at bytes, which WebAssembly doesn't have
function program() {
  made = 0; const L = [];
  for (let k = 0; k < FNS; k++) L.push(`fn f${k}(a: int, b: int) -> int {\nlet xs = [a, 3, -1, 255, 2147483648, b, 0]\n${k === RAW ? 'let raw = bytes_from([255, 0, 97, 200])\n' : ''}${body(k)}\n}`);
  // what stays in JavaScript: a variable that everyone changes, and a function that remembers
  L.push(`var g = ${num()}\n@g@\nfn change(a: int, b: int) -> int {\ng = ${pick([`g / ${BY()} + a % ${BY()}`, `(g % ${BY()}) * ${rnd(9)} - b % 7`])}\n@g@\nlet keep = g\n@keep@\nvar n = ${num()}\n@n@\nlet add = fn(x: int) -> int { n = (n + x) % ${BY()}\n@n@\nn }\nlet got = add(a) + add(3)\n@got@\ng = (g + got) % ${BY()}\n@g@\nn % 1000 + g % 1000\n}`);
  for (let k = 0; k < 4; k++) L.push(`fn z${k}(a: int) -> int { ${k < 3 ? `z${k + 1}(a) ${pick(['+', '-', '*'])} ${rnd(9)}` : `a % ${1 + rnd(99)}`} }`);      // each needs the one after it
  return L.join('\n');
}
const ARGS = () => pick([rnd(9), -rnd(9), rnd(1000), rnd(2147483647), -rnd(2147483647), 2147483647, 4294967296, rnd(2147483647) * 4194304, 9007199254740991, -9007199254740991, 9007199254740993n, 9223372036854775807n, -9223372036854775808n]);
const plain = (t) => t.replace(/@\w+@\n?/g, ''), traced = (t) => t.replace(/@(\w+)@/g, 'print("$1", $1)');
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').trim();

(async () => {
  let bad = 0, calls = 0, stops = 0, values = 0, known = 0, all = 0, invalid = 0, exact = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranges-'));
  const wrong = (at, what, src) => { if (bad++ < 5) console.log(`WRONG, seed ${at}: ${what}\n${bad < 3 ? src : ''}`); };
  {      // what's left after dividing by 2 ** k - 1: worked out by folding, once or twice, as far as that's enough for numbers of any size
    const by = Array.from({ length: 52 }, (_, i) => 2n ** BigInt(i + 1) - 1n), TOP = 2n ** 63n - 1n, small = (n) => (n <= 2n ** 53n - 1n ? Number(n) : n);
    const list = [...new Set([0n, 1n, TOP, TOP - 1n, 2n ** 62n + 98765n, 2n ** 53n - 1n, 2n ** 40n + 12345n, ...by.flatMap((c) => [c - 1n, c, c + 1n, 2n * c - 1n, 2n * c, c * c, c * c - 1n, c * (c + 1n) - 1n, (TOP / c) * c, (TOP / c) * c - 1n])])].filter((n) => n >= 0n && n <= TOP);
    const src = `${by.map((c, i) => `fn r${i}(a: int) -> int { max(a, 0) % ${c} }`).join('\n')}\nfn all(a: int) -> int { var h = 0; ${by.map((_, i) => `h = (h * 31 + r${i}(a) % 1000003) % 1000003`).join('; ')}; h }\n`;
    const want = (n) => by.reduce((h, c) => (h * 31n + (n % c) % 1000003n) % 1000003n, 0n), S1 = await S.load(src, { wasm: 'always' });
    for (const n of list) by.forEach((c, i) => { const x = S1.fns[`r${i}`](small(n)); if (BigInt(x) !== n % c) wrong('none', `${n} % ${c} is ${n % c}, not ${x} on WebAssembly`, ''); });
    if (process.env.NATIVE !== '0') {
      const n = S.compile(`${src}let l = split(text(read_file("calls") or new_bytes(0)), " ")\nfor w in l { try { print(all(to_int(w))) } else { print("no number") } }\n`, {}), exe = path.join(dir, 'p'); buildNative(S, S.nativeReport(n.ast), exe); fs.writeFileSync(path.join(dir, 'calls'), list.join(' '));
      const got = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }).stdout.trim().split('\n'); list.forEach((x, i) => { if (got[i] !== String(want(x))) wrong('none', `what's left of ${x} is wrong natively: ${got[i]}, not ${want(x)}`, ''); });
    }
  }
  for (let i = 0; i < N; i++) {
    const at = seed, text = program(), src = plain(text), c = S.compile(src, { wasm: 'always' });
    if (process.env.SHOW) console.log(src);
    if (c.errors.length) { const e = c.errors[0]; if (invalid++ < 2) console.log(`not a program (seed ${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); continue; }
    if (c.wasm.error || !c.wasm.bytes) { wrong(at, `WebAssembly: ${c.wasm.error || JSON.stringify(c.wasm.skipped)}`, src); continue; }
    if (c.wasm.fns.length !== RAW + 4) { wrong(at, `not in WebAssembly: ${JSON.stringify(c.wasm.skipped)}`, src); continue; }
    // every value, against its range
    const seen = S.compile(traced(text), { wasm: false }), R = new Map([...S.ranges(seen.ast).all].map(([rec, r]) => [rec.name, r])); let last = '';
    for (const [n, [lo, hi]] of R) { all++; if (lo > -Infinity && hi < Infinity) known++; if (hi - lo < 2 ** 31) exact++; }
    const see = (n, x) => { values++; const r = R.get(n); if (r && !(Number(x) >= r[0] && Number(x) <= r[1]) && last !== n) { last = n; wrong(at, `${n} is ${x}, but its range is ${r[0]} .. ${r[1]}`, src); } };
    const host = { out: (t) => { const [n, x] = String(t).split(' '); see(n, x); } };
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), tr = await S.load(traced(text), { wasm: false, ...host }), fine = [], stopped = [];
    for (let k = 0; k < FNS + 1; k++) for (let j = 0; j < 6; j++) {
      const f = k < FNS ? `f${k}` : 'change', args = [ARGS(), ARGS()], run = (m) => { try { return String(m.fns[f](...args)); } catch (e) { return '! ' + e.message; } };
      const a = run(js), b = run(wa); calls++; if (a[0] === '!') stops++; (a[0] === '!' ? stopped : fine).push([f, args, a]);
      if (a !== b) wrong(at, `${f}(${args}) is ${why(a)} on JavaScript, ${why(b)} on WebAssembly`, src);
      const x = run(tr); if (x[0] !== '!') see(f, x);
    }
    if (process.env.NATIVE !== '0') {      // which calls to make stands in a file, or clang would work out the answers while compiling: first all those that work, then those that stop, one by one
      const mine = src.replace(/\nvar g = [^]*?\n(?=fn z0)/, '\n'), ours = (l) => l.filter(([f]) => f !== 'change'), good = ours(fine), stop = ours(stopped);
      const test = `${mine}\nfn go(which: int, a: int, b: int) -> int {\n${Array.from({ length: FNS }, (_, k) => `if which == ${k} { return f${k}(a, b) }`).join('\n')}\n0\n}\nlet calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 3 { try { print(go(to_int(calls[3 * i]), to_int(calls[3 * i + 1]), to_int(calls[3 * i + 2]))) } else { print("no number") } }\n`;
      const n = S.compile(test, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast), exe = path.join(dir, 'p'); if (!r.ok) { wrong(at, `not native: ${r.reason}`, test); continue; }
      buildNative(S, r, exe); const run = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([f, a]) => [f.slice(1), ...a].join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); };
      const got = run(good).split('\n'); good.forEach(([f, args, w], z) => { if (got[z] !== w) wrong(at, `${f}(${args}) is ${w} on JavaScript, ${got[z]} natively`, test); });
      stop.forEach((q) => { const x = run([q]); if (why(x) !== why(q[2])) wrong(at, `${q[0]}(${q[1]}) is ${why(q[2])} on JavaScript, ${x} natively`, test); });
    }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N} programs: ${values} values looked at, ${known} of ${all} ranges have two ends (${exact} within 2^31), ${stops} of ${calls} calls stop, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || (N && (known < all / 3 || stops > calls / 2 || !stops)) ? 1 : 0;
})();
