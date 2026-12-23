// A Sprout program on one backend: js (no WebAssembly), mixed (typed code as WebAssembly), or native (LLVM + clang).
//   node benchmarks/sprout_run.js file.sp js            runs it (or mixed)
//   node benchmarks/sprout_run.js file.sp js out.js     writes it as one JavaScript file with no compiler in it: run.py times `node out.js`
//   node benchmarks/sprout_run.js file.sp native        builds it, and prints where the executable is
const fs = require('fs');
const S = require('../src/load.js');
const [file, mode, to] = process.argv.slice(2);
const code = fs.readFileSync(file, 'utf8');
(async () => {
  const wrong = (r) => { if (r.errors.length) { console.error(r.errors.map((e) => e.message).join('\n')); process.exit(1); } return r; };
  if (mode === 'native') {
    const rep = S.nativeReport(wrong(S.compile(code, { official: true })).ast);
    if (!rep.ok) { console.error('not native: ' + rep.reason); process.exit(2); }
    const d = fs.mkdtempSync('/tmp/sprout-bench-');
    try { require('../src/native.js').buildNative(S, rep, d + '/a.out'); } catch (e) { console.error(e.message); process.exit(1); }
    fs.writeFileSync(to || '/dev/null', d + '/a.out');
    console.log(d + '/a.out');      // the runner times the binary itself
    return;
  }
  const o = { official: true, wasm: mode !== 'js' };
  if (to) {
    const t0 = process.hrtime.bigint(), c = wrong(S.compile(code, o)), js = S.shrink(c.js, (c.wasm && c.wasm.imports) || []);
    console.error(`compile: ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(1)} ms`);
    fs.writeFileSync(to, `const h = Object.create(null); for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === 'function') h[k] = Math[k];\n(function ($out, $host, $fs) {${js}\n})((s) => console.log(s), h, null);\n`);
    return;
  }
  try { wrong(await S.run(code, o)); }
  catch (e) { console.log(String(e.message || e)); process.exit(3); }   // a broken contract, like native's exit 3
})();
