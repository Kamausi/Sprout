public class Quicksort {
  static void qs(long[] a, int lo, int hi) { int l = lo, h = hi;
    while (l < h) { long p = a[(l + h) / 2]; int i = l, j = h;
      while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { long t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
      if (j - l < h - i) { qs(a, l, j); l = i; } else { qs(a, i, h); h = j; } } }
  public static void main(String[] args) { int n = 3000000; long[] a = new long[n]; long seed = 42;
    for (int i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed; }
    qs(a, 0, n - 1); long check = 0;
    for (int i = 0; i < n; i++) if (i % 1000 == 0) check = (check + a[i]) % 1000000007;
    for (int i = 1; i < n; i++) if (a[i - 1] > a[i]) System.exit(1);
    System.out.println(check); } }
