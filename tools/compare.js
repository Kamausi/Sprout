// Run one program on every backend and say where they differ. Native runs under valgrind if it's installed.
//   node tools/compare.js file.spr
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const src = fs.readFileSync(process.argv[2], 'utf8'), have = (c) => cp.spawnSync(c, ['--version']).status === 0, readFile = (p) => { try { return new Uint8Array(fs.readFileSync(p)); } catch { return null; } };
(async () => {
  const run = async (o) => { const L = []; let stop = ''; try { const r = await S.run(src, { official: true, readFile, out: (s) => L.push(s), ...o }); if (r.errors.length) { console.log(r.errors.map((e) => `${e.line}: ${e.message}`).join('\n')); process.exit(1); } } catch (e) { stop = e.message; } return L.join('\n').trim() + (stop ? '\n[stopped: ' + stop + ']' : ''); };
  const js = await run({ wasm: false }); console.log(js); let bad = 0;
  const say = (name, got) => { const same = got === js; bad += !same; console.log(`-- ${name}: ${same ? 'same' : 'DIFFERS\n' + got}`); };
  say('mixed', await run({})); say('all WebAssembly', await run({ wasm: 'always' }));
  const c = S.compile(src, { official: true, readFile, wasm: 'always' }), sk = c.wasm.skipped || []; if (sk.length) console.log('-- stay on JavaScript: ' + sk.map((s) => `${s.name} (${s.reason})`).join('; '));
  const rep = S.nativeReport(S.compile(src, { official: true, readFile }).ast);
  if (!rep.ok) console.log(`-- native: can't build it (line ${rep.line}: ${rep.reason})`);
  else if (!have('clang')) console.log('-- native: needs clang');
  else {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-')), exe = path.join(d, 'p'); buildNative(S, rep, exe, { portable: true, check: true });   // valgrind can't run every CPU's newest instructions
    const vg = have('valgrind'), x = vg ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=99', exe], { encoding: 'utf8' }) : cp.spawnSync(exe, { encoding: 'utf8' });
    const memory = (x.stderr.match(/^==\d+==.*$/gm) || []), err = x.stderr.replace(/^==\d+==.*\n?/gm, '').trim();
    say('native', x.stdout.trim() + (err ? '\n[stopped: ' + err + ']' : '')); if (memory.length) { bad++; console.log(memory.slice(0, 12).join('\n')); } else if (vg) console.log('-- memory: clean');
    fs.rmSync(d, { recursive: true, force: true });
  }
  process.exit(bad ? 1 : 0);
})();
