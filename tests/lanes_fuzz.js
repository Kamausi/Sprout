// Random loops whose rounds native code runs several at a time (see src/lanes.js), against
// JavaScript, to the last digit: inner loops that stop at different times, breaks, values that turn
// into NaN or infinity, ints that overflow in one round of eight, and an ordered rest of the body that
// adds up, prints, stores, breaks, continues, returns or fails. Needs clang (NATIVE=0 leaves native out, and is quick).
//   node tests/lanes_fuzz.js [programs] [seed]        (each program holds 20 functions)
const S = require(process.env.SPROUT || '../src/load.js'), { buildNative } = require(process.env.SPROUT ? require('path').join(require('path').dirname(process.env.SPROUT), 'native.js') : '../src/native.js');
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
// Variables that are read in one place only, and counters that start, stop or go on at different places in each round.
function corner(v, x) {
  const l = 'c' + id++, w = { ...v, i: [...v.i, l] }, add = (y = F(w, 1)) => (rnd(3) ? `j += if ${y} > ${num()} { 1 } else { 2 }` : `a = a * 0.5 + ${y}`), set = () => `${x} = ${F(w, 1)}`;
  const If = () => `if ${pick([() => B(v, 1), () => `i < ${rnd(40)}`, () => `i > ${rnd(40)}`])()}`, some = () => pick([() => B(w, 1), () => `${l} < i`, () => `${l} + i < ${8 + rnd(40)}`, () => `${l} + i != ${3 + rnd(30)}`])(), on = () => (rnd(2) ? ` && ${some()}` : '');
  return pick([
    () => `var ${set()}; var ${l} = 0; while ${l} < 6 && ${x} < ${F(v, 1)} { if ${some()} { ${set()} }; ${l} += 1 }; j += ${l}`,
    () => `var ${x} = ${rnd(3)}; ${If()} { ${x} = ${rnd(6)} }; for ${l} in ${rnd(2) ? `${x}..5` : `0..${x}`} { ${add()}; j += 1 }`,
    () => `var ${l} = ${pick(['i', 'i - 3', '2'])}; while ${l} < ${pick(['12', 'i + 4', 'i'])} { ${add()}; ${l} += 1 }`,
    () => `var ${l} = 0; ${If()} { ${l} = 3 }; while ${l} < 9${on()} { ${add()}; ${l} += 1 }; j += ${l}`,
    () => `var ${l} = 0; for ${x} in 0..3 { while ${l} < 9 && ${l} < ${x} + ${rnd(3)} { ${add()}; ${l} += 1 }; ${If()} { ${l} -= 1 }; j += 1 }; j += ${l}`,
    () => `var ${l} = 0; for ${x} in 0..3 { while ${l} < 9 && ${l} + ${pick(['i', 'j'])} < ${x} + ${rnd(30)} { ${add()}; ${l} += 1 }; j += 1 }; j += ${l}`,
    () => `${If()} { var ${l} = 0; while ${l} < 5 { ${add()}; ${l} += 1 }; j += ${l} }`,
    () => `for ${l} in ${pick(['0', 'm - 9', 'big - 9'])}..${pick(['m', 'm - 9', 'big'])} { if ${l} > 40 { break }; ${add()} }`,
    () => `let ${l} = 0; var ${set()}; ${If()} { ${set()} } else { ${add(x)} }`,
    () => `let ${l} = 1; var ${set()}; ${If()} { ${set()} } else if ${some()} { ${set()} } else { ${set()} }; ${add(x)}`,
    () => `var ${l} = 0; var ${set()}; while ${l} < 6${on()} { ${add(x)}; ${If()} { ${set()} }; ${l} += 1 }`,
    () => `var ${l} = 0; var ${set()}; while ${l} < 6${on()} { ${l} += 1; ${If()} { ${set()} }; if ${some()} { break }; ${set()} }; ${add(x)}`,
    () => `var ${l} = 0; var ${set()}; while ${l} < 6${on()} { ${l} += 1; ${set()} }; ${add(x)}`,
    () => `var ${l} = 0; var ${set()}; while ${l} < 6 && ${some()} { ${l} += 1; ${If()} { ${set()}; ${add(x)} }; ${set()} }; ${add(x)}`,
  ])();
}
function stmts(v, d, loop) {
  const o = [], n = 1 + rnd(3); v = { f: [...v.f], i: [...v.i], b: [...v.b], sf: [...v.sf], si: [...v.si], sb: [...v.sb] };
  for (let k = 0; k < n; k++) {
    const r = rnd(d > 0 ? 11 : 8), x = 'v' + id++;
    if (!rnd(4)) { o.push(corner(v, x)); continue; }
    if (r === 0) { o.push(`let ${x} = ${F(v, 2)}`); v.f.push(x); } else if (r === 1) { o.push(`var ${x} = ${F(v, 1)}`); v.f.push(x); v.sf.push(x); }
    else if (r === 2 && v.si.length) o.push(`${pick(v.si)} ${pick(['=', '+=', '-='])} ${rnd(9) ? I(v, 1) : 'big'}`);
    else if (r === 3 && v.sb.length) o.push(`${pick(v.sb)} = ${B(v, 1)}`);
    else if (r < 6 && v.sf.length) o.push(`${pick(v.sf)} ${pick(['=', '=', '+=', '*=', '-='])} ${F(v, 2)}`);
    else if (r === 6 && loop) o.push(`if ${B(v, 1)} { ${pick(['break', 'break', stmts(v, 0, loop)])} }`);
    else if (r === 7) o.push(`if ${B(v, 1)} { ${stmts(v, d - 1, loop)} }${rnd(3) ? '' : ` else if ${B(v, 1)} { ${stmts(v, d - 1, loop)} }`}${rnd(4) ? ` else { ${stmts(v, d - 1, loop)} }` : ''}`);
    else if (r > 7) { const l = 'k' + id++, w = { ...v, i: [...v.i, l] };
      if (!rnd(4)) o.push(`for ${l} in ${pick(['0', '1', 'm - 5'])}..${pick(['m', '7', 'm + 2'])} { ${stmts(w, d - 1, true)} }`);      // as many rounds for all of them
      else if (rnd(2)) o.push(`for ${l} in ${pick(['0', '1', pick(v.i)])}..${pick(['m', '7', pick(v.i)])} { if ${l} > 60 || ${l} < -60 { break }; ${stmts(w, d - 1, true)} }`);
      else o.push(`var ${l} = 0; while ${l} < ${pick(['m', '9', 'm + 3'])}${rnd(2) ? ` && ${B(w, 1)}` : ''} { ${rnd(2) ? `${stmts(w, d - 1, true)}; ${l} += 1` : `${l} += ${1 + rnd(3)}; ${stmts(w, d - 1, true)}`} }${pick(['', '', `; j += ${l}`, `; a = float(${l})`])}`); }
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
    const inner = `var q = 0; while q < ${pick(['m', 'm', '12'])}${rnd(3) ? ` && ${B(v, 1)}` : ''} { ${stmts(v, 1, true)}; a = a * ${num()} + fi; q += 1 }${pick(['', '', '; j += q', '; b = float(q)', '; if q == m { j -= 1 }'])}`;
    out.push(`fn f${k}(n: int, m: int, p: float, big: int, out: [int]) -> float <fails> {\n  var tf = 0.0\n  var ti = 0\n  for i in ${pick(['0', '0', '3', '-9'])}..n {\n    ${body}\n    ${rnd(2) ? stmts(v, 1, false) + '\n    ' : ''}${inner}\n    ${rest()}\n  }\n  out[69] = ti\n  tf + float(ti)\n}`);
    out.push(`let o${k} = array(70, 0)\nprint(${k}, f${k}(${pick([0, 5, 8, 16, 37, 64])}, ${pick([1, 7, 20])}, ${pick(['0.3', '-1.25', '2.0'])}, ${pick(['5', '5', '5', '9007199254740975', '9223372036854775800'])}, o${k}) or -77.0, seen)\nprint(o${k})`);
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
      const want = L.join('\n').trim() + '|' + stop; let got = want, x = null; if (!at) fns += ok.length;
      if (c.ast.wasm && c.ast.wasm.error) { bad++; console.log('WebAssembly: ' + c.ast.wasm.error); }
      if (process.env.NATIVE !== '0') {
        const rep = S.nativeReport(c.ast); if (!rep.ok) { console.log('not native: ' + rep.reason); process.exit(1); }
        if (!at) wide += (rep.ir.match(/^lanes\.body\d+:/gm) || []).length;
        buildNative(S, rep, exe, { portable: k % 2 === 1 }); x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got = x.stdout.trim() + '|' + x.stderr.trim();
      }
      if (want !== got) { if (bad++ < 3) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH at line ${i + 1}:\n js     ${a[i]}\n native ${b[i]} (exit ${x.status})`); fs.writeFileSync(`/tmp/lanes_bad${bad}.spr`, src); } break; }
      for (const [name, o] of [['mixed', {}], ['all-wasm', { wasm: 'always' }]]) {        // the same loops as WebAssembly
        const M = []; let end = ''; try { const r = await S.run(src, { official: true, out: (l) => M.push(l), ...o }); if (!at && r.wasm) wasm += r.wasm.wide || 0; } catch (e) { end = e.message; }
        const g = M.join('\n').trim() + '|' + end;
        if (g !== want) { if (bad++ < 3) { const a = want.split('\n'), b = g.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH (${name}) at line ${i + 1}:\n js     ${a[i]}\n ${name} ${b[i]}`); fs.writeFileSync(`/tmp/lanes_bad${bad}.spr`, src); } break; }
      }
      if (!stop) break; stops++;
      at += L.filter((l) => /^\[/.test(l)).length + 1;
    }
  }
  // Loops that never end, for some of the eight or all of them: the program has to say so, as it does with one after the other
  const NEVER = {
    'all of them': 'var x = float(i) + 2.0; var k = 0; while x > 0.5 { x = x * 0.5 + 1.0; k += 1 }; t += float(k)',
    'one in eight': 'var x = float(i) - 1.5; var k = 0; while x < 1000.0 { x = x * 1.5; k += 1 }; t += float(k)', 'three in eight': 'var x = float(i) - 3.5; var k = 0; while x < 1000.0 { x = x * 1.5; k += 1 }; t += float(k)',
    'four in eight': 'var x = float(i) - 4.5; var k = 0; while x < 1000.0 { x = x * 1.5; k += 1 }; t += float(k)', 'five in eight': 'var x = float(i) - 5.5; var k = 0; while x < 1000.0 { x = x * 1.5; k += 1 }; t += float(k)',
    'a loop in a loop': 'var x = float(i); var y = 1.0; var k = 0; while x > 0.0 { y = x; var j = 0; while y < 100.0 { y = y * 1.5 - 1.0; j += 1 }; x = x - 1.0; k += 1 }; t += float(k) + y',
    'only the last ones': 'var x = 6.5 - float(i); while x < 1000.0 { x = x * 1.5 }; t += x', 'the last four': 'var x = 4.5 - float(i); while x < 1000.0 { x = x * 1.5 }; t += x', 'the last six': 'var x = 2.5 - float(i); while x < 1000.0 { x = x * 1.5 }; t += x', 'it stands still only after a while': 'var x = float(i) * 0.5; var y = 1e9 + 1.0; while y > 0.5 { y = if y > 2000.0 { y - 1e6 } else { 0.0 - x + x + 1.0 } }; t += y',
    'without a counter': 'var x = float(i) - 4.5; while x < 1000.0 { x = x * 1.5 }; t += x', 'nothing changes at all': 'var x = float(i) - 5.5; var y = 0.0; while x < 0.0 { y = y + 1.0 }; t += y', 'it ends up as no number': 'var x = float(i) - 5.5; while x < 3.0 || x != x { x = x * 1e300 * 1e300 * 0.0 }; t += x', 'half of them end up as no number': 'var x = float(i) - 1.5; while x < 3.0 || x != x { x = x * 1e300 * 1e300 * 0.0 }; t += x', 'none of them: one stands still, another goes on': 'var x = float(i); var y = 0.0; while 100.0 + x > y { x = x * 1.0; y = y + 0.5 }; t += x + y',
    'a loop in a loop, 64 rounds every time': 'var z = 0.0; while z < 5.0 { z = z + 1.0 }; var x = float(i) - 9.5 + z; while x < 1000.0 { var y = 0.0; while y < 64.0 { y = y + 1.0 }; x = x * 1.5 + y * 0.0 }; t += x',
    'it turns in a circle, and only then ends': 'var x = float(i); var y = 1.0; while y < 100.0 { x = 0.0 - x; y = y + 0.25 }; t += x * y',
    'none of them, without a counter': 'let a = float(i); var x = a; while abs(x * x - a) > 0.000001 * a { x = 0.5 * (x + a / x) }; t += x', 'none of them': 'var x = float(i) + 0.5; var k = 0; while x < 1e300 { x = x * 1.01; k += 1 }; t += float(k)',
  };
  for (const [name, body] of Object.entries(NEVER)) {
    const src = `fn f(n: int) -> float { var t = 0.0; for i in 1..n { ${body} }; t }\nprint(f(41))`, c = S.compile(src, {}), said = []; if (c.errors.length) { bad++; console.log(`not a program (${name}): ${c.errors[0].message}`); continue; }
    for (const o of [{ wasm: false }, {}, { wasm: 'always' }]) { const L = []; let stop = ''; try { await S.run(src, { ...o, out: (x) => L.push(x) }); } catch (e) { stop = e.message; } said.push(L.join('\n').trim() + '|' + stop); }
    if (!c.wasm || !c.wasm.wide) { bad++; console.log(`${name}: not several at a time in WebAssembly, that tests something else`); }
    if (process.env.NATIVE !== '0') {
      const rep = S.nativeReport(c.ast); if (!/^lanes\.body\d+:/m.test(rep.ir)) { bad++; console.log(`${name}: not eight at a time natively, that tests something else`); }
      buildNative(S, rep, exe, {}); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); said.push(x.stdout.trim() + '|' + x.stderr.trim());
    }
    if (said.some((x) => x !== said[0]) || /^none|only then/.test(name) !== !/never ends/.test(said[0])) { bad++; console.log(`WRONG (${name}): JavaScript, mixed, WebAssembly and native say\n  ${said.join('\n  ')}`); }
  }
  // Whole numbers that are multiplied in such a loop: past 2^53, and past 64 bits. And large ones that become floats
  for (const [name, body] of Object.entries({
    'multiplied in there': 'var x = 1.0 + float(i); var k = i; while x < 1e6 { x = x * 1.5; k *= 3 }; t += x + float(k % 1000)', 'multiplied by another': 'var x = 1.0 + float(i); var k = 1; while x < 1e6 { x = x * 1.5; k *= m }; t += x + float(k % 1000)',
    'as floats, beyond 2^51': 'var x = 1.0 + float(i); var k = i * 1000000 * 100000001; while x < 1e6 { x = x * 1.5 + float(k) * 0.0000000000001; k += 1 }; t += x', 'as floats, below -2^51': 'var x = 1.0 + float(i); var k = i * 1000000 * -100000001; while x < 1e6 { x = x * 1.5 + abs(float(k)) * 0.0000000000001; k -= 1 }; t += x', 'as floats, a small counter': 'var x = 1.0 + float(i); for k in -3..9 { if x > 90.0 { break }; x = abs(x * 1.5 + float(k) * 0.1) + 0.5 }; t += x',
    'too large': 'var x = 1.0 + float(i); var k = i; while x < 1e30 { x = x * 1.5; k *= 3 }; t += x + float(k % 1000)', 'not that large': 'var x = 1.0 + float(i); var k = i; while x < 1e3 { x = x * 1.5; k *= 3 }; t += x + float(k % 1000)',
  })) {
    const src = `fn f(n: int, m: int) -> float { var t = 0.0; for i in 1..n { ${body} }; t }\nprint(f(41, 3))`, c = S.compile(src, {}), said = []; if (c.errors.length) { bad++; console.log(`not a program (${name}): ${c.errors[0].message}`); continue; }
    for (const o of [{ wasm: false }, {}, { wasm: 'always' }]) { const L = []; let stop = ''; try { await S.run(src, { ...o, out: (x) => L.push(x) }); } catch (e) { stop = e.message; } said.push(L.join('\n').trim() + '|' + stop); }
    if (/^as floats/.test(name) && (!c.wasm || !c.wasm.wide)) { bad++; console.log(`${name}: not several at a time in WebAssembly, that tests something else`); }
    if (process.env.NATIVE !== '0') { const rep = S.nativeReport(c.ast); buildNative(S, rep, exe, {}); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); said.push(x.stdout.trim() + '|' + x.stderr.trim()); }
    if (said.some((x) => x !== said[0]) || (name === 'too large') !== /overflow/.test(said[0])) { bad++; console.log(`WRONG (${name}): JavaScript, mixed, WebAssembly and native say\n  ${said.join('\n  ')}`); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`lanes: ${N} programs, ${fns} functions, ${wide} loops run 8 rounds at a time natively and ${wasm} in WebAssembly (${stops} programs stopped by an overflow, ${dropped} functions didn't compile), ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
