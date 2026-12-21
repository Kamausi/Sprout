public class Nbody {
  static final int N = 5; static double[] m, x, y, z, vx, vy, vz;
  static double energy() { double e = 0.0;
    for (int i = 0; i < N; i++) { e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
      for (int j = i + 1; j < N; j++) { double dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j]; e -= m[i] * m[j] / Math.sqrt(dx * dx + dy * dy + dz * dz); } }
    return e; }
  static void advance(long steps, double dt) {
    for (long s = 0; s < steps; s++) {
      for (int i = 0; i < N; i++) for (int j = i + 1; j < N; j++) {
        double dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j], d2 = dx * dx + dy * dy + dz * dz, mag = dt / (d2 * Math.sqrt(d2));
        vx[i] = vx[i] - dx * m[j] * mag; vy[i] = vy[i] - dy * m[j] * mag; vz[i] = vz[i] - dz * m[j] * mag;
        vx[j] = vx[j] + dx * m[i] * mag; vy[j] = vy[j] + dy * m[i] * mag; vz[j] = vz[j] + dz * m[i] * mag; }
      for (int i = 0; i < N; i++) { x[i] = x[i] + dt * vx[i]; y[i] = y[i] + dt * vy[i]; z[i] = z[i] + dt * vz[i]; } } }
  public static void main(String[] a) {
    double PI = 3.141592653589793, SM = 4.0 * PI * PI, DPY = 365.24;
    m = new double[]{SM, 0.000954791938424326609 * SM, 0.000285885980666130812 * SM, 0.0000436624404335156298 * SM, 0.0000515138902046611451 * SM};
    x = new double[]{0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165};
    y = new double[]{0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641};
    z = new double[]{0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181};
    vx = new double[]{0.0, 0.00166007664274403694 * DPY, -0.00276742510726862411 * DPY, 0.00296460137564761618 * DPY, 0.00268067772490389322 * DPY};
    vy = new double[]{0.0, 0.00769901118419740425 * DPY, 0.00499852801234917238 * DPY, 0.00237847173959480950 * DPY, 0.00162824170038242295 * DPY};
    vz = new double[]{0.0, -0.0000690460016972063023 * DPY, 0.0000230417297573763929 * DPY, -0.0000296589568540237556 * DPY, -0.0000951592254519715870 * DPY};
    double px = 0, py = 0, pz = 0; for (int i = 0; i < N; i++) { px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i]; }
    vx[0] = -px / SM; vy[0] = -py / SM; vz[0] = -pz / SM;
    double e0 = energy(); advance(2000000, 0.01); double e1 = energy();
    System.out.println("[" + (long) Math.floor(e0 * 1e9 + 0.5) + ", " + (long) Math.floor(e1 * 1e9 + 0.5) + "]"); } }
