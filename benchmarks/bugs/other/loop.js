function walk(n, step) { let i = 0, steps = 0; while (i < n) { i += step; steps++; } return steps; }
console.log(walk(10, process.argv.length - 2));
