#!/usr/bin/env python3
"""The same four bugs in seven languages: what the compiler says, and what running it does.

  overflow  (a + b) / 2 for two large ints
  bounds    xs[len(xs)]
  divzero   total / count with count = 0
  loop      while i < n { i += step } with step = 0

Every program takes its zero from the command line (no arguments), so no compiler can see it
as a constant. Release builds, as the speed benchmarks use; a run counts as hung after 3 s.
Writes benchmarks/bugs/results.json; docs/benchmarks.md quotes it."""
import json, os, subprocess, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); O = os.path.join(HERE, 'other'); ROOT = os.path.dirname(os.path.dirname(HERE))
BIN = tempfile.mkdtemp(prefix='sprout-bugs-')
ENV = dict(os.environ); ENV.pop('JAVA_TOOL_OPTIONS', None); ENV.pop('_JAVA_OPTIONS', None)
BUGS = ['overflow', 'bounds', 'divzero', 'loop']
JAVA = {'overflow': 'Overflow', 'bounds': 'Bounds', 'divzero': 'Divzero', 'loop': 'Loop'}

def sh(cmd, timeout=60, cwd=None):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, env=ENV, timeout=timeout, cwd=cwd)
        return r.returncode, (r.stdout + r.stderr).strip()
    except subprocess.TimeoutExpired:
        return None, ''

def first(text, n=3):
    lines = [l for l in text.splitlines() if l.strip() and 'Picked up' not in l]
    return '\n'.join(lines[:n])

def build(lang, b):
    """-> (compile exit, compile output, command to run)"""
    if lang == 'C':
        c, o = sh(['clang', '-O2', '-Wall', '-Wextra', '-o', f'{BIN}/c_{b}', f'{O}/{b}.c'])
        return c, o, [f'{BIN}/c_{b}']
    if lang == 'Rust':
        c, o = sh(['rustc', '-O', '-o', f'{BIN}/rs_{b}', f'{O}/{b}.rs'])
        return c, o, [f'{BIN}/rs_{b}']
    if lang == 'Go':
        d = f'{O}/go/{b}'
        if not os.path.exists(f'{d}/go.mod'): sh(['go', 'mod', 'init', 'bug' + b], cwd=d)
        c, o = sh(['go', 'build', '-o', f'{BIN}/go_{b}', '.'], cwd=d)
        if c == 0:
            vc, vo = sh(['go', 'vet', '.'], cwd=d)
            o = (o + '\n' + vo).strip()
        return c, o, [f'{BIN}/go_{b}']
    if lang == 'Java':
        c, o = sh(['javac', '-Xlint:all', '-d', f'{BIN}/java', f'{O}/java/{JAVA[b]}.java'])
        return c, o, ['java', '-cp', f'{BIN}/java', JAVA[b]]
    if lang == 'JavaScript':
        return 0, '', ['node', f'{O}/{b}.js']
    if lang == 'Python':
        return 0, '', ['python3', f'{O}/{b}.py']

def sprout(b):
    """Sprout: the checker (every build), then the prover (`sprout-verify --all`)."""
    f = os.path.join(HERE, f'{b}.spr')
    c, o = sh(['node', '-e', f"""
const S = require('{ROOT}/src/load.js'); const fs = require('fs');
const src = fs.readFileSync('{f}', 'utf8'); const r = S.compile(src, {{ official: true }});
console.log(r.errors.length ? 'ERROR ' + r.errors[0].message : 'OK');"""])
    checker = o.strip()
    vc, vo = sh(['node', os.path.join(ROOT, 'bin', 'sprout-verify'), f, '--all'], timeout=120)
    found = [l.strip() for l in vo.splitlines() if l.startswith('error:') or 'help: counterexample' in l]
    out = {'checker': checker, 'prover': found}
    if checker == 'OK':   # it builds: what running it does, without the prover's help
        rc, o = sh(['node', os.path.join(ROOT, 'benchmarks', 'sprout_run.js'), f, 'js'], timeout=3)
        out['run_js'] = 'hung (killed after 3 s)' if rc is None else first('\n'.join(l for l in o.splitlines() if not l.startswith('compile:') and not l.startswith('    at ')), 2)
        rc, o = sh(['node', os.path.join(ROOT, 'benchmarks', 'sprout_run.js'), f, 'native', f'{BIN}/sp_{b}.path'], timeout=60)
        if rc == 0:
            rc, o = sh([open(f'{BIN}/sp_{b}.path').read().strip()], timeout=3)
            out['run_native'] = 'hung (killed after 3 s)' if rc is None else first(o, 1) + f' [exit {rc}]'
    return out

def main():
    res = {}
    for b in BUGS:
        res[b] = {'Sprout': sprout(b)}
        for lang in ['C', 'Rust', 'Go', 'Java', 'JavaScript', 'Python']:
            c, o, cmd = build(lang, b)
            entry = {'compile_exit': c, 'compile_says': first(o, 4)}
            if c == 0:
                rc, out = sh(cmd, timeout=3)
                entry['run_exit'] = rc
                entry['run_says'] = 'hung (killed after 3 s)' if rc is None else first(out, 2)
            res[b][lang] = entry
            print(f"{b:9} {lang:10} compile={c} run={entry.get('run_exit')} {entry.get('run_says', '')[:70]!r}", flush=True)
        print(f"{b:9} Sprout     {res[b]['Sprout']}", flush=True)
    json.dump(res, open(os.path.join(HERE, 'results.json'), 'w'), indent=1)

if __name__ == '__main__': main()
