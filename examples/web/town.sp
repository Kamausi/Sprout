# A small town, the map people find their way on, the people, and everything the renderer draws.
# JavaScript only hands these lists to the graphics card: see page.html. To build the page:
#   node examples/web/build.js
import navmesh
import crowd

# ---- the level ----

struct Level {
  verts: [float], tris: [int],   # what the map is built from
  shape: [float]                 # what is drawn, 9 numbers a corner: place, which way it faces, colour
}

struct Dice { s: int }
fn roll(d: inout Dice) -> float { d.s = d.s * 48271 % 2147483647; float(d.s) / 2147483647.0 }
fn root(x: float) -> float { if x > 0.0 { sqrt(x) } else { 0.0 } }
fn over(a: float, b: float) -> float { if b == 0.0 { 0.0 } else { a / b } }

# A flat four-sided piece; its corners go anticlockwise seen from the front.
fn quad(l: Level, p: [float], r: float, g: float, b: float) { quad_or_fail(l, p, r, g, b) or 0 }
fn quad_or_fail(l: Level, p: [float], r: float, g: float, b: float) -> int <fails> {
  let ux = p[3] - p[0]
  let uy = p[4] - p[1]
  let uz = p[5] - p[2]
  let vx = p[9] - p[0]
  let vy = p[10] - p[1]
  let vz = p[11] - p[2]
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  let d = root(nx * nx + ny * ny + nz * nz)
  let n = len(l.verts) / 3
  for x in p { push(l.verts, x) }
  for i in [0, 1, 2, 0, 2, 3] {
    push(l.tris, n + i)
    for k in 0..3 { push(l.shape, p[i * 3 + k]) }
    push(l.shape, over(nx, d)); push(l.shape, over(ny, d)); push(l.shape, over(nz, d))
    push(l.shape, r); push(l.shape, g); push(l.shape, b)
  }
  0
}

struct Paint { r: float, g: float, b: float }

fn block(l: Level, x: float, y: float, z: float, w: float, h: float, d: float, wall: Paint, top: Paint) {
  let a = x + w
  let b = y + h
  let c = z + d
  quad(l, [x, b, z, x, b, c, a, b, c, a, b, z], top.r, top.g, top.b)
  quad(l, [x, y, c, a, y, c, a, b, c, x, b, c], wall.r, wall.g, wall.b)
  quad(l, [a, y, z, x, y, z, x, b, z, a, b, z], wall.r, wall.g, wall.b)
  quad(l, [x, y, z, x, y, c, x, b, c, x, b, z], wall.r, wall.g, wall.b)
  quad(l, [a, y, c, a, y, z, a, b, z, a, b, c], wall.r, wall.g, wall.b)
}

fn stone() -> Paint { Paint { r: 0.86, g: 0.80, b: 0.70 } }
fn paving() -> Paint { Paint { r: 0.78, g: 0.70, b: 0.59 } }
fn plaster(t: float) -> Paint { if t < 0.35 { Paint { r: 0.95, g: 0.90, b: 0.81 } } else if t < 0.6 { Paint { r: 0.93, g: 0.72, b: 0.52 } } else if t < 0.8 { Paint { r: 0.72, g: 0.82, b: 0.80 } } else { Paint { r: 0.95, g: 0.80, b: 0.55 } } }
fn tiles(t: float) -> Paint { if t < 0.5 { Paint { r: 0.80, g: 0.35, b: 0.22 } } else if t < 0.8 { Paint { r: 0.71, g: 0.28, b: 0.20 } } else { Paint { r: 0.87, g: 0.45, b: 0.27 } } }

# Steps up to height h, climbing along x (or along z).
fn steps(l: Level, x: float, z: float, h: float, wide: float, along_x: bool, down: bool) {
  let n = floor(h / 0.3)
  for i in 0..n {
    let tall = 0.3 * float(i + 1)
    let at = if down { float(n - 1 - i) * 0.45 } else { float(i) * 0.45 }
    if along_x { block(l, x + at, 0.0, z, 0.45, tall, wide, stone(), stone()) } else { block(l, x, 0.0, z + at, wide, tall, 0.45, stone(), stone()) }
  }
}

fn house(l: Level, x: float, y: float, z: float, w: float, d: float, h: float, seed: inout Dice) {
  let wall = plaster(roll(&seed))
  let roof = tiles(roll(&seed))
  block(l, x, y, z, w, h, d, wall, wall)
  block(l, x - 0.2, y + h, z - 0.2, w + 0.4, 0.3, d + 0.4, roof, roof)
  let m = z + d / 2.0                 # the roof's two slopes and gables
  let b = y + h + 0.3
  let t = b + 0.65 * d              # too steep to walk on
  let a = x + w + 0.2
  let e = x - 0.2
  quad(l, [e, b, z + d + 0.2, a, b, z + d + 0.2, a, t, m, e, t, m], roof.r, roof.g, roof.b)
  quad(l, [a, b, z - 0.2, e, b, z - 0.2, e, t, m, a, t, m], roof.r, roof.g, roof.b)
  quad(l, [a, b, z + d + 0.2, a, b, z - 0.2, a, t, m, a, t, m], wall.r, wall.g, wall.b)
  quad(l, [e, b, z - 0.2, e, b, z + d + 0.2, e, t, m, e, t, m], wall.r, wall.g, wall.b)
  let dark = Paint { r: 0.23, g: 0.30, b: 0.33 }
  let n = floor(w / 1.4)
  for i in 0..n {
    let at = x + 0.45 + 1.4 * float(i)
    if h > 2.0 { block(l, at, y + h - 1.3, z - 0.04, 0.6, 0.8, d + 0.08, dark, dark) }
  }
  if h > 2.0 { block(l, x - 0.05, y, m - 0.4, w + 0.1, 1.5, 0.8, dark, dark) }
}

# One plot, 10 across: a house, two houses, a terrace with steps and a ramp, a bridge, or a market.
fn plot(l: Level, x: float, z: float, seed: inout Dice) {
  let kind = roll(&seed)
  if kind < 0.24 { house(l, x + 1.4, 0.0, z + 1.6, 5.0 + 2.0 * roll(&seed), 4.0 + 2.0 * roll(&seed), 2.4 + 2.2 * roll(&seed), &seed) }
  else if kind < 0.42 {
    house(l, x + 1.2, 0.0, z + 1.2, 3.2, 3.0 + roll(&seed), 2.2 + 2.0 * roll(&seed), &seed)
    house(l, x + 5.6, 0.0, z + 4.6, 3.2, 3.4, 2.2 + 2.4 * roll(&seed), &seed)
  }
  else if kind < 0.66 {
    let h = 1.5
    block(l, x + 2.6, 0.0, z + 1.6, 6.2, h, 6.2, stone(), paving())
    steps(l, x + 0.35, z + 2.4, h, 2.4, true, false)
    quad(l, [x + 4.6, h, z + 7.8, x + 4.6, 0.0, z + 10.6, x + 7.0, 0.0, z + 10.6, x + 7.0, h, z + 7.8], 0.86, 0.80, 0.70)
    if roll(&seed) < 0.6 { house(l, x + 5.6, h, z + 2.4, 2.4, 2.4, 2.2, &seed) }
  }
  else if kind < 0.84 {
    let h = 2.4
    let wood = Paint { r: 0.62, g: 0.42, b: 0.27 }
    block(l, x + 3.7, 0.0, z + 0.8, 2.6, h, 2.2, stone(), paving()); block(l, x + 3.7, 0.0, z + 7.0, 2.6, h, 2.2, stone(), paving())
    block(l, x + 3.9, h - 0.2, z + 3.0, 2.2, 0.2, 4.0, wood, wood)
    steps(l, x + 0.1, z + 0.8, h, 2.2, true, false); steps(l, x + 6.3, z + 7.0, h, 2.2, true, true)
  }
  else {
    for i in 0..2 { for j in 0..2 {
      let sx = x + 1.5 + 4.2 * float(i)
      let sz = z + 1.8 + 4.0 * float(j)
      let c = tiles(roll(&seed))
      block(l, sx, 0.0, sz, 2.2, 0.9, 1.0, Paint { r: 0.62, g: 0.42, b: 0.27 }, plaster(roll(&seed)))
      block(l, sx - 0.2, 2.1, sz - 0.3, 2.6, 0.12, 1.9, c, c)
      for k in 0..4 { block(l, sx - 0.15 + 2.4 * float(k % 2), 0.0, sz - 0.25 + 1.65 * float(k / 2), 0.1, 2.1, 0.1, c, c) }
    } }
  }
}

fn town(number: int, plots: int) -> Level {
  let l = Level { verts: [], tris: [], shape: [] }
  var seed = Dice { s: 1 + number * 7919 % 2147483646 }
  let size = 10.0 * float(plots) + 4.0
  let half = size / 2.0
  block(l, 0.0 - half, -1.6, 0.0 - half, size, 1.6, size, Paint { r: 0.66, g: 0.57, b: 0.47 }, paving())
  for i in 0..plots { for j in 0..plots {
    if i * 2 + 1 == plots && j * 2 + 1 == plots {      # the fountain in the middle
      let water = Paint { r: 0.30, g: 0.68, b: 0.72 }
      block(l, -2.0, 0.0, -2.0, 4.0, 0.6, 4.0, stone(), stone()); block(l, -1.7, 0.6, -1.7, 3.4, 0.04, 3.4, water, water)
      block(l, -0.35, 0.6, -0.35, 0.7, 1.6, 0.7, stone(), stone()); block(l, -0.8, 2.2, -0.8, 1.6, 0.25, 1.6, stone(), water)
    } else { plot(l, 0.0 - half + 2.0 + 10.0 * float(i), 0.0 - half + 2.0 + 10.0 * float(j), &seed) }
  } }
  l
}

# A crate where someone tapped, big enough to block a street; only where people walk.
fn put_crate(l: Level, m: NavMesh, x: float, y: float, z: float) -> bool {
  let s = navmesh.nearest(m, x, y, z, 0.6)
  if s.poly < 0 || abs(s.y - y) > 0.6 { return false }
  let wood = Paint { r: 0.62, g: 0.42, b: 0.27 }
  let lid = Paint { r: 0.74, g: 0.54, b: 0.35 }
  block(l, x - 1.1, y, z - 1.1, 2.2, 1.7, 2.2, wood, lid)
  true
}

# ---- the map ----

fn survey(l: Level) -> NavMesh { navmesh.build(l.verts, l.tris, navmesh.person(0.2)) or navmesh.empty() }

# The map as triangles, 7 numbers a corner: place, a shade for each polygon, and how far each edge is
# (so that the renderer can draw the edges).
fn sheet(m: NavMesh) -> [float] { sheet_or_fail(m) or [] }
fn sheet_or_fail(m: NavMesh) -> [float] <fails> {
  let out: [float] = []
  for p in 0..navmesh.count(m) {
    let a = m.first[p]
    let n = m.first[p + 1] - a
    for t in 1..n - 1 {
      for k in 0..3 {
        let c = m.corners[a + (if k == 0 { 0 } else { t + k - 1 })] * 3
        push(out, m.verts[c]); push(out, m.verts[c + 1] + 0.06); push(out, m.verts[c + 2])
        push(out, float(p * 37 % 16) / 15.0)
        # the edge across from each corner; one inside the polygon isn't drawn
        push(out, if k == 0 { 1.0 } else { 0.0 })
        push(out, if k == 1 { 1.0 } else if t == n - 2 { 0.0 } else { 1.0 })
        push(out, if k == 2 { 1.0 } else if t == 1 { 0.0 } else { 1.0 })
      }
    }
  }
  out
}

# ---- the people ----

struct People { who: Crowd, facing: [float], rest: [float], draw: [float], dice: [int] }

fn nobody(m: NavMesh, number: int) -> People { People { who: crowd.start(m), facing: [], rest: [], draw: [], dice: [1 + number] } }

fn chance(p: People) -> float { var d = Dice { s: p.dice[0] or 1 }; let r = roll(&d); try { p.dice[0] = d.s } else { }; r }

# Somewhere to stand: bigger polygons aren't likelier, but nobody will notice.
fn somewhere(p: People) -> NavSpot { somewhere_or_fail(p) or navmesh.nowhere() }
fn somewhere_or_fail(p: People) -> NavSpot <fails> {
  let m = p.who.map
  let q = floor(chance(p) * float(navmesh.count(m)))
  let a = m.first[q]
  let n = m.first[q + 1] - a
  let c = m.corners[a + floor(chance(p) * float(n))] * 3
  let t = chance(p)
  let x = m.centre[q * 3] * t + m.verts[c] * (1.0 - t)
  let z = m.centre[q * 3 + 2] * t + m.verts[c + 2] * (1.0 - t)
  NavSpot { poly: q, x: x, y: m.centre[q * 3 + 1], z: z }
}

fn join(p: People, x: float, y: float, z: float) -> bool {
  let i = crowd.add_person(p.who, x, y, z, 0.35, 1.8, 2.2 + 1.6 * chance(p), 9.0)
  if i < 0 { return false }
  push(p.facing, chance(p) * 6.283); push(p.rest, chance(p) * 2.0)
  true
}
fn fill(p: People, n: int) {
  for i in 0..n * 4 {
    if len(p.facing) >= n { return }
    let s = somewhere(p)
    if s.poly >= 0 { join(p, s.x, s.y, s.z) }
  }
}
# The same people on a new map, going where they were going.
fn carry(p: People, m: NavMesh) -> People {
  let q = nobody(m, p.dice[0] or 1)
  for i in 0..len(p.facing) {
    let s = crowd.place(p.who, i)
    if join(q, s.x, s.y, s.z) { if let t = p.who.target[i] { crowd.send(q.who, len(q.facing) - 1, t.x, t.y, t.z) } }
  }
  q
}

# Everyone comes to a place, in a widening spiral round it.
fn call_all(p: People, x: float, y: float, z: float) {
  for i in 0..len(p.facing) {
    let r = 0.62 * root(float(i))
    let a = 2.39996 * float(i)
    crowd.send(p.who, i, x + r * cos(a), y, z + r * sin(a))
    try { p.rest[i] = 6.0 + 3.0 * chance(p) } else { }
  }
}

# One frame: everybody walks; whoever has been standing a while sets off somewhere new.
fn live(p: People, dt: float) { crowd.step(p.who, dt); live_or_fail(p, dt) or 0 }
fn live_or_fail(p: People, dt: float) -> int <fails> {
  let c = p.who
  while len(p.draw) > len(p.facing) * 6 { pop(p.draw) }
  while len(p.draw) < len(p.facing) * 6 { push(p.draw, 0.0) }
  for i in 0..len(p.facing) {
    let v = root(c.vx[i] * c.vx[i] + c.vz[i] * c.vz[i])
    if c.state[i] == 0 || c.state[i] == 3 {
      p.rest[i] -= dt
      if p.rest[i] <= 0.0 { let s = somewhere(p); if s.poly >= 0 { crowd.send(c, i, s.x, s.y, s.z) }; p.rest[i] = 1.0 + 3.0 * chance(p) }
    }
    if v > 0.3 {                                      # turn towards where they're going
      var turn = atan2(c.vx[i], c.vz[i]) - p.facing[i]
      if turn > 3.14159 { turn -= 6.28318 }
      if turn < -3.14159 { turn += 6.28318 }
      var f = p.facing[i] + turn * min(1.0, dt * 9.0)
      if f > 3.14159 { f -= 6.28318 }
      if f < -3.14159 { f += 6.28318 }
      p.facing[i] = f
    }
    p.draw[i * 6] = c.x[i]
    p.draw[i * 6 + 1] = c.y[i]
    p.draw[i * 6 + 2] = c.z[i]
    p.draw[i * 6 + 3] = p.facing[i]
    p.draw[i * 6 + 4] = v
    p.draw[i * 6 + 5] = float(i)
  }
  0
}

# The way someone is about to walk: points for a line.
fn way(p: People, i: int) -> [float] {
  let out: [float] = []
  let a = crowd.place(p.who, i)
  if a.poly < 0 { return out }
  if let t = p.who.target[i] { for w in navmesh.path(p.who.map, a.x, a.y, a.z, t.x, t.y, t.z) { push(out, w.x); push(out, w.y); push(out, w.z) } }
  out
}

# A person, turned on a lathe: 9 numbers a corner, like the town. Colour 1, 0, 0 stands for clothes and 0, 1, 0 for skin.
fn doll() -> [float] {
  let l = Level { verts: [], tris: [], shape: [] }
  let ys = [0.0, 0.05, 0.85, 1.2, 1.32, 1.34, 1.42, 1.56, 1.7, 1.76]
  let rs = [0.16, 0.24, 0.17, 0.24, 0.10, 0.09, 0.16, 0.19, 0.12, 0.0]
  for k in 0..len(ys) - 1 { for i in 0..10 {
    let a = 0.628319 * float(i)
    let b = 0.628319 * float(i + 1)
    let y0 = ys[k] or 0.0
    let y1 = ys[k + 1] or 0.0
    let r0 = rs[k] or 0.0
    let r1 = rs[k + 1] or 0.0
    let skin = if k > 4 { 1.0 } else { 0.0 }
    quad(l, [r0 * sin(a), y0, r0 * cos(a), r0 * sin(b), y0, r0 * cos(b), r1 * sin(b), y1, r1 * cos(b), r1 * sin(a), y1, r1 * cos(a)], 1.0 - skin, skin, 0.0)
  } }
  block(l, -0.03, 1.5, 0.17, 0.06, 0.07, 0.07, Paint { r: 0.0, g: 1.0, b: 0.0 }, Paint { r: 0.0, g: 1.0, b: 0.0 })   # a nose, to see which way they face
  l.shape
}

# ---- looking at it ----

struct View { m: [float], x: float, y: float, z: float, fx: float, fy: float, fz: float, rx: float, rz: float, ux: float, uy: float, uz: float, wide: float, tall: float }

# From `far` away, looking at a point; the matrix is laid out as WebGPU wants it. tall is the tangent
# of half the angle seen from top to bottom.
fn look(tx: float, ty: float, tz: float, round_: float, up: float, far: float, tall: float, aspect: float) -> View {
  let fx = 0.0 - sin(round_) * cos(up)
  let fy = 0.0 - sin(up)
  let fz = 0.0 - cos(round_) * cos(up)
  let x = tx - fx * far
  let y = ty - fy * far
  let z = tz - fz * far
  let rx = cos(round_)
  let rz = 0.0 - sin(round_)
  let ux = 0.0 - rz * fy
  let uy = rz * fx - rx * fz
  let uz = rx * fy
  let wide = tall * aspect
  let near = 1.0
  let end = 400.0
  let k = end / (end - near)
  let a = over(1.0, wide)
  let b = over(1.0, tall)
  View { m: [rx * a, ux * b, fx * k, fx, 0.0, uy * b, fy * k, fy, rz * a, uz * b, fz * k, fz,
      0.0 - (rx * x + rz * z) * a, 0.0 - (ux * x + uy * y + uz * z) * b, 0.0 - (fx * x + fy * y + fz * z) * k - near * k, 0.0 - (fx * x + fy * y + fz * z)],
    x: x, y: y, z: z, fx: fx, fy: fy, fz: fz, rx: rx, rz: rz, ux: ux, uy: uy, uz: uz, wide: wide, tall: tall }
}

struct Hit { found: bool, x: float, y: float, z: float }

# What a tap at (sx, sy) touches; both go from -1.0 to 1.0, right and up.
fn touch(l: Level, v: View, sx: float, sy: float) -> Hit { touch_or_fail(l, v, sx * v.wide, sy * v.tall) or Hit { found: false, x: 0.0, y: 0.0, z: 0.0 } }
fn touch_or_fail(l: Level, v: View, a: float, b: float) -> Hit <fails> {
  let dx = v.fx + v.rx * a + v.ux * b
  let dy = v.fy + v.uy * b
  let dz = v.fz + v.rz * a + v.uz * b
  var near = 1000000.0
  for t in 0..len(l.tris) / 3 {
    let i = l.tris[t * 3] * 3
    let j = l.tris[t * 3 + 1] * 3
    let k = l.tris[t * 3 + 2] * 3
    let e1x = l.verts[j] - l.verts[i]
    let e1y = l.verts[j + 1] - l.verts[i + 1]
    let e1z = l.verts[j + 2] - l.verts[i + 2]
    let e2x = l.verts[k] - l.verts[i]
    let e2y = l.verts[k + 1] - l.verts[i + 1]
    let e2z = l.verts[k + 2] - l.verts[i + 2]
    let px = dy * e2z - dz * e2y
    let py = dz * e2x - dx * e2z
    let pz = dx * e2y - dy * e2x
    let det = e1x * px + e1y * py + e1z * pz
    if det > 0.0000001 {                                  # only what faces us
      let sx = v.x - l.verts[i]
      let sy = v.y - l.verts[i + 1]
      let sz = v.z - l.verts[i + 2]
      let u = over(sx * px + sy * py + sz * pz, det)
      let qx = sy * e1z - sz * e1y
      let qy = sz * e1x - sx * e1z
      let qz = sx * e1y - sy * e1x
      let w = over(dx * qx + dy * qy + dz * qz, det)
      let far = over(e2x * qx + e2y * qy + e2z * qz, det)
      if u >= 0.0 && w >= 0.0 && u + w <= 1.0 && far > 0.0 && far < near { near = far }
    }
  }
  Hit { found: near < 1000000.0, x: v.x + dx * near, y: v.y + dy * near, z: v.z + dz * near }
}
