#!/usr/bin/env python3
"""The four bugs of ../run.py in the other languages people use. Writes results.json here.
Release builds with each language's usual defaults. Tools: as in ../../more/run.py."""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(H)), 'more'))
import run as M
M.BIN = '/tmp/sprout-bugs-more'; M.H = H; M.LIMIT = 3; os.makedirs(M.BIN, exist_ok=True); B = M.BIN
def dotnet(ext, extra=''):
    d = f'{B}/{ext}.src'; os.makedirs(d, exist_ok=True); import shutil; shutil.copy(f'{H}/bugs.{ext}', d)
    open(f'{d}/bugs.{ext}proj', 'w').write('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><AssemblyName>bugs</AssemblyName>' + extra + '</PropertyGroup></Project>')
    return M.sh(['dotnet', 'build', '-c', 'Release', '-o', f'{B}/{ext}', '--nologo', '-v', 'q'], cwd=d)
F = lambda e: f'{H}/bugs.{e}'
L = {'C++': (lambda: M.sh(['clang++', '-O2', '-Wall', '-Wextra', '-std=c++17', '-o', f'{B}/cpp', F('cpp')]), [f'{B}/cpp']),
  'C#': (lambda: dotnet('cs'), ['dotnet', f'{B}/cs/bugs.dll']), 'Visual Basic': (lambda: dotnet('vb', '<RootNamespace></RootNamespace>'), ['dotnet', f'{B}/vb/bugs.dll']),
  'Kotlin': (lambda: M.sh([M.KOTLINC, F('kt'), '-include-runtime', '-d', f'{B}/kt.jar']), ['java', '-jar', f'{B}/kt.jar']),
  'Swift': (lambda: M.sh([M.SWIFTC, '-O', '-o', f'{B}/swift', F('swift')]), [f'{B}/swift']), 'Dart': (lambda: M.sh([M.DART, 'compile', 'exe', F('dart'), '-o', f'{B}/dart']), [f'{B}/dart']),
  'Fortran': (lambda: M.sh(['gfortran', '-O2', '-ffree-line-length-none', '-Wall', '-J', B, '-o', f'{B}/f90', F('f90')]), [f'{B}/f90']), 'Object Pascal': (lambda: M.sh(['fpc', '-O2', '-v0', f'-FU{B}', f'-o{B}/pas', F('pas')]), [f'{B}/pas']),
  'PHP': (None, ['php', F('php')]), 'Perl': (None, ['perl', F('pl')]), 'Ruby': (None, ['ruby', F('rb')]), 'Lua': (None, ['lua5.4', F('lua')]), 'R': (None, ['Rscript', '--vanilla', F('R')])}
def one(l):
    build, cmd = L[l]
    try: r = build and build()
    except OSError: return l, None
    if r and r.returncode: return l, {'build': (r.stdout + r.stderr)[-800:]}
    out = {'compiler_says': (r.stderr.strip()[:300] if r else '')}
    for b in ['overflow', 'bounds', 'divzero', 'loop']:
        try: q = M.sh(cmd + [b], 3); out[b] = {'exit': q.returncode, 'out': q.stdout.strip()[:120], 'err': q.stderr.strip()[:200]}
        except M.subprocess.TimeoutExpired: out[b] = {'exit': None}
    return l, out
with ThreadPoolExecutor(3) as ex: res = {l: o for l, o in ex.map(one, L) if o}
json.dump(res, open(f'{H}/results.json', 'w'), indent=1)
for l, o in res.items(): print(l, json.dumps(o)[:900])
