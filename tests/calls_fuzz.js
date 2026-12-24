// Random functions that call themselves. Copies of such a function stand in for its calls, and the last copies look first whether the
// call would return at once (calls.js, `placeSelf` in wasm.js, `fnDef` in llvm.js): none of that may change what it does.
//   node tests/calls_fuzz.js [programs] [seed]        NATIVE=0 leaves native out, VALGRIND=1 also checks its memory; SPROUT=folder tests the compiler in another folder
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; };
const some = (n, f) => Array.from({ length: n }, f);

// One function: `n` goes down to 0 or up to 9, whatever else it's given, so it ends. The rest of what it's given and gives back is any of these
// (ref: a struct that the function changes for whoever called it. `g` is a number that all of them can change: such a function stays in JavaScript)
const TYPES = { int: 'int', float: 'float', bool: 'bool', P: 'P', ref: 'inout P', str: 'str', list: '[int]' };
function fn(k, before) {
  const name = `f${k}`, up = rnd(4) === 0, ps = [{ n: 'n', t: 'int' }, ...some(rnd(4), (_, i) => ({ n: 'abcd'[i], t: pick(['int', 'int', 'int', 'float', 'bool', 'P', 'P', 'ref', 'str', 'list', 'list']) }))];
  if (rnd(3) === 0) ps.reverse();
  const ret = pick(['int', 'int', 'int', 'int', 'float', 'bool', 'P', 'void', 'str']), fails = rnd(3) === 0, many = pick([1, 1, 2, 2, 2, 3, 4, 5]);
  const global = rnd(6) === 0;
  let vars = [...ps.map((p) => ({ ...p, t: p.t === 'ref' ? 'P' : p.t })), ...(global ? [{ n: 'g', t: 'int' }] : [])], made = 0, calls = 0, guarded = 0, stage = 0;     // stage 0: before the first call of itself
  const of = (t) => { const v = vars.filter((x) => x.t === t); return v.length ? pick(v).n : null; }, can = () => fails || guarded > 0;
  const lit = { int: () => String(rnd(7) ? rnd(12) : pick([1000000007, 4294967296, 1099511627776])), float: () => pick(['0.5', '1.0', '2.25', '(-3.0)', '0.1']), bool: () => pick(['true', 'false']), str: () => pick(['""', '"a"', '"no"']), P: () => `P { k: ${rnd(9)}, y: ${pick(['0.5', '2.0'])} }` };
  // what can be worked out without calling itself. calm: nothing in it can fail or do anything
  const E = (t, d, calm) => {
    const v = of(t), s = of('P'), xs = of('list'), leaf = () => v || lit[t](), sub = (u) => E(u, d - 1, calm);
    if (d <= 0) return rnd(4) ? leaf() : lit[t]();
    switch (t) {
      case 'int': return one([leaf, leaf, () => `(${sub('int')} ${pick(['+', '-'])} ${sub('int')})`, () => `(${sub('int')} * ${rnd(5)})`, () => `(${sub('int')} % ${2 + rnd(9)})`, () => (s ? `${s}.k` : leaf()), () => (xs ? `len(${xs})` : leaf()), () => `(if ${sub('bool')} { ${sub('int')} } else { ${sub('int')} })`,
        ...(calm ? [] : [() => (xs ? `(${xs}[${sub('int')} % 4] or ${sub('int')})` : leaf()), () => (xs ? `note(${xs}, ${sub('int')})` : `seen(${sub('int')})`), () => (global ? `more(${sub('int')})` : leaf()), () => (before.length ? pick(before)(sub) : leaf())])]);
      case 'float': return one([leaf, () => `(${sub('float')} ${pick(['+', '-', '*'])} ${sub('float')})`, () => (s ? `${s}.y` : leaf()), () => `float(${sub('int')} % 100)`]);
      case 'bool': return one([leaf, ...some(3, () => () => `(${sub('int')} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${sub('int')})`), () => `(${sub('float')} < ${sub('float')})`, () => `(${sub('bool')} ${pick(['&&', '||'])} ${sub('bool')})`, () => `!${sub('bool')}`]);
      case 'P': return one([leaf, () => `P { k: ${sub('int')}, y: ${sub('float')} }`]);
      case 'str': return one([leaf, () => `(${sub('str')} + ${lit.str()})`]);
    }
    return v;
  };
  const odd = rnd(4) === 0, step = () => (odd && rnd(2) ? `(if ${E('bool', 1, true)} { n ${up ? '+' : '-'} 1 } else { n ${up ? '+' : '-'} 2 })` : `n ${up ? '+' : '-'} ${1 + rnd(3)}`);
  // a call of itself. What it's given can itself come from such a call
  const me = (deep = 0) => {
    calls++; stage = 1;
    const args = ps.map((p) => (p.n === 'n' ? step() : p.t === 'list' ? of('list') : p.t === 'ref' ? `&${p.n}` : p.t === ret && !deep && calls < many && rnd(4) === 0 ? used(me(1)) : E(p.t, 1 + rnd(2), !can() && rnd(2) > 0)));
    return `${name}(${args.join(', ')})`;
  };
  const used = (c) => (fails && (!can() || rnd(3) === 0) ? `(${c} or ${lit[ret]()})` : c);
  const tame = (e) => (ret === 'int' && rnd(6) ? `(${e}) % 1000003` : e);      // or it can get too big, which stops the program
  const answer = () => {          // what it gives back, with calls of itself in it
    if (ret === 'void') return some(1 + rnd(2), () => (fails && rnd(2) ? `if let u = (${me()}) { seen(1) } else { seen(2) }` : fails ? `try { ${me()} } else { seen(3) }` : me())).join('\n');
    const c = () => (calls < many ? used(me()) : E(ret, 1));
    if (ret === 'int') return tame(`${c()} ${pick(['+', '-', '+', '* 3 +', '* 1000000007 +'])} ${one([c, c, () => E('int', 1)])}`);
    if (ret === 'float') return `${c()} ${pick(['+', '-', '*'])} ${one([c, () => E('float', 1)])}`;
    if (ret === 'bool') return one([() => `${c()} ${pick(['&&', '||', '=='])} ${c()}`, c]);
    if (ret === 'str') return `${c()} + ${E('str', 1)}`;
    return one([c, () => { const p = `p${made++}`; const q = `let ${p} = ${c()}\n`; return `${q}P { k: ${p}.k % 1000 + ${E('int', 1)}, y: ${p}.y + 1.0 }`; }]);
  };
  const give = (e) => (ret === 'void' ? 'return' : `return ${e}`);
  const base = () => (fails && rnd(4) === 0 ? 'fail' : give(ret === 'void' ? '' : E(ret, 1, rnd(3) > 0)));
  const last = () => (ret === 'void' ? one(['', () => `seen(${E('int', 1)})`]) : fails && rnd(5) === 0 ? 'fail' : E(ret, 1 + rnd(2), rnd(3) > 0));      // the same, at the end
  const done = up ? pick(['n >= 9', 'n > 8', '9 <= n']) : pick(['n <= 0', 'n < 1', '0 >= n']);
  // somewhere in the middle, and also between its calls
  const line = () => one([
    () => { const x = `v${made++}`, t = pick(['int', 'int', 'float', 'bool']), e = E(t, 2, !can()); vars.push({ n: x, t }); return `${pick(['let', 'var'])} ${x} = ${e}`; },
    () => { const x = `w${made++}`, e = E('int', 2); vars.push({ n: x, t: 'int' }); const r = `var ${x} = ${e}\n${x} ${pick(['=', '+=', '-='])} ${E('int', 1)}`; return r; },
    () => (of('list') ? `push(${of('list')}, ${E('int', 1)})` : `seen(${E('int', 1)})`),
    () => (of('list') ? `try { ${of('list')}[${E('int', 1, true)} % 5] = ${E('int', 1, true)} } else { }` : 'seen(4)'),
    () => (calls < many && ret !== 'void' ? (() => { const x = `c${made++}`, r = `let ${x} = ${used(me())}`; vars.push({ n: x, t: ret }); return r; })() : 'seen(5)'),
    () => `if ${E('bool', 1)} { ${base()} }`,
    ...ps.filter((p) => p.t === 'ref').flatMap((p) => [() => `${p.n}.k ${pick(['=', '+='])} ${E('int', 1)}`, () => `${p.n} = ${E('P', 1)}`]),
    ...(global ? [() => `g ${pick(['=', '+=', '-='])} ${E('int', 1)} % 100`] : []),
  ]);
  const lines = (n) => some(rnd(n + 1), line).filter(Boolean);
  const within = (f) => { const had = vars; vars = [...had]; const r = f(); vars = had; return r; };
  // (now and then a test that does something: it may be done only once)
  const test = () => (rnd(8) === 0 && of('list') ? `note(${of('list')}, ${E('int', 1, true)}) ${pick(['<', '==', '>'])} ${rnd(9)}` : rnd(4) ? E('bool', 1, true) : E('bool', 2, rnd(2) > 0));
  const early = () => some(rnd(3), () => one([() => `if ${test()} { ${base()} }`, () => `if ${test()} { ${base()} }`, () => `if ${test()} { if ${test()} { ${base()} } else { ${base()} } }`, () => `if ${test()} { ${within(() => [...lines(1), base()].join('\n'))} }`]));
  const rest = () => within(() => [...lines(2), answer()].join('\n'));
  const ending = (d) => {        // the end of the function: tests, some of which settle it
    if (d <= 0 || rnd(3) === 0) return rest();
    const t = test(), w = (f) => within(() => [...(rnd(3) ? [] : early()), f()].join('\n'));
    return one([() => `if ${t} { ${last()} } else { ${w(() => ending(d - 1))} }`, () => `if ${t} { ${w(() => ending(d - 1))} } else { ${last()} }`, () => `if ${t} { ${w(() => ending(d - 1))} } else { ${w(() => ending(d - 1))} }`, ...(ret === 'void' ? [() => `if ${t} { ${w(() => ending(d - 1))} }`] : [])]);
  };
  // (no calls of itself before the test that ends it)
  const start = rnd(3), b = base(), before1 = () => { const c = calls; calls = 9; const r = early(); calls = c; return r; };
  const text = start === 0 ? [`if ${done} { ${b} }`, ...early(), ending(2)] : start === 1 ? [...before1(), `if ${done} { ${b} }`, ...early(), ending(2)] : [`if ${done} { ${last()} } else { ${[...early(), ending(2)].join('\n')} }`];
  const small = ps.find((p) => p.t === 'int' && p.n !== 'n'), must = rnd(4) ? [] : [pick([`requires n ${pick(['> -3', '< 17', '!= 14', '>= 0', '< 11'])}`, ...(small ? [`requires ${small.n} < ${pick([12, 1000, 1000000007])}`] : []), ...(ret === 'int' ? [`ensures result < ${pick([100, 1000003])}`, `ensures result ${pick(['>=', '!='])} ${pick(['n', 5])}`] : [])])];
  const src = `fn ${name}(${ps.map((p) => `${p.n}: ${TYPES[p.t]}`).join(', ')})${ret === 'void' || (rnd(4) === 0 && !/\bfail\b/.test(text)) ? '' : ` -> ${ret}`}${fails ? ' <fails>' : ''}${must.map((c) => `\n  ${c}`).join('')} {\n${text.join('\n')}\n}`;
  return { name, ps, ret, fails, src, up, calls, global };
}
function program() {
  const L = ['struct P { k: int, y: float }', 'fn seen(x: int) -> int { x % 7 }', 'fn note(xs: [int], x: int) -> int { push(xs, x % 100); x }', 'var g = 3', 'fn more(x: int) -> int { g = (g + x) % 1000; g }'], F = [], before = [];
  for (let k = 0; k < 4; k++) {
    const f = fn(k, before); F.push(f); L.push(f.src);
    if (f.ret === 'int' && !f.fails && !f.ps.some((p) => p.t === 'list' || p.t === 'ref') && f.calls < 3) before.push((sub) => `${f.name}(${f.ps.map((p) => (p.n === 'n' ? (f.up ? '7' : '2') : sub(p.t))).join(', ')})`);
  }
  // each one called from a function of its own, which says what came back and what's in the lists then. `z` is 0: in most programs it's added to
  // every number, or clang would see what they are, and work out the answers itself
  const tests = [], hide = rnd(3) > 0, num = (x) => (hide ? `${x} + z` : String(x));
  for (const f of F) for (let j = 0; j < 5; j++) {
    const lists = f.ps.filter((p) => p.t === 'list'), refs = f.ps.filter((p) => p.t === 'ref'), deep = f.calls > 3 ? 5 : f.calls > 2 ? 6 : f.calls > 1 ? 9 : 20, n = f.up ? 9 - rnd(Math.min(deep, 9)) : rnd(deep);
    const arg = { int: () => num(rnd(5) ? rnd(12) : rnd(9) * 1000000007), float: () => pick(['0.5', '1.5', '-2.0']) + (hide ? ' + float(z)' : ''), bool: () => pick(hide ? ['z == 0', 'z != 0'] : ['true', 'false']), str: () => pick(['""', '"x"']), P: () => `P { k: ${num(rnd(9))}, y: 0.25 }` };
    const call = `${f.name}(${f.ps.map((p) => (p.n === 'n' ? num(n) : p.t === 'list' ? p.n : p.t === 'ref' ? `&${p.n}` : arg[p.t]())).join(', ')})`, t = `t${tests.length}`, own = [...lists.map((p) => `let ${p.n} = [${some(rnd(6), () => num(rnd(9))).join(', ') || '1'}]`), ...refs.map((p) => `var ${p.n} = ${arg.P()}`)];
    const say = f.ret === 'void' ? (f.fails ? `var r = 0\nif let u = (${call}) { r = 1 } else { r = 2 }` : `${call}\nlet r = 0`) : f.fails ? `var r = "none"\nif let u = (${call}) { r = str(${f.ret === 'P' ? 'u.k' : 'u'})${f.ret === 'P' ? ' + " " + str(u.y)' : ''} } else { r = "failed" }` : f.ret === 'P' ? `let u = ${call}\nlet r = str(u.k) + " " + str(u.y)` : `let r = ${call}`;
    if (F.some((x) => x.global)) own.unshift('g = 3');      // (whatever the ones before it left there: natively, those that stop don't run first)
    L.push(`fn ${t}(z: int) -> str { ${own.join('\n')}\n${say}\nstr(r)${lists.map((p) => ` + " " + str(${p.n})`).join('')}${refs.map((p) => ` + " " + str(${p.n}.k) + " " + str(${p.n}.y)`).join('')}${f.global ? ' + " " + str(g)' : ''} }`); tests.push(t);
  }
  return { src: L.join('\n'), tests, F };
}
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').replace(/^(contract broken: .* \(line \d+\)) with .*/, '$1').trim();      // (natively it doesn't say what the values were)

(async () => {
  let bad = 0, invalid = 0, stops = 0, asked = 0, mine = 0, here = 0, quick = 0, counted = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calls-')), reasons = new Map(); fs.writeFileSync(path.join(dir, 'zero'), '0');
  const wrong = (at, what, src) => { if (bad++ < 5) console.log(`WRONG, seed ${at}: ${what}\n${bad < 3 ? src : ''}`); };
  for (let i = 0; i < N; i++) {
    const at = seed, { src, tests } = program(), c = S.compile(src, { wasm: 'always' });
    if (process.env.SHOW) console.log(src);
    if (c.errors.length) { const e = c.errors[0]; if (invalid++ < 2) console.log(`not a program (seed ${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); continue; }
    if (c.wasm.error) { wrong(at, `WebAssembly: ${c.wasm.error}`, src); continue; }
    for (const f of c.ast.body) if (f.kind === 'Fn' && /^f\d/.test(f.name)) { const s = S.selfCalls && S.selfCalls(f); if (!s) continue; mine++; if (s.first) quick++; if (s.steps) counted++; if (c.wasm.fns.includes(f.name)) here++; else { const r = JSON.stringify((c.wasm.skipped || []).find((x) => JSON.stringify(x).includes(`"${f.name}"`)) || ''); reasons.set(r, (reasons.get(r) || 0) + 1); } }
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [], stopped = [];
    for (const t of tests) {
      const run = (m) => { try { return String(m.fns[t](0)); } catch (e) { return '! ' + e.message; } }, a = run(js), b = run(wa); asked++;
      if (a[0] === '!') { stops++; stopped.push([t, a]); } else fine.push([t, a]);
      if (a !== b) wrong(at, `${t} is ${why(a)} on JavaScript, ${why(b)} on WebAssembly`, src);
    }
    if (process.env.NATIVE !== '0') {      // all the calls that work in one go, then two of those that stop, one by one: a file says which
      const stop = stopped.slice(0, 2), show = ([t]) => `print(${t}(zero))`, test = `${src}\nlet zero = to_int(text(read_file("zero") or new_bytes(0))) or 1\nlet which = to_int(text(read_file("which") or new_bytes(0))) or -1\nif which < 0 {\n${fine.map(show).join('\n')}\n}\n${stop.map((q, z) => `if which == ${z} { ${show(q)} }\n`).join('')}`;
      const n = S.compile(test, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast), exe = path.join(dir, 'p'); if (!r.ok) { wrong(at, `not native: ${r.reason}`, test); continue; }
      const mem = process.env.VALGRIND === '1'; try { buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); } catch (e) { wrong(at, `doesn't build: ${why(e.message)}`, test); continue; }
      const run = (z) => { fs.writeFileSync(path.join(dir, 'which'), String(z)); const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', exe], { encoding: 'utf8', timeout: 60000, maxBuffer: 1e9, cwd: dir }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9, cwd: dir }); if (mem && x.status === 9) wrong(at, `memory: ${x.stderr.slice(0, 600)}`, test); return x.stdout + x.stderr; };
      const got = run(-1).split('\n'); fine.forEach(([t, w], z) => { if (got[z] !== w) wrong(at, `${t} is ${JSON.stringify(w).slice(0, 200)} on JavaScript, ${JSON.stringify(got[z] || '').slice(0, 200)} natively`, test); });
      if (!mem) stop.forEach(([t, w], z) => { const x = run(z); if (why(x) !== why(w)) wrong(at, `${t} is ${why(w)} on JavaScript, ${x} natively`, test); });
    }
  }
  fs.rmSync(dir, { recursive: true });
  if (process.env.SKIPPED) console.log([...reasons].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => `${n}: ${r}`).join('\n'));
  console.log(`${N} programs: ${mine} functions that call themselves, ${here} in WebAssembly, ${counted} count, ${quick} can settle it first; ${stops} of ${asked} calls stop, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || here < mine / 2 || quick < mine / 4 || counted < mine / 2 || counted === mine || !stops || stops > asked / 3 ? 1 : 0;
})();
