vocab = "time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact".split(' ')
counts = {}; seed = 7
for i in range(2000000):
    seed = (seed * 16807) % 2147483647; w = vocab[seed % len(vocab)] + str(seed % 97); counts[w] = counts.get(w, 0) + 1
print(len(counts) * 100000 + max(counts.values()))
