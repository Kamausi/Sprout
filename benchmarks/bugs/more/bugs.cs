using System; using System.Collections.Generic;
static class Bugs {
  static long Average(long a, long b) => (a + b) / 2;
  static long Last(List<long> xs) => xs[xs.Count];
  static long Mean(long total, long count) => total / count;
  static long Walk(long n, long step) { long i = 0, steps = 0; while (i < n) { i += step; steps++; } return steps; }
  static void Main(string[] v) { long zero = v.Length - 1, big = 9000000000000000000 + zero;
    Console.WriteLine(v[0] == "overflow" ? Average(big, big) : v[0] == "bounds" ? Last(new List<long> { 1, 2, 3 }) : v[0] == "divzero" ? Mean(10, zero) : Walk(10, zero)); }
}
