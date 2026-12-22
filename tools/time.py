# Time programs fairly on a noisy machine: runs are interleaved; best and median of 15, in ms.
#   python3 tools/time.py ./a.out ./b.out
import subprocess, sys, time
T = {x: [] for x in sys.argv[1:]}
for _ in range(15):
    for x in T:
        t = time.perf_counter(); subprocess.run([x], capture_output=True); T[x].append((time.perf_counter() - t) * 1000)
for x, v in T.items():
    v.sort(); print(f'{x:40}{v[0]:8.1f}{v[7]:8.1f}  {subprocess.run([x], capture_output=True).stdout[:40]}')
