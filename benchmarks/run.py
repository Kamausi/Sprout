#!/usr/bin/env python3
"""Run the same six programs in Sprout (3 backends) and in C, Rust, Go, Java, JavaScript and Python.

Every program prints a checksum; a run only counts if its output matches the expected one.
Times are the fastest of 25 interleaved runs (Python: 1 run, capped at 180 s) and include process startup,
except Sprout's JS and mixed modes, which are timed inside Node (excluding the Sprout compiler)
plus Node's own startup, so they compare like-for-like with `node file.js`.
Writes benchmarks/results.json and docs/benchmarks.md."""
import json, os, re, subprocess, sys, time, platform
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
def best(cmd, runs, timeout, inproc=None):
    times, out = [], None
    for _ in range(runs):
        ms, out, err = timed(cmd, timeout)
        if ms is None: return None, 'timeout'
        if inproc:
            m = re.search(r'run: ([\d.]+) ms', err)
            if not m: return None, 'error: ' + err.strip()[:200]
            ms = float(m.group(1)) + inproc
        times.append(ms)
    return min(times), out
def build():
    log = {}
    sh(['node', f'{B}/sprout_run.js', f'{B}/programs/fib.sp', 'native'])   # fill the runtime cache: every build after the first ever
    for p in PROGRAMS:
        t0 = time.perf_counter(); r = sh(['clang', '-O2', '-march=native', '-ffp-contract=off', '-o', f'{BIN}/c_{p}', f'{O}/{p}.c', '-lm']); log[('C', p)] = (time.perf_counter() - t0) * 1000
        t0 = time.perf_counter(); sh(['rustc', '-C', 'opt-level=3', '-C', 'target-cpu=native', '-o', f'{BIN}/rs_{p}', f'{O}/{p}.rs']); log[('Rust', p)] = (time.perf_counter() - t0) * 1000
        d = f'{O}/go/{p}'
        if not os.path.exists(f'{d}/go.mod'): sh(['go', 'mod', 'init', 'b' + p], cwd=d)
        t0 = time.perf_counter(); sh(['go', 'build', '-o', f'{BIN}/go_{p}', '.'], cwd=d); log[('Go', p)] = (time.perf_counter() - t0) * 1000
        t0 = time.perf_counter(); r = sh(['node', f'{B}/sprout_run.js', f'{B}/programs/{p}.sp', 'native']); log[('Sprout native', p)] = (time.perf_counter() - t0) * 1000
        if r.returncode == 0: os.replace(r.stdout.strip(), f'{BIN}/sp_{p}')
        else: print('sprout native build failed', p, r.stderr[:300])
    t0 = time.perf_counter(); sh(['javac', '-d', f'{BIN}/java'] + [f'{O}/java/{c}.java' for c in JAVA.values()]); log['javac'] = (time.perf_counter() - t0) * 1000
    return log
def main():
    print('building...'); blog = build()
    node0 = min(timed(['node', '-e', ''], 30)[0] for _ in range(5))
    impls = [
        ('Sprout native', lambda p: ([f'{BIN}/sp_{p}'], 3, 120, None)),
        ('Sprout mixed (Wasm)', lambda p: (['node', f'{B}/sprout_run.js', f'{B}/programs/{p}.sp', 'mixed'], 3, 300, node0)),
        ('Sprout JS', lambda p: (['node', '--max-old-space-size=3000', f'{B}/sprout_run.js', f'{B}/programs/{p}.sp', 'js'], 3, 300, node0)),
        # not a fair column (browsers can't pass V8 flags): shows what mixed mode does once V8 optimizes the Wasm
        ('Sprout mixed, V8 optimizer forced', lambda p: (['node', '--no-liftoff', f'{B}/sprout_run.js', f'{B}/programs/{p}.sp', 'mixed'], 3, 300, node0)),
        ('C', lambda p: ([f'{BIN}/c_{p}'], 3, 120, None)),
        ('Rust', lambda p: ([f'{BIN}/rs_{p}'], 3, 120, None)),
        ('Go', lambda p: ([f'{BIN}/go_{p}'], 3, 120, None)),
        ('Java', lambda p: (['java', '-cp', f'{BIN}/java', JAVA[p]], 3, 120, None)),
        ('JavaScript (Node)', lambda p: (['node', f'{O}/js/{p}.js'], 3, 120, None)),
        ('Python', lambda p: (['python3', f'{O}/py/{p}.py'], 1, 180, None)),
    ]
    res = {}
    # Shared machines have slow spells that last longer than a few runs. So the implementations take
    # turns, ROUNDS times each, and the best time counts: a slow spell then hits all of them, not one.
    for p in PROGRAMS:
        best_of = {}
        for k in range(ROUNDS):
            for name, mk in impls:
                cmd, _, to, inproc = mk(p)
                if name == 'Python' and k: continue   # slow enough that one run is representative
                ms, out = best(cmd, 1, to, inproc)
                b = best_of.setdefault(name, {'ms': None, 'ok': True, 'out': None})
                if out != EXPECT[p]: b.update(ok=False, out=out)
                if ms is not None and (b['ms'] is None or ms < b['ms']): b['ms'] = ms
        res[p] = best_of
        for name, b in best_of.items():
            print(f'{p:11} {name:34} {("%.0f ms" % b["ms"]) if b["ms"] is not None else "-":>12} {"" if b["ok"] else "WRONG: " + str(b["out"])[:80]}', flush=True)
    # variants: the same task written another way in Sprout
    extra = {}
    r = sh(['node', f'{B}/sprout_run.js', f'{B}/programs/variants/sieve_bytes.sp', 'native'])
    if r.returncode == 0:
        os.replace(r.stdout.strip(), f'{BIN}/sp_sieve_bytes')
        t, out = best([f'{BIN}/sp_sieve_bytes'], ROUNDS, 120)
        extra['sieve over bytes, native'] = {'ms': t, 'ok': out == EXPECT['sieve']}
        print('sieve_bytes native', t, out == EXPECT['sieve'])
    meta = {'machine': platform.machine(), 'cpus': os.cpu_count(), 'node_startup_ms': node0,
            'versions': {k: sh(v).stdout.split('\n')[0] or sh(v).stderr.split('\n')[0] for k, v in {
                'clang': ['clang', '--version'], 'rustc': ['rustc', '--version'], 'go': ['go', 'version'],
                'java': ['java', '-version'], 'node': ['node', '--version'], 'python': ['python3', '--version']}.items()},
            'build_ms': {f'{k[0]} {k[1]}' if isinstance(k, tuple) else k: v for k, v in blog.items()}}
    json.dump({'results': res, 'extra': extra, 'meta': meta}, open(f'{B}/results.json', 'w'), indent=1)
if __name__ == '__main__': main()
