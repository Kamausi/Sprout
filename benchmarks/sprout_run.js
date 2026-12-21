// Run a Sprout program on one backend: js (no WebAssembly), mixed (typed code as WebAssembly), or
// native (LLVM + clang). Prints the program's output, then the run time on stderr as "time: N ms".
const fs = require('fs'), cp = require('child_process'), path = require('path');
const S = require('../src/load.js');
const [file, mode] = process.argv.slice(2);
const code = fs.readFileSync(file, 'utf8');
(async () => {
  if (mode === 'native') {
    const c = S.compile(code, { official: true });
    if (c.errors.length) { console.error(c.errors.map((e) => e.message).join('\n')); process.exit(1); }
    const rep = S.nativeReport(c.ast);
    if (!rep.ok) { console.error('not native: ' + rep.reason); process.exit(2); }
    const d = fs.mkdtempSync('/tmp/sprout-bench-');
    fs.writeFileSync(d + '/p.ll', rep.ir); fs.writeFileSync(d + '/rt.c', S.C_RUNTIME);
    const b = cp.spawnSync('clang', ['-O2', '-w', '-march=native', '-Wno-override-module', '-o', d + '/a.out', d + '/p.ll', d + '/rt.c', '-lm'], { encoding: 'utf8' });
    if (b.status) { console.error(b.stderr); process.exit(1); }
    fs.writeFileSync(process.argv[4] || '/dev/null', d + '/a.out');
    console.log(d + '/a.out');      // the runner times the binary itself
    return;
  }
  // compile once on its own to measure it, then compile + run; the run time is the difference
  const c0 = process.hrtime.bigint();
  S.compile(code, { official: true, wasm: mode !== 'js' });
  const compileMs = Number(process.hrtime.bigint() - c0) / 1e6;
  const t0 = process.hrtime.bigint();
  let r;
  try { r = await S.run(code, { official: true, wasm: mode !== 'js', wasmNoChunk: !!process.env.SPROUT_NOCHUNK }); }
  catch (e) { console.log(String(e.message || e)); process.exit(3); }   // a broken contract, like native's exit 3
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.errors.length) { console.error(r.errors.map((e) => e.message).join('\n')); process.exit(1); }
  console.error(`compile: ${compileMs.toFixed(1)} ms  run: ${Math.max(0, ms - compileMs).toFixed(1)} ms` + (mode === 'mixed' && r.wasm ? `  wasm: ${(r.wasm.fns || []).join(',')}` : ''));
})();
