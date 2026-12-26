// Random while-loops, run with the never-ends check and again without it (capped). A loop the check
// stops must be one the reference run never finishes; every other program must behave the same. Some of what decides is in structs: one
// that nobody writes to (q), one that may change (p), and ones that every round takes from a list, where they may change too.
//   node tests/loops_fuzz.js [programs] [seed]        (count 0: only the cases)
const S = require('../src/load.js');
const N = +(process.argv[2] || 3000); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const VARS = ['a', 'b', 'c'], READS = [...VARS, ...VARS, 'p.n', 'p.m', 'q.n'];
let fresh = 0; const dump = [];   // DUMP=file: save the programs that stop, with their output
const num = () => String(rnd(7) - 2).replace(/^-(\d)$/, '(0 - $1)');
function int(d) {
  const k = rnd(d > 0 ? 9 : 3);
  if (k < 2) return pick(READS); if (k === 2) return num();
  if (k === 3) return `(${int(d - 1)} % 5)`; if (k === 4) return `len(xs)`; if (k === 5) return `(xs[${int(d - 1)}] or ${num()})`;
  if (k === 6) return `(${int(d - 1)} / ${int(d - 1)} or ${num()})`;
  return `(${int(d - 1)} ${pick(['+', '-', '*'])} ${int(d - 1)})`;
}
const cond = () => { const k = rnd(6); const c = `${int(1)} ${pick(['<', '<=', '>', '!=', '=='])} ${int(1)}`; return k === 0 ? 'f' : k === 1 ? `(${c} && f)` : k === 2 ? `(${c} || ${int(0)} < ${num()})` : c; };
function stmt(d, inLoop) {
  const k = rnd(d > 0 ? 17 : 8);
  if (k < 3) return `${pick(VARS)} ${pick(['=', '+=', '-='])} ${int(1)}`;
  if (k === 3) return `f = ${pick(['!f', 'true', 'false', `(${cond()})`])}`;
  if (k === 4) return `try { xs[${int(0)}] = ${int(1)} } else { ${pick(VARS)} = ${int(0)} }`;
  if (k === 5) return pick([`push(xs, ${int(0)})`, `${pick(VARS)} = pop(xs) or ${num()}`]);
  if (k === 6) return `total += 1`;
  if (k === 7) return pick([`p.n ${pick(['=', '+='])} ${int(1)}`, `p.n = ${int(0)}`, `p = q`, `p = P { n: ${int(0)}, m: ${int(0)} }`, `total += p.m`, `try { ps[${int(0)}].${pick(['n', 'm'])} ${pick(['=', '+='])} ${int(0)} } else { total += 1 }`, `try { ps[${rnd(2)}] = ${pick(['p', 'q'])} } else { total += 1 }`]);
  if (k > 14) {
    const v = 'e' + fresh++, use = pick([`${pick(VARS)} = ${v}.n`, `if ${v}.n ${pick(['<', '>', '=='])} ${int(0)} { ${body(d - 1, inLoop)} }`, `if ${v}.m > ${int(0)} { ${inLoop ? pick(['break', 'continue']) : 'total += 1'} }`]);
    return rnd(3) ? `let ${v} = ps[${int(0)}] or q; ${use}` : `try { let ${v} = ps[${int(0)}]; ${use}; ps[${rnd(2)}] = ${pick(['p', 'q', v])} } else { ${pick(VARS)} += 1 }`;
  }
  if (k === 8 || k === 9) return `if ${cond()} { ${body(d - 1, inLoop)} } else { ${body(d - 1, inLoop)} }`;
  if (k === 10) return `if ${cond()} { ${pick(['break', 'break', 'continue', 'return total'])} }`;
  if (k === 11) { const v = 't' + fresh++; return `let ${v} = ${int(1)}; ${pick(VARS)} = ${v}`; }
  if (k === 12) { const v = 'i' + fresh++; return `for ${v} in 0..${1 + rnd(3)} { ${pick(VARS)} += ${v} }`; }
  if (k === 13) return `while ${cond()} { ${body(d - 1, true)} }`;
  return `try { ${body(d - 1, inLoop)}; if ${cond()} { fail } } else { total += 1 }`;
}
// Loops for rules that random ones hardly ever need: [the loop, whether it goes on and on, and the check has to know it]. a is 1, b is 2, q.n is 9, p.n is 2, ps[0].n is 3
const CASES = [
  ['while a < q.n { total += 1 }', true], ['while a < p.n { b = a }', true], ['while a < p.n { p.m += 1; b = 7 }', true], ['while q.n > 3 { let e = q; b = e.m }', true],
  ['while a < 5 { if p.n > 5 { break }; p.n += 1 }', false], ['while a < p.n { p.n = p.n - 1 }', false], ['while a < 5 { if p.n > 5 { break }; p = q }', false],
  ['while a < 5 { if p.n > 5 { break }; p = P { n: p.n + 1, m: 0 } }', false], ['while a < 5 { for i in 0..2 { if p.n > 5 { a = 9 }; p.n += i } }', false],
  ['while a < 5 { try { let e = ps[0]; if e.n > 5 { break }; ps[0] = q } else { b += 1 } }', false], ['while a < 5 { try { let e = ps[0]; if e.n > 5 { break }; ps[0].n += 1 } else { b += 1 } }', false],
  ['while a < 5 { let e = p; if e.n > 5 { break }; p = q }', false], ['while a < 5 { let e = ps[a] or q; if e.n > 5 { break }; a += 1 }', false],
  ['while a < 5 { try { let e = ps[a - 1]; if e.n > 5 { break }; a += 1 } else { break } }', false],
];
const whole = (loop, args) => `struct P { n: int, m: int }\nfn g(a0: int, b0: int, xs: [int], q: P, ps: [P]) -> int {\n  var p = P { n: b0, m: a0 }\n  var a = a0\n  var b = b0\n  var c = 1\n  var f = true\n  var total = 0\n  ${loop}\n  a * 7 % 1000 + b * 3 % 1000 + total\n}\nprint(g(${args}))\n`;
const body = (d, l) => Array.from({ length: 1 + rnd(3) }, () => stmt(d, l)).join('; ');
const check = S.stuckVars;
function build(src, on) {
  S.stuckVars = on ? check : () => null;
  const r = S.compile(src, { official: true, wasm: false }); S.stuckVars = check;
  return r.errors.length ? null : r.js.replace(/while \((.*)\) \{$/gm, (m) => `${m} if (++$host.n > 4000) throw new Error('CAP');`);
}
async function exec(js) {
  const out = [], host = { n: 0 };
  try { await new Function('$out', '$host', '$fs', js)((s) => out.push(s), host, null); } catch (e) { out.push(/never ends/.test(e.message) ? 'STUCK' : /CAP/.test(e.message) ? 'CAP' : /overflow/.test(e.message) ? 'OVERFLOW' : 'ERR ' + e.message); }
  return out.join('\n');
}
(async () => {
  let ran = 0, stuck = 0, capped = 0, bad = 0, invalid = 0;
  for (const [loop, stops] of CASES) {
    const src = whole(loop, '1, 2, [3, 0, 1], P { n: 9, m: 1 }, [P { n: 3, m: 1 }, P { n: 4, m: 2 }]'), A = build(src, true), B = build(src, false); if (!A) { bad++; console.log(`not a program: ${loop}`); continue; }
    const a = await exec(A), b = await exec(B); if (stops ? a !== 'STUCK' || b !== 'CAP' : a !== b || b === 'CAP') { bad++; console.log(`WRONG case, checked=${a} reference=${b}: ${loop}`); }
  }
  while (ran < N) {
    const src = whole(`while ${cond()} { ${body(2, true)} }`, `${rnd(9) - 3}, ${rnd(9)}, [3, 0, ${rnd(5)}], P { n: ${rnd(5)}, m: ${rnd(3)} }, [P { n: ${rnd(4)}, m: 1 }, P { n: 2, m: ${rnd(4)} }]`);
    const A = build(src, true), B = build(src, false);
    if (!A || !B) { if (++invalid > N * 20) { console.log('generator makes too few valid programs'); process.exit(1); } continue; }
    ran++; if (process.env.DUMP) dump.push(src);
    const a = await exec(A), b = await exec(B); if (process.env.DUMP) { if (a === 'CAP') dump.pop(); else dump[dump.length - 1] = [src, a]; }
    if (a === 'STUCK') stuck++; if (b === 'CAP') capped++;
    if (a === 'STUCK' ? !(b === 'CAP' || b === 'OVERFLOW') : a !== b) { bad++; if (bad < 4) console.log(`MISMATCH checked=${a} reference=${b}\n${src}`); }
  }
  console.log(`loop fuzz: ${CASES.length} cases and ${ran} programs, ${bad} wrong; ${capped} never finished, ${stuck} of them caught by the check (${invalid} generated programs didn't compile)`);
  if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, JSON.stringify(dump));
  process.exit(bad ? 1 : 0);
})();
