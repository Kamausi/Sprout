#!/usr/bin/env python3
"""Sprout next to Blood (https://github.com/anomalyco/blood): the seven programs natively and as
WebAssembly, and the four bugs.   python3 benchmarks/blood.py [ROUNDS]   (default 5; about 2 minutes)

Needs `blood` on PATH (or BLOOD=...), clang and node. Its WebAssembly output needs clang 20 or newer
and wasm-ld: BLOOD_CC and BLOOD_WASM_LD, or they're looked for in /usr/lib/llvm-*. Writes blood.json."""
import glob, json, os, re, shutil, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
B = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(B); W = '/tmp/sprout-blood'
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.join(B, 'more')); import run as M
BLOOD = os.environ.get('BLOOD') or shutil.which('blood') or sys.exit('blood is not installed')
PROGRAMS, BUGS, ROUNDS = M.PROGRAMS, ['overflow', 'bounds', 'divzero', 'loop'], int(sys.argv[1]) if len(sys.argv) > 1 else 5
shutil.rmtree(W, ignore_errors=True); os.makedirs(W)
def newest(tool): return max(glob.glob(f'/usr/lib/llvm-*/bin/{tool}'), key=lambda p: int(re.search(r'llvm-(\d+)', p)[1]), default='')
CC, LD = os.environ.get('BLOOD_CC') or newest('clang'), os.environ.get('BLOOD_WASM_LD') or newest('wasm-ld')
def sh(cmd, cwd=None, env={}, timeout=600): return subprocess.run(cmd, capture_output=True, text=True, cwd=cwd, env=dict(os.environ, **env), timeout=timeout)
def must(r, what):
    if r.returncode: sys.exit(f'{what} did not build:\n{(r.stdout + r.stderr)[-1500:]}')
read = lambda *p: open(os.path.join(B, *p)).read()
def write(p, s): os.makedirs(os.path.dirname(p), exist_ok=True); open(p, 'w').write(s)

# Each Blood program is built in a package of its own, with its own store, so builds can run side by side.
def program(p, end=''): s = read('other', 'blood', p + '.blood'); return s[:s.index('pub fn main()')] + end
def package(d, src, name, entry):
    if name == 'sort': write(f'{d}/quicksort.blood', program('quicksort'))   # it makes its numbers with that one
    write(f'{d}/{name}.blood', src); write(f'{d}/package.blood', f'Package {{\n    name: "{entry[0]}"\n    {entry[1]}\n}}\n')
def native(p):
    d = f'{W}/n_{p}'; package(d, read('other', 'blood', p + '.blood'), p, ('bench', f'entry: "bench.{p}.main"'))
    must(sh([BLOOD, 'build', f'bench.{p}.main', '-o', f'{W}/blood_{p}'], d), p)
    must(sh([BLOOD, 'build', f'bench.{p}.main', '--opt', '3', '--lto', 'full', '-o', f'{W}/tuned_{p}'], d, {'BLOOD_CPU': 'native'}), p)
    must(sh([f'{ROOT}/bin/sprout', 'build', f'{B}/programs/{p}.spr', '-o', f'{W}/sprout_{p}']), p)
    must(sh(['clang', '-O2', '-march=native', '-ffp-contract=off', f'{B}/other/{p}.c', '-o', f'{W}/c_{p}', '-lm']), p)
# On the web a program is one exported function that gives its answer (nbody: its two answers added up).
def web(p):
    d = f'{W}/w_{p}'
    body = 'let r = run()\n r.0 + r.1' if p == 'nbody' else 'run()'
    package(d, program(p) + f'@export("go") pub fn go() -> i64 {{ {body} }}\n', p, ('bench', 'ffi: Ffi { symbols: ["go", "root"] }'))
    write(f'{d}/root.blood', f'namespace bench\n\n@export("root") pub fn root() -> i64 {{ bench.{p}.go() }}\n')
    must(sh([BLOOD, 'build', 'bench.root', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '-o', f'{W}/{p}.wasm'], d, {'BLOOD_CC': CC, 'BLOOD_WASM_LD': LD}), p)
    s = read('programs', p + '.spr'); a = s.rindex('print('); call = s[a + 6:s.rindex(')')].split(' or ')[0]
    write(f'{W}/{p}.spr', s[:a] + (f'fn go() -> int {{ let r = {call} or []; (r[0] or 0) + (r[1] or 0) }}\n' if p == 'nbody' else f'fn go() -> int <fails> {{ {call} }}\n'))
    if p != 'words': must(sh([f'{ROOT}/bin/sprout', 'build', f'{W}/{p}.spr', '--web', '-o', f'{W}/{p}.mjs']), p)
write(f'{W}/run.mjs', '''import fs from 'fs'; import { createRequire } from 'module';
const [who, p, root] = process.argv.slice(2), W = import.meta.dirname; let go;
if (who === 'blood') { const e = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(`${W}/${p}.wasm`)), {}).exports; if (e.__wasm_call_ctors) e.__wasm_call_ctors(); go = e.go; }
else if (p === 'words') go = (await createRequire(import.meta.url)(root + '/src/load.js').load(fs.readFileSync(`${W}/${p}.spr`, 'utf8'))).fns.go;
else go = (await (await import(`${W}/${p}.mjs`)).default()).fns.go;
const t = []; let r; for (let i = 0; i < 3; i++) { const a = performance.now(); r = go(); t.push(performance.now() - a); }
console.log(JSON.stringify([String(r), t[0], Math.min(...t)]));''')
def bug(b):
    d = f'{W}/b_{b}'; package(d, read('bugs', 'other', 'blood', b + '.blood'), b, ('bugs', f'entry: "bugs.{b}.main"'))
    r = sh([BLOOD, 'build', f'bugs.{b}.main', '-o', f'{W}/bug_{b}'], d)
    if r.returncode: return b, {'build': (r.stdout + r.stderr)[-600:]}
    try: q = sh([f'{W}/bug_{b}'], timeout=3); return b, {'exit': q.returncode, 'out': q.stdout.strip()[:120], 'err': q.stderr.strip()[:200]}
    except subprocess.TimeoutExpired: return b, {'exit': None}

with ThreadPoolExecutor(3) as ex: list(ex.map(native, PROGRAMS)); list(ex.map(web, PROGRAMS)); bugs = dict(ex.map(bug, BUGS))
who = ['sprout', 'blood', 'tuned', 'c']; N = {p: {} for p in PROGRAMS}; WEB = {p: {} for p in PROGRAMS}
squash = lambda s: re.sub(r'\s', '', s)
for _ in range(ROUNDS):
    for p in PROGRAMS:
        for k in who:
            t = time.perf_counter(); r = sh([f'{W}/{k}_{p}']); ms = (time.perf_counter() - t) * 1000
            if squash(r.stdout) != squash(M.EXPECT[p]): sys.exit(f'{k} {p}: wrong answer {r.stdout!r}')
            N[p][k] = min(ms, N[p].get(k, 1e9))
        for k in ['sprout', 'blood']:
            r = sh(['node', f'{W}/run.mjs', k, p, ROOT]); ans, first, best = json.loads(r.stdout or sys.exit(f'{k} {p}: {r.stderr[-600:]}'))
            if ans != (str(sum(json.loads(M.EXPECT[p]))) if p == 'nbody' else M.EXPECT[p]): sys.exit(f'{k} {p}, web: wrong answer {ans}')
            o = WEB[p].setdefault(k, {'first': 1e9, 'best': 1e9}); o['first'] = min(o['first'], first); o['best'] = min(o['best'], best)
import gzip
zipped = lambda f: len(gzip.compress(open(f, 'rb').read(), 9))
res = {'versions': {'blood': sh([BLOOD, '--version']).stdout.split('(')[0].strip(), 'clang': sh(['clang', '--version']).stdout.splitlines()[0], 'web clang': sh([CC, '--version']).stdout.splitlines()[0]}, 'rounds': ROUNDS,
       'native': N, 'web': WEB, 'bugs': bugs, 'fib_gzip': {'sprout': zipped(f'{W}/fib.mjs'), 'blood': zipped(f'{W}/fib.wasm')}, 'exe_bytes': {k: os.path.getsize(f'{W}/{k}_words') for k in who}}
json.dump(res, open(f'{B}/blood.json', 'w'), indent=1)
print('ms'.ljust(12) + ''.join(k.rjust(9) for k in who) + '   web: sprout    blood   (first call)')
for p in PROGRAMS: print(p.ljust(12) + ''.join(f'{N[p][k]:9.1f}' for k in who) + '   ' + ''.join(f"{WEB[p][k]['best']:11.0f} ({WEB[p][k]['first']:.0f})" for k in ['sprout', 'blood']))
print(json.dumps(bugs, indent=1)); print(res['fib_gzip'], res['exe_bytes'], res['versions'])
