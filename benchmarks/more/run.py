#!/usr/bin/env python3
"""The programs of ../programs in the other languages people use: one file per language here.

    python3 run.py --check          build everything and run each program once: right answers?
    python3 run.py [ROUNDS]         time them, taking turns (default 5; ones over 3 seconds run twice)
    python3 run.py Julia R [ROUNDS] only these, put in the place of their old times

Languages whose tools aren't installed are left out and listed. Tools are looked for on PATH, or in
SWIFTC, KOTLINC, DART and JULIA. Only a run that prints the expected answer counts. Writes results.json."""
import json, os, re, shutil, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); B = os.path.dirname(H); BIN = '/tmp/sprout-bench-more'
PROGRAMS = ['fib', 'sieve', 'mandelbrot', 'nbody', 'quicksort', 'sort', 'words']
EXPECT = {'fib': '2178309', 'sieve': '1270607', 'mandelbrot': '254537', 'nbody': '[-169075164, -169026286]', 'quicksort': '278624831', 'sort': '278624831', 'words': '242500917'}
ENV = dict(os.environ, DOTNET_CLI_TELEMETRY_OPTOUT='1', DOTNET_NOLOGO='1', DOTNET_TieredPGO='1'); ENV.pop('JAVA_TOOL_OPTIONS', None)
SWIFTC, KOTLINC, DART, JULIA = (os.environ.get(k) or shutil.which(k.lower()) or '' for k in ('SWIFTC', 'KOTLINC', 'DART', 'JULIA'))
LIMIT, SLOW = 100, 3   # seconds: give up after LIMIT; run a program slower than SLOW only twice (the first one may have to wait for the disk)
def sh(cmd, timeout=600, cwd=None): return subprocess.run(cmd, capture_output=True, text=True, env=ENV, timeout=timeout, cwd=cwd)
def dotnet(ext, out, extra=''):
    def go():
        d = f'{BIN}/{out}.src'; os.makedirs(d, exist_ok=True); shutil.copy(f'{H}/bench.{ext}', d)
        open(f'{d}/bench.{ext}proj', 'w').write('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><AssemblyName>bench</AssemblyName>'
            '<InvariantGlobalization>true</InvariantGlobalization><UseAppHost>false</UseAppHost>' + extra + '</PropertyGroup></Project>')
        return sh(['dotnet', 'build', '-c', 'Release', '-o', f'{BIN}/{out}', '--nologo', '-v', 'q'], cwd=d)
    return go
F = lambda ext: f'{H}/bench.{ext}'
# name: (needs, build, command, programs it can't do and why)
LANGS = {
    'C++': ('clang++', lambda: sh(['clang++', '-O2', '-march=native', '-ffp-contract=off', '-std=c++17', '-o', f'{BIN}/cpp', F('cpp')]), [f'{BIN}/cpp'], {}),
    'C#': ('dotnet', dotnet('cs', 'cs'), ['dotnet', f'{BIN}/cs/bench.dll'], {}),
    'Visual Basic': ('dotnet', dotnet('vb', 'vb', '<RootNamespace></RootNamespace>'), ['dotnet', f'{BIN}/vb/bench.dll'], {}),
    'Kotlin': (KOTLINC, lambda: sh([KOTLINC, F('kt'), '-include-runtime', '-nowarn', '-d', f'{BIN}/kt.jar']), ['java', '-jar', f'{BIN}/kt.jar'], {}),
    'Swift': (SWIFTC, lambda: sh([SWIFTC, '-O', '-o', f'{BIN}/swift', F('swift')]), [f'{BIN}/swift'], {}),
    'Dart': (DART, lambda: sh([DART, 'compile', 'exe', F('dart'), '-o', f'{BIN}/dart']), [f'{BIN}/dart'], {}),
    'Julia': (JULIA, None, [JULIA, '-O3', F('jl')], {}),
    'Fortran': ('gfortran', lambda: sh(['gfortran', '-O2', '-ffree-line-length-none', '-march=native', '-ffp-contract=off', '-J', BIN, '-o', f'{BIN}/f90', F('f90')]), [f'{BIN}/f90'], {'sort': 'no sort in the language', 'words': 'no map in the language'}),
    'Object Pascal': ('fpc', lambda: sh(['fpc', '-O3', '-v0', f'-FU{BIN}', f'-o{BIN}/pas', F('pas')]), [f'{BIN}/pas'], {}),
    'PHP': ('php', None, ['php', '-d', 'opcache.enable_cli=1', '-d', 'opcache.jit=tracing', '-d', 'opcache.jit_buffer_size=64M', F('php')], {}),
    'Perl': ('perl', None, ['perl', F('pl')], {}),
    'Ruby': ('ruby', None, ['ruby', '--yjit', F('rb')], {}),
    'Lua': ('lua5.4', None, ['lua5.4', F('lua')], {}),
    'LuaJIT': ('luajit', None, ['luajit', F('lua')], {}),
    'R': ('Rscript', None, ['Rscript', '--vanilla', F('R')], {}),
    'Octave': ('octave-cli', None, ['octave-cli', '-qf', F('m')], {'nbody': 'left out', 'quicksort': 'left out', 'words': 'left out'}),
    'SQL (SQLite)': ('sqlite3', None, None, {'fib': 'no functions of your own', 'sieve': 'no arrays', 'nbody': 'no arrays', 'quicksort': 'no arrays'}),
}
def command(l, p): return ['sqlite3', ':memory:', f'.read {H}/{p}.sql'] if l.startswith('SQL') else LANGS[l][2] + [p]
def once(l, p):
    t = time.perf_counter()
    try: r = sh(command(l, p), LIMIT)
    except subprocess.TimeoutExpired: return None, f'over {LIMIT} s'
    return (time.perf_counter() - t) * 1000, r.stdout.strip() if r.returncode == 0 else 'error: ' + (r.stderr or r.stdout)[-300:]
def main():
    os.makedirs(BIN, exist_ok=True); check = '--check' in sys.argv; only = [a for a in sys.argv[1:] if a in LANGS]
    rounds = next((int(a) for a in sys.argv[1:] if a.isdigit()), 5); have, missing = [], []
    for l, (need, *_ ) in LANGS.items(): (have if need and (os.path.exists(need) or shutil.which(need)) else missing).append(l)
    if only: have = [l for l in have if l in only]
    def build(l):
        r = LANGS[l][1] and LANGS[l][1]()
        return l, '' if not r or r.returncode == 0 else (r.stdout + r.stderr)[-1500:]
    with ThreadPoolExecutor(2) as ex:
        for l, err in ex.map(build, have):
            if err: print(f'{l} did not build:\n{err}'); missing.append(l)
    have = [l for l in have if l not in missing]; print('not here:', ', '.join(missing) or 'none')
    jobs = [(l, p) for p in PROGRAMS for l in have if p not in LANGS[l][3]]; best, bad = {}, {}
    def take(l, p):
        ms, out = once(l, p)
        if ms is None or out != EXPECT[p]: bad[l, p] = out
        else: best[l, p] = min(ms, best.get((l, p), 1e18))
    if check:
        with ThreadPoolExecutor(3) as ex: list(ex.map(lambda j: take(*j), jobs))
    else:
        for k in range(rounds):
            for j in jobs:
                if j not in bad and (k < 2 or best[j] < SLOW * 1000): take(*j)
    print('ms'.ljust(14) + ''.join(p.rjust(11) for p in PROGRAMS))
    for l in have: print(l.ljust(14) + ''.join((f'{best[l, p]:.0f}' if (l, p) in best else 'BAD' if (l, p) in bad else '-').rjust(11) for p in PROGRAMS))
    for (l, p), o in bad.items(): print(f'{l} {p}: {o!r}')
    if check: return
    def version(cmd):
        r = sh(cmd); return next((x.strip() for x in (r.stdout + r.stderr).splitlines() if re.search(r'\d+\.\d+', x)), '?')[:90]
    inside = {}   # Julia compiles as it starts: also the time of the work alone, the best of 5 once it's compiled
    if 'Julia' in have:
        for p in PROGRAMS: m = re.search(r'inside: ([\d.]+)', sh(command('Julia', p) + ['inside']).stderr); inside[p] = float(m[1]) if m else None
    V = {'Julia': [JULIA, '--version'], 'C++': ['clang++', '--version'], 'C#': ['dotnet', '--version'], 'Kotlin': [KOTLINC, '-version'], 'Swift': [SWIFTC, '--version'], 'Dart': [DART, '--version'], 'Fortran': ['gfortran', '--version'], 'Object Pascal': ['fpc', '-iV'],
         'PHP': ['php', '-v'], 'Perl': ['perl', '-v'], 'Ruby': ['ruby', '-v'], 'Lua': ['lua5.4', '-v'], 'LuaJIT': ['luajit', '-v'], 'R': ['Rscript', '--version'], 'Octave': ['octave-cli', '--version'], 'SQL (SQLite)': ['sqlite3', '--version']}
    new = {'meta': {'julia_inside': inside, 'rounds': rounds, 'limit': LIMIT, 'missing': missing, 'versions': {l: version(V[l]) for l in have if l in V}},
           'results': {l: {p: {'ms': round(best[l, p], 1)} if (l, p) in best else {'why': LANGS[l][3].get(p) or bad.get((l, p))} for p in PROGRAMS} for l in have}}
    if only:
        old = json.load(open(f'{H}/results.json')); old['results'].update(new['results']); old['meta']['versions'].update(new['meta']['versions']); old['meta']['julia_inside'].update(inside); new = old
    json.dump(new, open(f'{H}/results.json', 'w'), indent=1)
if __name__ == '__main__': main()
