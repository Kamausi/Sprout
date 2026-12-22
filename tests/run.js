#!/usr/bin/env node
// Sprout's tests: every example runs on the JS backend (with WebAssembly for typed code) and its
// output must match tests/expected; every file in examples/verify must prove (or fail to prove)
// exactly as tests/expected says; with clang installed, native builds must match too.
//   node tests/run.js            check everything
//   node tests/run.js --update   rewrite tests/expected from the current build
// The standard library (std/*.sp) must prove completely: its proven checks are dropped.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const S = require('../src/load.js');
const root = path.join(__dirname, '..'), exp = path.join(__dirname, 'expected');
const update = process.argv.includes('--update');
const norm = (s) => s.replace(/\d+(\.\d+)? ms/g, 'N ms');   // timings differ run to run
const sample = () => Object.fromEntries(Object.entries(S.SAMPLE_FILES || {}).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, 'base64'))]));
const hasClang = cp.spawnSync('clang', ['--version']).status === 0;
let pass = 0, fail = 0;
function check(name, got) {
  const f = path.join(exp, name);
  if (update) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, got); pass++; return; }
  const want = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  if (want === got) { pass++; return; }
  fail++; console.log(`FAIL ${name}\n--- expected\n${want}\n--- got\n${got}`);
}
function native(code) {
  const c = S.compile(code, { official: true }); if (c.errors.length) return null;
  const rep = S.nativeReport(c.ast); if (!rep.ok) return null;
  const d = fs.mkdtempSync('/tmp/sprout-');
  fs.writeFileSync(d + '/p.ll', rep.ir); fs.writeFileSync(d + '/rt.c', S.C_RUNTIME);
  const b = cp.spawnSync('clang', ['-O2', '-w', '-Wno-override-module', '-o', d + '/a.out', d + '/p.ll', d + '/rt.c', '-lm', ...(rep.libs || []).map((l) => '-l' + l)], { encoding: 'utf8' });
  if (b.status) { if ((rep.libs || []).length) return null; return 'clang refused it: ' + b.stderr.slice(0, 400); }   // null: a C library the machine doesn't have
  const o = cp.spawnSync(d + '/a.out', { encoding: 'utf8', cwd: d, timeout: 60000 });
  return norm((o.stdout + o.stderr).trim()) + `\n[exit ${o.status}]\n`;
}
(async () => {
  const dir = path.join(root, 'examples');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sp')).sort()) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    const runWith = async (o) => {
      const lines = [];
      try {
        const r = await S.run(code, { fs: S.memoryFS(sample()), official: true, out: (s) => lines.push(s), ...o });
        if (r.errors && r.errors.length) lines.push('ERRORS: ' + r.errors.map((e) => e.message).join(' | '));
      } catch (e) { lines.push('RUNTIME: ' + (e.message || e)); }
      return norm(lines.join('\n')) + '\n';
    };
    const got = await runWith({});
    check(`run/${f}.out`, got);
    // the same program on JavaScript alone, and with every function that can go to WebAssembly sent
    // there, must print exactly the same (examples that report which backend ran are exempt)
    if (!/^# (backend-report|native-only)/.test(code)) for (const [label, o] of [['JS only', { wasm: false }], ['all WebAssembly', { wasm: 'always' }]]) {
      const other = await runWith(o);
      if (other === got) pass++;
      else { fail++; console.log(`FAIL ${f} (${label}) differs from the default run\n--- default\n${got}--- ${label}\n${other}`); }
    }
    if (hasClang && !code.startsWith('# native-only')) { const n = native(code); if (n !== null) check(`native/${f}.out`, n); }
  }
  const vdir = path.join(dir, 'verify');
  for (const f of fs.readdirSync(vdir).filter((f) => f.endsWith('.sp')).sort()) {
    const code = fs.readFileSync(path.join(vdir, f), 'utf8');
    const c = S.compile(code, { official: true });
    const v = S.verifyAll(c.ast, code, f);
    check(`verify/${f}.out`, v.lines.map((l) => l.text).join('\n') + '\n');
  }
  // the standard library skips its own runtime checks, so every std module must prove completely
  const sdir = path.join(root, 'std');
  for (const f of fs.readdirSync(sdir).filter((f) => f.endsWith('.sp')).sort()) {
    const code = fs.readFileSync(path.join(sdir, f), 'utf8');
    const c = S.compile(code, { official: true });
    const v = S.verifyAll(c.ast, code, f);
    const unproven = v.broken + v.unknown, skipped = v.gen.fns.filter((x) => x.status !== 'verified').length;
    const ends = v.ending === v.gen.fns.length;
    if (!unproven && !skipped && ends) pass++;
    else { fail++; console.log(`FAIL std/${f}: ${unproven} unproven, ${skipped} not verifiable, ${v.gen.fns.length - v.ending} not proven to terminate\n` + v.lines.map((l) => l.text).join('\n')); }
  }
  // the web example must compile to WebAssembly whole: a function left out would only show in a browser
  {
    const w = S.webModule(fs.readFileSync(path.join(root, 'examples/web/town.sp'), 'utf8'), { name: 'town.sp' });
    if (!w.errors.length && !w.skipped.length) pass++;
    else { fail++; console.log('FAIL web/town.sp: ' + (w.errors[0] || w.skipped[0].name + ': ' + w.skipped[0].reason)); }
  }
  // ---- the command line: the same program run and built must print the same; bad input exits non-zero
  {
    const cp = require('child_process'), os = require('os'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-cli-'));
    const bin = path.join(__dirname, '..', 'bin', 'sprout');
    const cli = (...a) => { const r = cp.spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8', cwd: d, env: { ...process.env, SPROUT_CACHE: path.join(d, 'cache') } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
    const expect = (name, ok, r) => { if (ok) pass++; else { fail++; console.log(`FAIL cli: ${name}\n${JSON.stringify(r)}`); } };
    fs.writeFileSync(path.join(d, 'shapes.sp'), 'fn area(w: int, h: int) -> int { w * h }\n');
    fs.writeFileSync(path.join(d, 'main.sp'), 'import shapes\nprint(shapes.area(6, 7))\nwrite_file("note.txt", "hi")\nprint(text(read_file("note.txt")) or "none", exists("nope.txt"))\n');
    fs.writeFileSync(path.join(d, 'bad.sp'), 'print(1 +)\n');
    fs.writeFileSync(path.join(d, 'over.sp'), 'fn avg(a: int, b: int) -> int <pure> { (a + b) / 2 }\nprint(avg(1, 3))\n');
    let r = cli('run', 'main.sp'); expect('run', r.code === 0 && r.out === '42\nhi false\n', r);
    r = cli('check', 'bad.sp'); expect('check reports errors', r.code === 1 && /unexpected/.test(r.err), r);
    r = cli('verify', 'over.sp', '--all'); expect('verify finds overflow', r.code === 1 && /overflow/.test(r.out), r);
    r = cli('run', 'gone.sp'); expect('missing file', r.code === 1 && /can't read/.test(r.err), r);
    r = cli('nonsense'); expect('unknown command', r.code === 1, r);
    if (cp.spawnSync('clang', ['--version']).status === 0) for (const k of ['first build', 'cached build', 'portable build']) {
      r = cli('build', 'main.sp', '-o', 'prog', ...(k === 'portable build' ? ['--portable'] : [])); const x = cp.spawnSync(path.join(d, 'prog'), { encoding: 'utf8', cwd: d });
      expect(k, r.code === 0 && x.stdout === '42\nhi false\n', { r, out: x.stdout });
    }
    fs.rmSync(d, { recursive: true, force: true });
  }
  console.log(`${pass} passed, ${fail} failed${hasClang ? '' : ' (no clang: native builds skipped)'}`);
  process.exit(fail ? 1 : 0);
})();
