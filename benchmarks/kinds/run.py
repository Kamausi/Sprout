#!/usr/bin/env python3
"""Thirty-four more kinds of programs in Sprout, C, Rust and JavaScript: where is Sprout ahead, and where isn't it yet?

Every program prints one number, and a time only counts if all of them print the same. Times are for the whole command, starting up
included: the best of ROUNDS runs, taking turns. Writes benchmarks/kinds/results.json; benchmarks/report.py puts it in docs/benchmarks.md.

    python3 benchmarks/kinds/run.py [rounds, 9 if left out] [names...]      with names: only those, the other results stay as they were"""
import json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
K = os.path.dirname(os.path.abspath(__file__)); B = os.path.dirname(K); BIN = '/tmp/sprout-bench-bin/kinds'; os.makedirs(BIN, exist_ok=True)
args = sys.argv[1:]; ROUNDS = int(args.pop(0)) if args and args[0].isdigit() else 9
ALL = sorted(f[:-4] for f in os.listdir(K) if f.endswith('.spr')); names = args or ALL
def sh(*cmd): return subprocess.run(cmd, capture_output=True, text=True)
def must(r, what):
    if r.returncode: sys.exit(f'{what} failed: ' + (r.stderr or r.stdout)[:400])
    return r.stdout.strip()
def build(p):
    f = f'{K}/{p}'
    must(sh('clang', '-O3', '-march=native', '-ffp-contract=off', '-o', f'{BIN}/c_{p}', f + '.c', '-lm'), f'C {p}')
    must(sh('rustc', '-C', 'opt-level=3', '-C', 'target-cpu=native', '-A', 'warnings', '-o', f'{BIN}/rs_{p}', f + '.rs'), f'Rust {p}')
    os.replace(must(sh('node', f'{B}/sprout_run.js', f + '.spr', 'native'), f'Sprout {p}'), f'{BIN}/sp_{p}')
    must(sh('node', f'{B}/sprout_run.js', f + '.spr', 'mixed', f'{BIN}/sp_{p}.js'), f'Sprout for the web, {p}')
must(sh('node', f'{B}/sprout_run.js', f'{B}/programs/fib.spr', 'native'), 'fib')   # the C runtime, once, before several builds want it at the same time
with ThreadPoolExecutor(3) as pool: list(pool.map(build, names))
COLUMNS = {'Sprout native': lambda p: [f'{BIN}/sp_{p}'], 'Sprout web': lambda p: ['node', f'{BIN}/sp_{p}.js'],
           'C': lambda p: [f'{BIN}/c_{p}'], 'Rust': lambda p: [f'{BIN}/rs_{p}'], 'JavaScript': lambda p: ['node', f'{K}/{p}.js']}
out = f'{K}/results.json'; res = json.load(open(out))['results'] if args and os.path.exists(out) else {}
print('ms'.ljust(10) + ''.join(c.rjust(15) for c in COLUMNS))
for p in names:
    ms = {c: 1e9 for c in COLUMNS}; said = {}
    for _ in range(ROUNDS):
        for c, cmd in COLUMNS.items():
            t = time.perf_counter(); r = sh(*cmd(p)); d = (time.perf_counter() - t) * 1000
            said[c] = must(r, f'{c} {p}'); ms[c] = min(ms[c], d)
    if len(set(said.values())) != 1: sys.exit(f'{p}: not the same answers: {said}')
    res[p] = {c: round(v, 2) for c, v in ms.items()}
    print(p.ljust(10) + ''.join(f'{v:.1f}'.rjust(15) for v in ms.values()), flush=True)
json.dump({'rounds': ROUNDS, 'results': {p: res[p] for p in ALL if p in res}}, open(out, 'w'), indent=1)
