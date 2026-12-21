import sys
n = 3000000; a = [0] * n; seed = 42
for i in range(n): seed = (seed * 16807) % 2147483647; a[i] = seed
a.sort(); check = 0
for i in range(0, n, 1000): check = (check + a[i]) % 1000000007
if any(a[i - 1] > a[i] for i in range(1, n)): sys.exit(1)
print(check)
