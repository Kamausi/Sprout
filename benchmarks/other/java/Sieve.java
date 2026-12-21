public class Sieve { public static void main(String[] a) {
  int n = 20000000; boolean[] f = new boolean[n + 1]; java.util.Arrays.fill(f, true); long count = 0;
  for (int i = 2; i <= n; i++) if (f[i]) { count++; for (long j = (long) i * i; j <= n; j += i) f[(int) j] = false; }
  System.out.println(count); } }
