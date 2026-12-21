# N-body gravity: floats in arrays, sqrt, many small loops.
fn energy(m: [float], x: [float], y: [float], z: [float], vx: [float], vy: [float], vz: [float]) -> float <fails> {
  var e = 0.0
  let n = len(m)
  for i in 0..n {
    e += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i])
    for j in i + 1..n {
      let dx = x[i] - x[j]
      let dy = y[i] - y[j]
      let dz = z[i] - z[j]
      e -= m[i] * m[j] / sqrt(dx * dx + dy * dy + dz * dz)
    }
  }
  e
}
fn advance(m: [float], x: [float], y: [float], z: [float], vx: [float], vy: [float], vz: [float], steps: int, dt: float) <fails> {
  let n = len(m)
  for s in 0..steps {
    for i in 0..n {
      for j in i + 1..n {
        let dx = x[i] - x[j]
        let dy = y[i] - y[j]
        let dz = z[i] - z[j]
        let d2 = dx * dx + dy * dy + dz * dz
        let mag = dt / (d2 * sqrt(d2))
        vx[i] = vx[i] - dx * m[j] * mag
        vy[i] = vy[i] - dy * m[j] * mag
        vz[i] = vz[i] - dz * m[j] * mag
        vx[j] = vx[j] + dx * m[i] * mag
        vy[j] = vy[j] + dy * m[i] * mag
        vz[j] = vz[j] + dz * m[i] * mag
      }
    }
    for i in 0..n {
      x[i] = x[i] + dt * vx[i]
      y[i] = y[i] + dt * vy[i]
      z[i] = z[i] + dt * vz[i]
    }
  }
}
# Everything lives inside simulate(): arrays made inside a failure context need no undo log.
fn simulate(steps: int) -> [int] <fails> {
  let PI = 3.141592653589793
  let SM = 4.0 * PI * PI
  let DPY = 365.24
  var m = [SM, 0.000954791938424326609 * SM, 0.000285885980666130812 * SM, 0.0000436624404335156298 * SM, 0.0000515138902046611451 * SM]
  var x = [0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165]
  var y = [0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641]
  var z = [0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181]
  var vx = [0.0, 0.00166007664274403694 * DPY, -0.00276742510726862411 * DPY, 0.00296460137564761618 * DPY, 0.00268067772490389322 * DPY]
  var vy = [0.0, 0.00769901118419740425 * DPY, 0.00499852801234917238 * DPY, 0.00237847173959480950 * DPY, 0.00162824170038242295 * DPY]
  var vz = [0.0, -0.0000690460016972063023 * DPY, 0.0000230417297573763929 * DPY, -0.0000296589568540237556 * DPY, -0.0000951592254519715870 * DPY]
  var px = 0.0
  var py = 0.0
  var pz = 0.0
  for i in 0..5 { px += vx[i] * m[i]; py += vy[i] * m[i]; pz += vz[i] * m[i] }
  vx[0] = -px / SM
  vy[0] = -py / SM
  vz[0] = -pz / SM
  let e0 = energy(m, x, y, z, vx, vy, vz)
  advance(m, x, y, z, vx, vy, vz, steps, 0.01)
  let e1 = energy(m, x, y, z, vx, vy, vz)
  [round(e0 * 1000000000.0), round(e1 * 1000000000.0)]
}
print(simulate(2000000) or [])
