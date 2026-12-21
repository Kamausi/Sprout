size, iters, inside = 1000, 200, 0
for py in range(size):
    for px in range(size):
        cx = px * 3.0 / size - 2.0; cy = py * 2.0 / size - 1.0; x = y = 0.0; k = 0
        while k < iters and x * x + y * y <= 4.0:
            t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k += 1
        if k == iters: inside += 1
print(inside)
