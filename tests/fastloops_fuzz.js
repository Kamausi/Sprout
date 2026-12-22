// Random nested loops over arrays, native against JavaScript. Native runs loops as an unchecked copy
// when one test up front shows it's safe; indexes here often go out of range, the same array is often
// passed under two names, and many calls fail and must be rolled back. Needs clang.
//   node tests/fastloops_fuzz.js [programs] [seed]        (each program holds 30 functions)
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
let id = 0;
let tame = false;               // a tame function's indexes are nearly always in range
function ix(vars, d = 1) {
  if (tame && rnd(40)) return vars.length ? pick([pick(vars), pick(vars), `n - 1 - ${pick(vars)}`, String(rnd(5)), String(rnd(5))]) : String(rnd(3));
  const k = rnd(12), v = () => (vars.length ? pick(vars) : 'n - 1');
  if (k < 5) return v(); if (k === 5) return `${v()} + ${rnd(3)}`; if (k === 6) return `${v()} - ${rnd(3)}`;
  if (k === 7) return String(rnd(6)); if (k === 8) return `n - 1 - ${v()}`;
  if (k === 9 && d) return `${v()} * w + ${v()}`; if (k === 10) return `(${v()}) * ${1 + rnd(3)}`; return `k0 + ${v()}`;
}
const at = (vars) => `${pick(['a', 'b', 'c'])}[${ix(vars)}]`;
const val = (vars) => pick([() => at(vars), () => `(${at(vars)} + ${rnd(9)})`, () => `(${at(vars)} or ${rnd(9)})`, () => `(${at(vars)} - ${at(vars)})`, () => String(rnd(50)), () => (vars.length ? pick(vars) : '1'), () => `(${at(vars)} * 3 % 1009)`])();
const bound = (vars) => tame && rnd(30) ? pick(['n', 'n', 'len(a)', ...vars]) : pick(['n', 'n', 'n', 'n - 1', 'n + 1', 'len(a)', 'len(b)', 'w', ...(vars.length ? [vars[0], `${vars[0]} + 1`] : [])]);
const start = (vars) => tame && rnd(20) ? pick(['0', '0', '1', ...vars]) : pick(['0', '0', '0', '1', 'k0', ...(vars.length ? [vars[vars.length - 1], `${vars[vars.length - 1]} + 1`] : [])]);
function stmts(vars, d) {
  return Array.from({ length: 1 + rnd(3) }, () => {
    const k = rnd(d > 0 ? 11 : 8);
    if (k < 4) return `${pick(['a', 'b', 'c'])}[${ix(vars)}] ${pick(['=', '=', '+='])} ${val(vars)} % 100003`;
    if (k === 4) return `t = (t + ${val(vars)}) % 1000003`;
    if (k === 5) return `if ${val(vars)} > ${rnd(20)} { ${pick(['a', 'b', 'c'])}[${ix(vars)}] = ${val(vars)} % 5003 } else { t += 1 }`;
    if (k === 6) { const l = 'l' + id++; return `let ${l} = ${ix(vars)}; ${pick(['a', 'b', 'c'])}[${l}] = ${val(vars)} % 777`; }
    if (k === 7) return `if ${rnd(3) ? `t % ${3 + rnd(40)} == 0` : at(vars) + ' == 3'} { ${pick(['continue', 'break', 'return t', 'f = !f'])} }`;
    return loop(vars, d - 1);
  }).join('\n    ');
}
function loop(vars, d) {
  const v = 'i' + id++;
  if (rnd(5) < 2) {                // a counting while loop, up or down; sometimes something else moves v too
    const up = rnd(3) > 0, step = pick(['1', '1', '2', 'w', ...(vars.length ? [vars[0]] : [])]), odd = rnd(12) === 0 ? `; ${v} ${pick(['+=', '='])} ${rnd(3)}` : '';
    const from = up ? start(vars) : `${bound(vars)}${rnd(8) ? ' - 1' : ''}`, cond = up ? `${v} ${pick(['<', '<', '<='])} ${bound(vars)}${rnd(4) ? '' : ' - 1'}` : `${v} ${pick(['>=', '>=', '>'])} ${pick(['0', '0', '1'])}`;
    const body = stmts([...vars, v], d);   // capped, since a random step can be 0 or go the wrong way
    return `var ${v} = ${from}\n    var g${v} = 0\n    while ${cond}${rnd(3) ? '' : ' && t < 900000'} {\n    g${v} += 1; if g${v} > 40 { break }\n    ${body}${odd}\n    ${v} ${up ? '+=' : '-='} ${step}\n  }`;
  } return `for ${v} in ${start(vars)}..${bound(vars)} {\n    ${stmts([...vars, v], d)}\n  }`; }
function program() {
  const out = [];
  for (let k = 0; k < 30; k++) {
    tame = rnd(3) > 0;
    out.push(`fn f${k}(a: [int], b: [int], c: [int], n: int, w: int, k0: int) -> int <fails> {\n  var t = 0\n  var f = true\n  ${loop([], 2)}\n  t + (if f { 0 } else { 1 })\n}`);
    const A = ['p', 'q', 'r'], args = rnd(3) ? A : [pick(A), pick(A), pick(A)], n = tame ? pick([6, 6, 5, 1, 7]) : pick([0, 1, 5, 6, 6, 7]);
    const run = `f${k}(${args.join(', ')}, ${n}, ${1 + rnd(3)}, ${pick([0, 0, 1, 2, -1, '9223372036854775807'])})`;
    if (rnd(2)) {     // arrays made inside the attempt need no undo log: loops that write them may run unchecked
      out.push(`fn go${k}() -> int <fails> {\n  var p = [1, 2, 3, 4, 5, 6]\n  var q = [9, 8, 7, 6, 5, 4]\n  var r = array(${tame ? pick([6, 6, 6, 20, 5]) : pick([6, 6, 20, 3])}, 2)\n  let x = ${run}\n  print(${k}, x)\n  print(p, q, r)\n  x\n}\nprint(go${k}() or -77)`); continue;
    }
    out.push(`fn go${k}() {\n  var p = [1, 2, 3, 4, 5, 6]\n  var q = [9, 8, 7, 6, 5, 4]\n  var r = array(${tame ? pick([6, 6, 6, 20, 5]) : pick([6, 6, 20, 3])}, 2)\n  ${rnd(2) ? `print(${k}, ${run} or -77)` : `try { let x = ${run}; print(${k}, x)${rnd(2) ? '; if x % 2 == 0 { fail }' : ''} } else { print(${k}, "undone") }`}\n  print(p, q, r)\n}\ngo${k}()`);
  }
  return out.join('\n');
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fastloops-')), exe = path.join(dir, 'p'); let bad = 0, done = 0, skipped = 0, copies = 0, undone = 0, ran = 0;
  while (done < N) {
    // keep only functions that compile, so one bad draw doesn't waste a program
    let src = program();
    const c0 = S.compile(src, { official: true });
    if (c0.errors.length) {
      const parts = src.split(/\n(?=fn f\d)/); src = parts.filter((p) => !S.compile(p, { official: true }).errors.length).join('\n'); skipped += 1;
    }
    const c = S.compile(src, { official: true }); if (c.errors.length) continue;
    const L = []; let stop = '';
    try { await S.run(src, { official: true, wasm: false, out: (s) => L.push(s) }); } catch (e) { stop = e.message; }
    const rep = S.nativeReport(c.ast); if (!rep.ok) { console.log('not native: ' + rep.reason); process.exit(1); }
    copies += (rep.ir.match(/^loop\.fast\d+:/gm) || []).length;
    buildNative(S, rep, exe, { portable: !!process.env.VALGRIND });
    const x = process.env.VALGRIND ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', exe], { encoding: 'utf8' }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 });
    const want = L.join('\n').trim() + '|' + stop, got = x.stdout.trim() + '|' + x.stderr.trim();
    ran += (want.match(/^\d+ /gm) || []).length; undone += (want.match(/undone|-77/g) || []).length; done++;
    if (want !== got) { bad++; if (bad < 3) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`MISMATCH at line ${i}:\n js     ${a.slice(i - 1, i + 1).join(' // ')}\n native ${b.slice(i - 1, i + 1).join(' // ')} (exit ${x.status})`); fs.writeFileSync(`/tmp/fastloop_bad${bad}.sp`, src); } }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`fast loops: ${done} programs, ${ran} calls (${undone} failed and rolled back), ${copies} loops with an unchecked copy, ${bad} programs wrong`);
  process.exit(bad ? 1 : 0);
})();
