#include <iostream>
#include <string>
#include <vector>
long average(long a, long b) { return (a + b) / 2; }
long last(const std::vector<long> &xs) { return xs[xs.size()]; }
long mean(long total, long count) { return total / count; }
long walk(long n, long step) { long i = 0, steps = 0; while (i < n) { i += step; steps++; } return steps; }
int main(int argc, char **v) { std::string b = v[1]; long zero = argc - 2, big = 9000000000000000000 + zero;
  std::cout << (b == "overflow" ? average(big, big) : b == "bounds" ? last({1, 2, 3}) : b == "divzero" ? mean(10, zero) : walk(10, zero)) << "\n"; }
