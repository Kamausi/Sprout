#!/usr/bin/env python3
"""Run the same seven programs in Sprout (3 backends) and in C, Rust, Go, Java, JavaScript and Python.

Every program prints a checksum; a run only counts if its output matches the expected one.
Times are the fastest of 25 interleaved runs of a whole command, starting up included (of 2 for one that takes over
3 seconds, as some do in Python). Sprout's JS and mixed modes are compiled to one JavaScript file first (sprout_run.js), like the native
builds: what's timed is `node that-file.js`, next to `node file.js` for the JavaScript written by hand.
Writes benchmarks/results.json; report.py makes docs/benchmarks.md from it."""
import json, os, re, shutil, subprocess, sys, time, platform
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = os.path.join(ROOT, 'benchmarks'); O = os.path.join(B, 'other'); BIN = '/tmp/sprout-bench-bin'
os.makedirs(BIN, exist_ok=True)
PROGRAMS = ['fib', 'sieve', 'mandelbrot', 'nbody', 'quicksort', 'sort', 'words']
JAVA = {'fib': 'Fib', 'sieve': 'Sieve', 'mandelbrot': 'Mandelbrot', 'nbody': 'Nbody', 'quicksort': 'Quicksort', 'sort': 'Sort', 'words': 'Words'}
EXPECT = {'fib': '2178309', 'sieve': '1270607', 'mandelbrot': '254537', 'nbody': '[-169075164, -169026286]', 'quicksort': '278624831', 'sort': '278624831', 'words': '242500917'}
ENV = dict(os.environ); ENV.pop('JAVA_TOOL_OPTIONS', None); ENV.pop('_JAVA_OPTIONS', None)
ROUNDS = 25
def sh(cmd, **kw): return subprocess.run(cmd, capture_output=True, text=True, env=ENV, **kw)
def timed(cmd, timeout):
    t0 = time.perf_counter()
    try: r = sh(cmd, timeout=timeout)
    except subprocess.TimeoutExpired: return None, 'timeout', ''
    return (time.perf_counter() - t0) * 1000, r.stdout.strip(), r.stderr
def best(cmd, runs, timeout):
    times, out = [], None
    for _ in range(runs):
        ms, out, err = timed(cmd, timeout)
        if ms is None: return None, 'timeout'
        times.append(ms)
    return min(times), out or 'error: ' + err.strip()[:200]
def build():
    log = {}
    def go(p):   # a copy with a line of its own: what Go has built before, it only hands back
        d = f'{BIN}/go/{p}'; shutil.copytree(f'{O}/go/{p}', d, dirs_exist_ok=True)
        with open(f'{d}/main.go', 'a') as f: f.write(f'\n// {time.time()}\n')
        t0 = time.perf_counter(); sh(['go', 'build', '-o', f'{BIN}/go_{p}', '.'], cwd=d); return (time.perf_counter() - t0) * 1000
    sh(['node', f'{B}/sprout_run.js', f'{B}/programs/fib.spr', 'native']); go('fib')   # fill the runtime cache, and Go's: every build after the first ever
    for p in PROGRAMS:
        t0 = time.perf_counter(); r = sh(['clang', '-O2', '-march=native', '-ffp-contract=off', '-o', f'{BIN}/c_{p}', f'{O}/{p}.c', '-lm']); log[('C', p)] = (time.perf_counter() - t0) * 1000
        t0 = time.perf_counter(); sh(['rustc', '-C', 'opt-level=3', '-C', 'target-cpu=native', '-o', f'{BIN}/rs_{p}', f'{O}/{p}.rs']); log[('Rust', p)] = (time.perf_counter() - t0) * 1000
        log[('Go', p)] = go(p)
        t0 = time.perf_counter(); r = sh(['node', f'{B}/sprout_run.js', f'{B}/programs/{p}.spr', 'native']); log[('Sprout native', p)] = (time.perf_counter() - t0) * 1000
        if r.returncode == 0: os.replace(r.stdout.strip(), f'{BIN}/sp_{p}')
        else: print('sprout native build failed', p, r.stderr[:300])
        for mode in ('mixed', 'js'):
            r = sh(['node', f'{B}/sprout_run.js', f'{B}/programs/{p}.spr', mode, f'{BIN}/sp_{p}.{mode}.js']); log[(f'Sprout {mode}', p)] = float(re.search(r'compile: ([\d.]+)', r.stderr)[1])
    t0 = time.perf_counter(); sh(['javac', '-d', f'{BIN}/java'] + [f'{O}/java/{c}.java' for c in JAVA.values()]); log['javac'] = (time.perf_counter() - t0) * 1000
    return log
def main():
    print('building...'); blog = build()
    impls = [      # command, seconds it may take
        ('Sprout native', lambda p: ([f'{BIN}/sp_{p}'], 120)),
        ('Sprout mixed (Wasm)', lambda p: (['node', f'{BIN}/sp_{p}.mixed.js'], 300)),
        ('Sprout JS', lambda p: (['node', '--max-old-space-size=3000', f'{BIN}/sp_{p}.js.js'], 300)),
        # not a fair column (browsers can't pass V8 flags): shows what mixed mode does once V8 optimizes the Wasm
        ('Sprout mixed, V8 optimizer forced', lambda p: (['node', '--no-liftoff', f'{BIN}/sp_{p}.mixed.js'], 300)),
        ('C', lambda p: ([f'{BIN}/c_{p}'], 120)),
        ('Rust', lambda p: ([f'{BIN}/rs_{p}'], 120)),
        ('Go', lambda p: ([f'{BIN}/go_{p}'], 120)),
        ('Java', lambda p: (['java', '-cp', f'{BIN}/java', JAVA[p]], 120)),
        ('JavaScript (Node)', lambda p: (['node', f'{O}/js/{p}.js'], 120)),
        ('Python', lambda p: (['python3', f'{O}/py/{p}.py'], 180)),
    ]
    res = {}; node = []
    # Shared machines have slow spells that last longer than a few runs. So the implementations take
    # turns, ROUNDS times each, and the best time counts: a slow spell then hits all of them, not one.
    for p in PROGRAMS:
        best_of = {}
        for k in range(ROUNDS):
            node.append(timed(['node', '-e', ''], 30)[0])
            for name, mk in impls:
                cmd, to = mk(p)
                if k and best_of[name]['ms'] is None or k > 1 and best_of[name]['ms'] > 3000: continue
                ms, out = best(cmd, 1, to)
                b = best_of.setdefault(name, {'ms': None, 'ok': True, 'out': None})
                if out != EXPECT[p]: b.update(ok=False, out=out)
                if ms is not None and (b['ms'] is None or ms < b['ms']): b['ms'] = ms
        res[p] = best_of
        for name, b in best_of.items():
            print(f'{p:11} {name:34} {("%.0f ms" % b["ms"]) if b["ms"] is not None else "-":>12} {"" if b["ok"] else "WRONG: " + str(b["out"])[:80]}', flush=True)
    # variants: the same task written another way in Sprout
    extra = {}
    r = sh(['node', f'{B}/sprout_run.js', f'{B}/programs/variants/sieve_bytes.spr', 'native'])
    if r.returncode == 0:
        os.replace(r.stdout.strip(), f'{BIN}/sp_sieve_bytes')
        t, out = best([f'{BIN}/sp_sieve_bytes'], ROUNDS, 120)
        extra['sieve over bytes, native'] = {'ms': t, 'ok': out == EXPECT['sieve']}
        print('sieve_bytes native', t, out == EXPECT['sieve'])
    meta = {'machine': platform.machine(), 'cpus': os.cpu_count(), 'node_startup_ms': min(node),
            'versions': {k: sh(v).stdout.split('\n')[0] or sh(v).stderr.split('\n')[0] for k, v in {
                'clang': ['clang', '--version'], 'rustc': ['rustc', '--version'], 'go': ['go', 'version'],
                'java': ['java', '-version'], 'node': ['node', '--version'], 'python': ['python3', '--version']}.items()},
            'build_ms': {f'{k[0]} {k[1]}' if isinstance(k, tuple) else k: v for k, v in blog.items()}}
    json.dump({'results': res, 'extra': extra, 'meta': meta}, open(f'{B}/results.json', 'w'), indent=1)
if __name__ == '__main__': main()
