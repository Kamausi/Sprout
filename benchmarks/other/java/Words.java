import java.util.HashMap;
public class Words { public static void main(String[] args) {
  String[] vocab = "time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact".split(" ");
  HashMap<String, Long> counts = new HashMap<>(); long seed = 7;
  for (int i = 0; i < 2000000; i++) { seed = (seed * 16807) % 2147483647; String w = vocab[(int) (seed % vocab.length)] + (seed % 97); counts.merge(w, 1L, Long::sum); }
  long best = 0; for (long v : counts.values()) best = Math.max(best, v);
  System.out.println(counts.size() * 100000L + best); } }
