import sys
def walk(n, step):
    i = steps = 0
    while i < n: i += step; steps += 1
    return steps
print(walk(10, len(sys.argv) - 1))
