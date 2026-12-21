function mean(total, count) { return Math.trunc(total / count); }
console.log(mean(10, process.argv.length - 2));
