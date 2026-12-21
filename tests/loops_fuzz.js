// Random while-loops, run with the never-ends check and again without it (capped). A loop the check
// stops must be one the reference run never finishes; every other program must behave the same.
//   node tests/loops_fuzz.js [programs] [seed]
const S = require('../src/load.js');
const N = +(process.argv[2] || 3000); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const VARS = ['a', 'b', 'c'];
let fresh = 0; const dump = [];   // DUMP=file: save the programs that stop, with their output
const num = () => String(rnd(7) - 2).replace(/^-(\d)$/, '(0 - $1)');
function int(d) {
  const k = rnd(d > 0 ? 9 : 3);
  if (k < 2) return pick(VARS); if (k === 2) return num();
  if (k === 3) return `(${int(d - 1)} % 5)`; if (k === 4) return `len(xs)`; if (k === 5) return `(xs[${int(d - 1)}] or ${num()})`;
  if (k === 6) return `(${int(d - 1)} / ${int(d - 1)} or ${num()})`;
  return `(${int(d - 1)} ${pick(['+', '-', '*'])} ${int(d - 1)})`;
}
const cond = () => { const k = rnd(6); const c = `${int(1)} ${pick(['<', '<=', '>', '!=', '=='])} ${int(1)}`; return k === 0 ? 'f' : k === 1 ? `(${c} && f)` : k === 2 ? `(${c} || ${int(0)} < ${num()})` : c; };
function stmt(d, inLoop) {
  const k = rnd(d > 0 ? 14 : 7);
  if (k < 3) return `${pick(VARS)} ${pick(['=', '+=', '-='])} ${int(1)}`;
  if (k === 3) return `f = ${pick(['!f', 'true', 'false', `(${cond()})`])}`;
  if (k === 4) return `try { xs[${int(0)}] = ${int(1)} } else { ${pick(VARS)} = ${int(0)} }`;
  if (k === 5) return pick([`push(xs, ${int(0)})`, `${pick(VARS)} = pop(xs) or ${num()}`]);
  if (k === 6) return `total += 1`;
  if (k === 7 || k === 8) return `if ${cond()} { ${body(d - 1, inLoop)} } else { ${body(d - 1, inLoop)} }`;
  if (k === 9) return `if ${cond()} { ${pick(['break', 'break', 'continue', 'return total'])} }`;
  if (k === 10) { const v = 't' + fresh++; return `let ${v} = ${int(1)}; ${pick(VARS)} = ${v}`; }
  if (k === 11) { const v = 'i' + fresh++; return `for ${v} in 0..${1 + rnd(3)} { ${pick(VARS)} += ${v} }`; }
  if (k === 12) return `while ${cond()} { ${body(d - 1, true)} }`;
  return `try { ${body(d - 1, inLoop)}; if ${cond()} { fail } } else { total += 1 }`;
}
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
  while (ran < N) {
    const src = `fn g(a0: int, b0: int, xs: [int]) -> int {\n  var a = a0\n  var b = b0\n  var c = 1\n  var f = true\n  var total = 0\n  while ${cond()} { ${body(2, true)} }\n  a * 7 % 1000 + b * 3 % 1000 + total\n}\nprint(g(${rnd(9) - 3}, ${rnd(9)}, [3, 0, ${rnd(5)}]))\n`;
    const A = build(src, true), B = build(src, false);
    if (!A || !B) { if (++invalid > N * 20) { console.log('generator makes too few valid programs'); process.exit(1); } continue; }
    ran++; if (process.env.DUMP) dump.push(src);
    const a = await exec(A), b = await exec(B); if (process.env.DUMP) { if (a === 'CAP') dump.pop(); else dump[dump.length - 1] = [src, a]; }
    if (a === 'STUCK') stuck++; if (b === 'CAP') capped++;
    if (a === 'STUCK' ? !(b === 'CAP' || b === 'OVERFLOW') : a !== b) { bad++; if (bad < 4) console.log(`MISMATCH checked=${a} reference=${b}\n${src}`); }
  }
  console.log(`loop fuzz: ${ran} programs, ${bad} wrong; ${capped} never finished, ${stuck} of them caught by the check (${invalid} generated programs didn't compile)`);
  if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, JSON.stringify(dump));
  process.exit(bad ? 1 : 0);
})();
