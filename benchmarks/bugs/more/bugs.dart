int average(int a, int b) => (a + b) ~/ 2;
int last(List<int> xs) => xs[xs.length];
int mean(int total, int count) => total ~/ count;
int walk(int n, int step) { var i = 0, steps = 0; while (i < n) { i += step; steps++; } return steps; }
void main(List<String> v) { final zero = v.length - 1, big = 9000000000000000000 + zero;
  print(v[0] == 'overflow' ? average(big, big) : v[0] == 'bounds' ? last([1, 2, 3]) : v[0] == 'divzero' ? mean(10, zero) : walk(10, zero)); }
