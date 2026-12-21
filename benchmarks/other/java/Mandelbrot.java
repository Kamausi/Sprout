public class Mandelbrot { public static void main(String[] a) {
  int size = 1000, iters = 200; long inside = 0;
  for (int py = 0; py < size; py++) for (int px = 0; px < size; px++) {
    double cx = (double) px * 3.0 / (double) size - 2.0, cy = (double) py * 2.0 / (double) size - 1.0, x = 0, y = 0; int k = 0;
    while (k < iters && x * x + y * y <= 4.0) { double t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k++; }
    if (k == iters) inside++; }
  System.out.println(inside); } }
