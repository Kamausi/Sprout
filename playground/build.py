# Builds the playground page (playground/index.html) from playground/template.html with the compiler,
# the built-in solver, contract examples and a Proofs tab that proves code on the device.
import re, json, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))   # run from the repo root

h = open('playground/template.html', encoding='utf-8').read()
ms = list(re.finditer(r'(<script[^>]*>)([\s\S]*?)(</script>)', h))
comp_old, ui = ms[0].group(2), ms[1].group(2)

def edit(s, old, new):
    assert s.count(old) == 1, old[:80]
    return s.replace(old, new)

# 1. compiler bundle: 0.4's modules in order, plus verify and the solver
order = ['lexer', 'parser', 'names', 'checker', 'sines', 'jsgen', 'comptime', 'ranges', 'calls', 'undo', 'lent', 'places', 'lanes', 'abreast', 'rows', 'small', 'stretch', 'vectors', 'inline', 'fields', 'middle', 'longer', 'fastloops', 'low', 'tidy', 'text', 'slim', 'wasm', 'shrink', 'live', 'page', 'flat', 'boxes', 'llvm', 'floatfacts', 'verify', 'smt', 'fmt', 'lint', 'index']
mods = '\n'.join(open(f'src/{m}.js').read().rstrip('\n') for m in order)
import glob
std = ''.join(f"Sprout.STDLIB[{json.dumps(os.path.basename(f)[:-4])}] = {json.dumps(open(f).read())};\n" for f in sorted(glob.glob('std/*.spr') + glob.glob('std/checked/*.spr')))
std += 'Sprout.PROVEN_STD = new Set([' + ', '.join(json.dumps(os.path.basename(f)[:-4]) for f in sorted(glob.glob('std/*.spr'))) + ']);\n'
comp = (mods + '\n' + open('src/stdlib_bundle.js').read() + '\n' + std).replace('</script', '<\\/script')
assert '<!--' not in comp, 'an opening HTML comment in the compiler would swallow the end of its script'
for m in ['comptime', 'fmt', 'lint']:  # untouched modules match the live page byte for byte
    assert open(f'src/{m}.js').read().rstrip('\n') in comp_old, m

# 2. examples: contracts and web pages go at the end, so saved selections keep their index
m = re.search(r'const EXAMPLES = (\[.*?\]);\n', ui, re.S)
ex = json.loads(m.group(1).replace('<\\/', '</'))
for n, title in [('proven', 'Contracts: proven for every input'), ('bugs', 'Contracts: bugs the prover finds'), ('arrays', 'Contracts: arrays and forall')]:
    ex.append({'name': title, 'code': open(f'examples/verify/{n}.spr').read()})
for n, title in [('list', 'Web page: a list'), ('moving', 'Web page: things that move')]:
    ex.append({'name': title, 'code': open(f'examples/pages/{n}.spr').read()})
ui = ui.replace(m.group(0), 'const EXAMPLES = ' + json.dumps(ex).replace('</', '<\\/') + ';\n')

# 3. Proofs tab: the built-in solver runs in a worker, on this device, as you type
ui = edit(ui, """  pane.classList.toggle('code', tab !== 'out');
  if (tab === 'out') pane.innerHTML = last.out;
  else if (tab === 'js') pane.textContent = last.js || '// fix the errors to see generated JavaScript';
  else pane.textContent = last.ir;
}""", """  pane.classList.toggle('code', tab !== 'out' && tab !== 'proof');
  if (tab === 'out') pane.innerHTML = last.out;
  else if (tab === 'js') pane.textContent = last.js || '// fix the errors to see generated JavaScript';
  else if (tab === 'proof') { pane.innerHTML = proof.html; prove(); }
  else pane.textContent = last.ir;
}
// Proofs: `sprout verify` in a Web Worker, so typing never waits on the solver. The worker runs the
// same compiler as this page (the sprout-compiler script) plus Sprout's built-in solver: nothing to install.
const proof = { html: '', code: null, worker: null };
function proofWorker() {
  const lib = document.getElementById('sprout-compiler').textContent;
  const job = `
onmessage = (e) => {
  const code = e.data;
  try {
    const r = Sprout.compile(code, { official: true });
    if (r.errors.length) { postMessage({ done: true, errors: r.errors.map((x) => Sprout.report(code, x)) }); return; }
    const v = Sprout.verifyAll(r.ast, code, 'main.spr', { progress: (i, n) => postMessage({ i, n }) });
    postMessage({ done: true, lines: v.lines, any: v.gen.fns.length > 0 });
  } catch (err) { postMessage({ done: true, crash: String(err && err.message || err) }); }
};`;
  return new Worker(URL.createObjectURL(new Blob([lib, job], { type: 'text/javascript' })));
}
function prove() {
  const code = src.value;
  if (proof.code === code) return;
  if (proof.worker) proof.worker.terminate();
  proof.code = code; proof.html = '<span class="dim">Proving on this device…</span>';
  if (tab === 'proof') pane.innerHTML = proof.html;
  let w;
  try { w = proof.worker = proofWorker(); }
  catch (e) { proof.html = '<span class="err">This browser blocked the background worker the prover needs.</span>'; if (tab === 'proof') pane.innerHTML = proof.html; return; }
  const t0 = performance.now();
  w.onmessage = (e) => {
    const d = e.data;
    if (!d.done) proof.html = `<span class="dim">Proving on this device… ${d.i + 1} of ${d.n} obligations</span>`;
    else {
      w.terminate(); if (proof.worker === w) proof.worker = null;
      if (d.crash) proof.html = '<span class="err">The prover stopped: ' + esc(d.crash) + '</span>';
      else if (d.errors) proof.html = '<span class="dim">Fix these errors first:</span>\\n\\n' + d.errors.map((x) => '<span class="err">' + esc(x) + '</span>').join('\\n\\n');
      else {
        const secs = ((performance.now() - t0) / 1000).toFixed(1);
        proof.html = (d.any ? `<span class="dim">Proved here, on this device, in ${secs} s: exact integers, no 64-bit overflow, and termination wherever there's a decreases clause.</span>\\n\\n` : '')
          + d.lines.map((l) => l.kind === 'error' ? '<span class="err">' + esc(l.text) + '</span>\\n' : l.kind === 'summary' ? (d.any ? '\\n' : '') + '<b>' + esc(l.text) + '</b>' : l.kind === 'ok' ? esc(l.text) : '<span class="dim">' + esc(l.text) + '</span>').join('\\n')
          + (d.any ? '' : '\\n\\n<span class="dim">Add requires, ensures, invariant or assert, and the prover checks it for every input. Try the two Contracts examples.</span>');
      }
    }
    if (tab === 'proof') pane.innerHTML = proof.html;
  };
  w.onerror = () => { proof.html = '<span class="err">The prover could not start in this browser.</span>'; if (tab === 'proof') pane.innerHTML = proof.html; };
  w.postMessage(code);
}
let proveTimer = 0;
src.addEventListener('input', () => { if (tab === 'proof') { clearTimeout(proveTimer); proveTimer = setTimeout(prove, 600); } });""")

# 4. HTML: tab, tour card, search text
tag = ms[0].group(1); assert tag == '<script>', tag
h2 = h[:ms[0].start(1)] + '<script id="sprout-compiler">' + comp + h[ms[0].end(2):ms[1].start(2)] + ui + h[ms[1].end(2):]
tab = '      <button role="tab" data-t="ir" aria-selected="false">LLVM IR</button>'
h2 = edit(h2, tab, tab + '\n      <button role="tab" data-t="proof" aria-selected="false">Proofs</button>')
tour = '  <h2>One language, sketch to native</h2>\n'
h2 = edit(h2, tour, tour + '  <div><h3>Web pages, live as you type</h3><p><code>import page</code> and describe the page in a loop: no HTML, no JavaScript. Try the Web page examples and change something. <em>Copy as HTML</em> gives the whole page as one file.</p></div>\n  <div><h3>Contracts, proven on your device</h3><p><code>requires</code>, <code>ensures</code>, <code>invariant</code> and <code>assert</code> are checked while code runs, on every backend. The Proofs tab proves them for every input with Sprout\'s own solver, right in the browser. Integers are exact, every overflow is ruled out, and <code>decreases</code> proves loops and recursion always end. A failed proof comes with a counterexample, and proven checks are dropped from the build.</p></div>\n')
sm = re.search(r'<meta name="claude:search" content="([^"]*)">', h2)
txt = sm.group(1)
new = txt.replace('Write code in the editor,', 'A program can be a web page, shown live beside the code as it is typed. It also has contracts (requires, ensures, loop invariants) that are checked at runtime and proven in the browser by a built-in solver. Write code in the editor,', 1)
assert new != txt
h2 = h2.replace(sm.group(0), f'<meta name="claude:search" content="{new}">')
open('playground/index.html', 'w', encoding='utf-8').write(h2)
print('index.html', len(h2), 'bytes,', len(ex), 'examples')

# every script on the page must parse: a broken one blanks the whole playground
import subprocess
check = subprocess.run(['node', '-e', """
const h = require('fs').readFileSync('playground/index.html', 'utf8');
for (const m of h.matchAll(/<script([^>]*)>([\\s\\S]*?)<\\/script>/g)) if (!/type="module"/.test(m[1])) new Function(m[2]);
"""], capture_output=True, text=True)
assert check.returncode == 0, 'a script on the page does not parse:\n' + check.stderr[:600]
print('every script parses')
