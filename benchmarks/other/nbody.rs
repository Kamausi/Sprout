const N: usize = 5;
struct S { m: [f64; N], x: [f64; N], y: [f64; N], z: [f64; N], vx: [f64; N], vy: [f64; N], vz: [f64; N] }
fn energy(s: &S) -> f64 {
    let mut e = 0.0;
    for i in 0..N {
        e += 0.5 * s.m[i] * (s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i] + s.vz[i] * s.vz[i]);
        for j in i + 1..N { let (dx, dy, dz) = (s.x[i] - s.x[j], s.y[i] - s.y[j], s.z[i] - s.z[j]); e -= s.m[i] * s.m[j] / (dx * dx + dy * dy + dz * dz).sqrt(); }
    }
    e
}
fn advance(s: &mut S, steps: i64, dt: f64) {
    for _ in 0..steps {
        for i in 0..N { for j in i + 1..N {
            let (dx, dy, dz) = (s.x[i] - s.x[j], s.y[i] - s.y[j], s.z[i] - s.z[j]);
            let d2 = dx * dx + dy * dy + dz * dz; let mag = dt / (d2 * d2.sqrt());
            s.vx[i] = s.vx[i] - dx * s.m[j] * mag; s.vy[i] = s.vy[i] - dy * s.m[j] * mag; s.vz[i] = s.vz[i] - dz * s.m[j] * mag;
            s.vx[j] = s.vx[j] + dx * s.m[i] * mag; s.vy[j] = s.vy[j] + dy * s.m[i] * mag; s.vz[j] = s.vz[j] + dz * s.m[i] * mag;
        } }
        for i in 0..N { s.x[i] = s.x[i] + dt * s.vx[i]; s.y[i] = s.y[i] + dt * s.vy[i]; s.z[i] = s.z[i] + dt * s.vz[i]; }
    }
}
fn main() {
    let pi = 3.141592653589793; let sm = 4.0 * pi * pi; let dpy = 365.24;
    let mut s = S {
        m: [sm, 0.000954791938424326609 * sm, 0.000285885980666130812 * sm, 0.0000436624404335156298 * sm, 0.0000515138902046611451 * sm],
        x: [0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165],
        y: [0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641],
        z: [0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181],
        vx: [0.0, 0.00166007664274403694 * dpy, -0.00276742510726862411 * dpy, 0.00296460137564761618 * dpy, 0.00268067772490389322 * dpy],
        vy: [0.0, 0.00769901118419740425 * dpy, 0.00499852801234917238 * dpy, 0.00237847173959480950 * dpy, 0.00162824170038242295 * dpy],
        vz: [0.0, -0.0000690460016972063023 * dpy, 0.0000230417297573763929 * dpy, -0.0000296589568540237556 * dpy, -0.0000951592254519715870 * dpy],
    };
    let (mut px, mut py, mut pz) = (0.0, 0.0, 0.0);
    for i in 0..N { px += s.vx[i] * s.m[i]; py += s.vy[i] * s.m[i]; pz += s.vz[i] * s.m[i]; }
    s.vx[0] = -px / sm; s.vy[0] = -py / sm; s.vz[0] = -pz / sm;
    let e0 = energy(&s); advance(&mut s, 2000000, 0.01); let e1 = energy(&s);
    println!("[{}, {}]", (e0 * 1e9 + 0.5).floor() as i64, (e1 * 1e9 + 0.5).floor() as i64);
}
