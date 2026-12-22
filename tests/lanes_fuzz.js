// Random loops whose rounds native code runs several at a time (see src/lanes.js), against
// JavaScript, to the last digit: inner loops that stop at different times, breaks, values that turn
// into NaN or infinity, ints that overflow in one round of eight, and an ordered rest of the body that
// adds up, prints, stores, breaks, continues, returns or fails. Needs clang.
//   node tests/lanes_fuzz.js [programs] [seed]        (each program holds 20 functions)
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 30); let seed = +(process.argv[3] || 1), id = 0;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const num = () => pick(['0.0', '0.5', '1.0', '1.5', '2.0', '-0.75', '3.25', '0.1', '1e200', '-1e300', '0.001']);
function F(v, d) {        // a float expression
  if (d <= 0) return rnd(4) ? pick(v.f) : num();
  return pick([() => `(${F(v, d - 1)} ${pick(['+', '-', '*', '*', '/'])} ${F(v, d - 1)})`, () => `(${F(v, d - 1)} ${pick(['+', '-', '*'])} ${F(v, d - 1)})`, () => `sqrt(${F(v, d - 1)})`, () => `abs(${F(v, d - 1)})`, () => `float(${I(v, d - 1)})`, () => F(v, 0), () => `(if ${B(v, d - 1)} { ${F(v, d - 1)} } else { ${F(v, d - 1)} })`, () => `(-${pick(v.f)})`])();
}
function I(v, d) { return d <= 0 || !rnd(3) ? (rnd(4) ? pick(v.i) : String(rnd(9))) : `(${I(v, d - 1)} ${pick(['+', '-'])} ${I(v, d - 1)})`; }
function B(v, d) { const c = pick(['<', '<=', '>', '>=', '==', '!=']); return pick([() => `${F(v, d)} ${c} ${F(v, d)}`, () => `${F(v, d)} ${c} ${F(v, d)}`, () => `${I(v, d)} ${c} ${I(v, d)}`, () => (d > 0 ? `(${B(v, d - 1)} ${pick(['&&', '||'])} ${B(v, d - 1)})` : pick(v.b)), () => `!${pick(v.b)}`])(); }
function stmts(v, d, loop) {
  const o = [], n = 1 + rnd(3); v = { f: [...v.f], i: [...v.i], b: [...v.b], sf: [...v.sf], si: [...v.si], sb: [...v.sb] };
  for (let k = 0; k < n; k++) {
    const r = rnd(d > 0 ? 11 : 8), x = 'v' + id++;
    if (r === 0) { o.push(`let ${x} = ${F(v, 2)}`); v.f.push(x); } else if (r === 1) { o.push(`var ${x} = ${F(v, 1)}`); v.f.push(x); v.sf.push(x); }
    else if (r === 2 && v.si.length) o.push(`${pick(v.si)} ${pick(['=', '+=', '-='])} ${rnd(9) ? I(v, 1) : 'big'}`);
    else if (r === 3 && v.sb.length) o.push(`${pick(v.sb)} = ${B(v, 1)}`);
    else if (r < 6 && v.sf.length) o.push(`${pick(v.sf)} ${pick(['=', '=', '+=', '*=', '-='])} ${F(v, 2)}`);
    else if (r === 6 && loop) o.push(`if ${B(v, 1)} { ${pick(['break', 'break', stmts(v, 0, loop)])} }`);
    else if (r === 7) o.push(`if ${B(v, 1)} { ${stmts(v, d - 1, loop)} } else { ${stmts(v, d - 1, loop)} }`);
    else if (r > 7) { const l = 'k' + id++, w = { ...v, i: [...v.i, l] };
      if (rnd(2)) o.push(`for ${l} in ${pick(['0', '1', pick(v.i)])}..${pick(['m', '7', pick(v.i)])} { if ${l} > 60 || ${l} < -60 { break }; ${stmts(w, d - 1, true)} }`);
      else o.push(`var ${l} = 0; while ${l} < ${pick(['m', '9', 'm + 3'])}${rnd(2) ? ` && ${B(w, 1)}` : ''} { ${rnd(2) ? `${stmts(w, d - 1, true)}; ${l} += 1` : `${l} += ${1 + rnd(3)}; ${stmts(w, d - 1, true)}`} }`); }
  }
  return o.length ? o.join('; ') : `let z${id++} = 0`;
}
const rest = () => pick([() => 'tf += a; ti += j', () => 'ti += j', () => 'tf += b * float(i)', () => `if a > b { ti += 1 }`, () => `if i % 5 == 3 { continue }; tf += a`, () => `if i == ${rnd(40)} { break }; ti += j`, () => `if i == ${rnd(60)} && c { return tf }; tf += b`, () => `out[i] = j; tf += a`,
  () => `if i == ${rnd(60)} { fail }; ti += j`, () => (rnd(3) ? 'ti += j; tf -= b' : 'print(i, a, b, j, c)'), () => `ti += big - ${rnd(3)}; ti -= big`, () => `if c { print(i, a) }; note(j)`])();
function program() {
  const out = [`var seen = 0\nfn note(x: int) { seen = if x > 1000 { 1 } else { seen + 1 } }`];
  for (let k = 0; k < 20; k++) {
    const v = { f: ['a', 'b', 'p', 'fi'], sf: ['a', 'b'], i: ['j', 'i', 'm'], si: ['j'], b: ['c', 'true'], sb: ['c'] };
    const body = `let fi = float(i) * ${num()}\n    var a = ${F({ f: ['p', 'fi'], i: ['i', 'm'], b: ['true'] }, 1)}\n    var b = ${num()}\n    var j = ${pick(['0', 'i', '-3', 'big - i'])}\n    var c = ${pick(['true', 'false', 'i > 5'])}`;
    const inner = `var q = 0; while q < ${pick(['m', 'm', '12'])}${rnd(3) ? ` && ${B(v, 1)}` : ''} { ${stmts(v, 1, true)}; a = a * ${num()} + fi; q += 1 }`;
    out.push(`fn f${k}(n: int, m: int, p: float, big: int, out: [int]) -> float <fails> {\n  var tf = 0.0\n  var ti = 0\n  for i in ${pick(['0', '0', '3', '-9'])}..n {\n    ${body}\n    ${rnd(2) ? stmts(v, 1, false) + '\n    ' : ''}${inner}\n    ${rest()}\n  }\n  tf + float(ti)\n}`);
    out.push(`let o${k} = array(70, 0)\nprint(${k}, f${k}(${pick([0, 5, 8, 16, 37, 64])}, ${pick([1, 7, 20])}, ${pick(['0.3', '-1.25', '2.0'])}, ${pick(['5', '5', '5', '9223372036854775800'])}, o${k}) or -77.0, seen)\nprint(o${k})`);
  }
  return out;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanes-')), exe = path.join(dir, 'p'); let bad = 0, wide = 0, wasm = 0, fns = 0, stops = 0, dropped = 0;
  for (let k = 0; k < N; k++) {
    const parts = program(); let head = parts[0]; const units = [];
    for (let j = 1; j < parts.length; j += 2) units.push(parts[j] + '\n' + parts[j + 1]);
    const ok = units.filter((u) => { const e = S.compile(head + '\n' + u, { official: true }).errors; if (e.length && process.env.WHY) console.log(e[0].message); dropped += e.length > 0; return !e.length; });
    for (let at = 0; at < ok.length;) {            // an overflow ends the program: go on with the functions after it
      const src = [head, ...ok.slice(at)].join('\n'), c = S.compile(src, { official: true }), L = []; let stop = '';
      try { await S.run(src, { official: true, wasm: false, out: (x) => L.push(x) }); } catch (e) { stop = e.message; }
      const rep = S.nativeReport(c.ast); if (!rep.ok) { console.log('not native: ' + rep.reason); process.exit(1); }
      if (!at) { wide += (rep.ir.match(/^lanes\.body\d+:/gm) || []).length; fns += ok.length; }
      buildNative(S, rep, exe, { portable: k % 2 === 1 });
      const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }), want = L.join('\n').trim() + '|' + stop, got = x.stdout.trim() + '|' + x.stderr.trim();
      if (want !== got) { if (bad++ < 3) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH at line ${i + 1}:\n js     ${a[i]}\n native ${b[i]} (exit ${x.status})`); fs.writeFileSync(`/tmp/lanes_bad${bad}.sp`, src); } break; }
      for (const [name, o] of [['mixed', {}], ['all-wasm', { wasm: 'always' }]]) {        // the same loops as WebAssembly
        const M = []; let end = ''; try { const r = await S.run(src, { official: true, out: (l) => M.push(l), ...o }); if (!at && r.wasm) wasm += r.wasm.wide || 0; } catch (e) { end = e.message; }
        const g = M.join('\n').trim() + '|' + end;
        if (g !== want) { if (bad++ < 3) { const a = want.split('\n'), b = g.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH (${name}) at line ${i + 1}:\n js     ${a[i]}\n ${name} ${b[i]}`); fs.writeFileSync(`/tmp/lanes_bad${bad}.sp`, src); } break; }
      }
      if (!stop) break; stops++;
      at += L.filter((l) => /^\[/.test(l)).length + 1;
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`lanes: ${N} programs, ${fns} functions, ${wide} loops run 8 rounds at a time natively and ${wasm} in WebAssembly (${stops} programs stopped by an overflow, ${dropped} functions didn't compile), ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
