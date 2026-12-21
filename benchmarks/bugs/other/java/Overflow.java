public class Overflow { static long average(long a, long b) { return (a + b) / 2; } public static void main(String[] x) { System.out.println(average(9000000000000000000L, 9000000000000000000L)); } }
