public class Sort {
  public static void main(String[] args) { int n = 3000000; long[] a = new long[n]; long seed = 42;
    for (int i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed; }
    java.util.Arrays.sort(a); long check = 0;
    for (int i = 0; i < n; i++) if (i % 1000 == 0) check = (check + a[i]) % 1000000007;
    for (int i = 1; i < n; i++) if (a[i - 1] > a[i]) System.exit(1);
    System.out.println(check); } }
