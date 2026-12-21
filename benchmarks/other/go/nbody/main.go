package main
import ("fmt"; "math")
const N = 5
var m, x, y, z, vx, vy, vz [N]float64
func energy() float64 {
	e := 0.0
	for i := 0; i < N; i++ {
		e += 0.5 * m[i] * (vx[i]*vx[i] + vy[i]*vy[i] + vz[i]*vz[i])
		for j := i + 1; j < N; j++ { dx, dy, dz := x[i]-x[j], y[i]-y[j], z[i]-z[j]; e -= m[i] * m[j] / math.Sqrt(dx*dx+dy*dy+dz*dz) }
	}
	return e
}
func advance(steps int, dt float64) {
	for s := 0; s < steps; s++ {
		for i := 0; i < N; i++ { for j := i + 1; j < N; j++ {
			dx, dy, dz := x[i]-x[j], y[i]-y[j], z[i]-z[j]
			d2 := dx*dx + dy*dy + dz*dz; mag := dt / (d2 * math.Sqrt(d2))
			vx[i] = vx[i] - dx*m[j]*mag; vy[i] = vy[i] - dy*m[j]*mag; vz[i] = vz[i] - dz*m[j]*mag
			vx[j] = vx[j] + dx*m[i]*mag; vy[j] = vy[j] + dy*m[i]*mag; vz[j] = vz[j] + dz*m[i]*mag
		} }
		for i := 0; i < N; i++ { x[i] = x[i] + dt*vx[i]; y[i] = y[i] + dt*vy[i]; z[i] = z[i] + dt*vz[i] }
	}
}
func main() {
	pi := 3.141592653589793; sm := 4.0 * pi * pi; dpy := 365.24
	m = [N]float64{sm, 0.000954791938424326609 * sm, 0.000285885980666130812 * sm, 0.0000436624404335156298 * sm, 0.0000515138902046611451 * sm}
	x = [N]float64{0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165}
	y = [N]float64{0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641}
	z = [N]float64{0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181}
	vx = [N]float64{0.0, 0.00166007664274403694 * dpy, -0.00276742510726862411 * dpy, 0.00296460137564761618 * dpy, 0.00268067772490389322 * dpy}
	vy = [N]float64{0.0, 0.00769901118419740425 * dpy, 0.00499852801234917238 * dpy, 0.00237847173959480950 * dpy, 0.00162824170038242295 * dpy}
	vz = [N]float64{0.0, -0.0000690460016972063023 * dpy, 0.0000230417297573763929 * dpy, -0.0000296589568540237556 * dpy, -0.0000951592254519715870 * dpy}
	px, py, pz := 0.0, 0.0, 0.0
	for i := 0; i < N; i++ { px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i] }
	vx[0] = -px / sm; vy[0] = -py / sm; vz[0] = -pz / sm
	e0 := energy(); advance(2000000, 0.01); e1 := energy()
	fmt.Printf("[%d, %d]\n", int64(math.Floor(e0*1e9+0.5)), int64(math.Floor(e1*1e9+0.5)))
}
