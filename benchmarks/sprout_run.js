// A Sprout program on one backend: js (no WebAssembly), mixed (typed code as WebAssembly), or native (LLVM + clang).
//   node benchmarks/sprout_run.js file.spr js            runs it (or mixed)
//   node benchmarks/sprout_run.js file.spr js out.js     writes it as one JavaScript file with no compiler in it, as `sprout build --js` does (that's
//                                                       mixed): run.py times `node out.js`
//   node benchmarks/sprout_run.js file.spr native        builds it, and prints where the executable is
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
    const t0 = process.hrtime.bigint(), c = wrong(require('../src/script.js').script(S, code, { ...o, name: require('path').basename(file) }));
    console.error(`compile: ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(1)} ms`);
    fs.writeFileSync(to, c.text);
    return;
  }
  try { wrong(await S.run(code, o)); }
  catch (e) { console.log(String(e.message || e)); process.exit(3); }   // a broken contract, like native's exit 3
})();
