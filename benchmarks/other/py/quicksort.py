import sys
sys.setrecursionlimit(10000)
def qs(a, lo, hi):
    l, h = lo, hi
    while l < h:
        p = a[(l + h) // 2]; i, j = l, h
        while i <= j:
            while a[i] < p: i += 1
            while a[j] > p: j -= 1
            if i <= j: a[i], a[j] = a[j], a[i]; i += 1; j -= 1
        if j - l < h - i: qs(a, l, j); l = i
        else: qs(a, i, h); h = j
n = 3000000; a = [0] * n; seed = 42
for i in range(n): seed = (seed * 16807) % 2147483647; a[i] = seed
qs(a, 0, n - 1); check = 0
for i in range(0, n, 1000): check = (check + a[i]) % 1000000007
if any(a[i - 1] > a[i] for i in range(1, n)): sys.exit(1)
print(check)
