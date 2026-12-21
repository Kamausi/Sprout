n = 20000000; f = bytearray([1]) * (n + 1); count = 0
for i in range(2, n + 1):
    if f[i]:
        count += 1
        for j in range(i * i, n + 1, i): f[j] = 0
print(count)
