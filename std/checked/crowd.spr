# crowd: many people finding their way at once, round walls and each other.
#
#   import navmesh
#   import crowd
#   let m = navmesh.build(verts, tris, navmesh.person(0.2)) or navmesh.empty()
#   let c = crowd.start(m)
#   let who = crowd.add(c, 1.0, 0.0, 1.0)
#   crowd.send(c, who, 9.0, 0.0, 4.0)
#   crowd.step(c, 1.0 / 60.0)            # once a frame
#   let p = crowd.place(c, who)            # p.x, p.y, p.z
#
# The method is Detour's, by Mikko Mononen (github.com/recastnavigation, zlib licence): everyone keeps
# the list of polygons they'll cross, walks towards the next corner, tries many slightly different
# velocities to find the one that best avoids bumping into anybody, and slides along walls.

import navmesh

struct Crowd {
  map: NavMesh,
  work: NavSearch,
  # each person, by number
  alive: [bool],
  radius: [float], height: [float],
  speed: [float],              # the fastest they walk
  push: [float],               # how fast they can change speed, per second
  x: [float], y: [float], z: [float], poly: [int],
  vx: [float], vz: [float],    # how they're moving
  wx: [float], wz: [float],    # how they'd like to move
  nx: [float], nz: [float],    # how they've decided to move
  state: [int],                # 0 standing, 1 waiting for a route, 2 walking, 3 arrived
  target: [NavSpot],
  route: [[int]],              # the polygons ahead, target first
  near: [int], nears: [int],   # up to 6 people nearby
  walls: [float], wall_count: [int],         # up to 8 walls nearby: x, z, x, z and how far
  wall_x: [float], wall_z: [float],          # where they stood when `walls` was worked out
  # working space
  queue: [int],                # who's waiting for a route
  heads: [int], next: [int],   # people by grid square
  crossed: [int], corners: [float], others: [float], pattern: [float], dx: [float], dz: [float],
  turn: [int]
}

fn start(m: NavMesh) -> Crowd {
  Crowd { map: m, work: navmesh.search(m), alive: [], radius: [], height: [], speed: [], push: [], x: [], y: [], z: [], poly: [], vx: [], vz: [], wx: [], wz: [], nx: [], nz: [],
    state: [], target: [], route: [], near: [], nears: [], walls: [], wall_count: [], wall_x: [], wall_z: [], queue: [], heads: array(256, -1), next: [], crossed: [], corners: [], others: [], pattern: [], dx: [], dz: [], turn: [0] }
}

# Puts a person on the map, at the nearest place to x, y, z. Gives their number, or -1 if nowhere is
# within 2 units.
fn add(c: Crowd, x: float, y: float, z: float) -> int { add_person(c, x, y, z, 0.4, 1.8, 3.5, 8.0) }

fn add_person(c: Crowd, x: float, y: float, z: float, radius: float, height: float, speed: float, quickness: float) -> int
    requires radius > 0.0 && speed > 0.0 {
  let s = navmesh.nearest(c.map, x, y, z, 2.0)
  if s.poly < 0 { return -1 }
  for i in 0..len(c.alive) { if !(c.alive[i] or true) { settle(c, i, s, radius, height, speed, quickness) or 0; return i } }
  let i = len(c.alive)
  push(c.alive, true)
  push(c.radius, radius); push(c.height, height); push(c.speed, speed); push(c.push, quickness)
  push(c.x, s.x); push(c.y, s.y); push(c.z, s.z); push(c.poly, s.poly)
  push(c.vx, 0.0); push(c.vz, 0.0); push(c.wx, 0.0); push(c.wz, 0.0); push(c.nx, 0.0); push(c.nz, 0.0)
  push(c.dx, 0.0); push(c.dz, 0.0)
  push(c.state, 0); push(c.target, s); push(c.route, [s.poly])
  push(c.nears, 0); push(c.wall_count, -1); push(c.wall_x, 0.0); push(c.wall_z, 0.0); push(c.next, -1)
  for k in 0..6 { push(c.near, 0) }
  for k in 0..40 { push(c.walls, 0.0) }
  i
}

fn settle(c: Crowd, i: int, s: NavSpot, radius: float, height: float, speed: float, quickness: float) -> int <fails> {
  c.alive[i] = true
  c.radius[i] = radius; c.height[i] = height; c.speed[i] = speed; c.push[i] = quickness
  c.x[i] = s.x; c.y[i] = s.y; c.z[i] = s.z; c.poly[i] = s.poly
  c.vx[i] = 0.0; c.vz[i] = 0.0; c.wx[i] = 0.0; c.wz[i] = 0.0
  c.state[i] = 0
  c.target[i] = s
  stay(c.route[i], s.poly)
  c.wall_count[i] = -1
  0
}

fn stay(route: [int], poly: int) { navmesh.clear(route); push(route, poly) }

# Takes someone away. Their number may be given to the next person added.
fn leave(c: Crowd, i: int) { try { c.alive[i] = false } else { } }

# Sends someone to the nearest place to x, y, z. False if there's none within 2 units.
fn send(c: Crowd, i: int, x: float, y: float, z: float) -> bool { send_or_fail(c, i, x, y, z) or false }

fn send_or_fail(c: Crowd, i: int, x: float, y: float, z: float) -> bool <fails> {
  let s = navmesh.nearest(c.map, x, y, z, 2.0)
  if s.poly < 0 || !c.alive[i] { return false }
  c.target[i] = s
  let waiting = c.state[i] == 1
  c.state[i] = 1
  if !waiting { push(c.queue, i) }
  true
}

# Makes someone stand still.
fn halt(c: Crowd, i: int) { try { c.state[i] = 0; stay(c.route[i], c.poly[i]) } else { } }

# Where someone is. poly is -1 if there's no such person.
fn place(c: Crowd, i: int) -> NavSpot { spot(c, i) or navmesh.nowhere() }

fn spot(c: Crowd, i: int) -> NavSpot <fails> { NavSpot { poly: c.poly[i], x: c.x[i], y: c.y[i], z: c.z[i] } }

# Moves everyone on by dt seconds.
fn step(c: Crowd, dt: float) { try { advance(c, dt) } else { } }

fn advance(c: Crowd, dt: float) <fails> {
  find_routes(c, 4000)
  meet(c)
  c.turn[0] = (c.turn[0] + 1) % 8
  for i in 0..len(c.alive) { if c.alive[i] { steer(c, i) } }
  for i in 0..len(c.alive) { if c.alive[i] { avoid(c, i) } }
  for i in 0..len(c.alive) { if c.alive[i] {
    let most = c.push[i] * dt              # change speed no faster than they can
    var ax = c.nx[i] - c.vx[i]
    var az = c.nz[i] - c.vz[i]
    let a = sqrt(ax * ax + az * az)
    if a > most { ax *= most / a; az *= most / a }
    c.vx[i] += ax
    c.vz[i] += az
    let v = sqrt(c.vx[i] * c.vx[i] + c.vz[i] * c.vz[i])
    if v > 0.0001 { c.dx[i] = c.x[i] + c.vx[i] * dt; c.dz[i] = c.z[i] + c.vz[i] * dt }
    else { c.vx[i] = 0.0; c.vz[i] = 0.0; c.dx[i] = c.x[i]; c.dz[i] = c.z[i] }
  } }
  for round in 0..4 { apart(c) }
  for i in 0..len(c.alive) { if c.alive[i] { if c.dx[i] != c.x[i] || c.dz[i] != c.z[i] { walk(c, i) } } }
}

# ---- routes ----

# Works through the queue until it has looked at enough polygons for one frame.
fn find_routes(c: Crowd, budget: int) <fails> {
  var looked = 0
  var done = 0
  let n = len(c.queue)
  while done < n && looked < budget {
    let i = c.queue[done]
    done += 1
    if c.alive[i] && c.state[i] == 1 {
      let to = c.target[i]
      looked += navmesh.route(c.map, c.work, spot(c, i), to, c.route[i]) + 1
      let last = c.route[i][0]
      if last != to.poly { c.target[i] = navmesh.nearest_in(c.map, last, to.x, to.z) }       # as near as they can get
      c.state[i] = 2
    }
  }
  if done > 0 {
    for i in done..n { c.queue[i - done] = c.queue[i] }
    for i in 0..done { pop(c.queue) }
  }
}

# Someone moved: fix the start of their route. crossed holds the polygons they crossed, newest first
# (`straight` false), or the ones a straight walk would cross, oldest first.
fn mend(route: [int], crossed: [int], straight: bool) <fails> {
  # the polygon nearest the target that's in both
  let n = len(crossed)
  if n < 2 { return }
  for k in 0..len(route) {
    for t in 0..n {
      let j = if straight { n - 1 - t } else { t }
      if crossed[j] == route[k] {
        for x in k + 1..len(route) { pop(route) }
        var i = j - 1
        while i >= 0 { push(route, crossed[i]); i -= 1 }
        return
      }
    }
  }
}

# ---- who's nearby ----

fn square_of(x: int, z: int, mask: int) -> int { ((x & 4095) * 73 ^ (z & 4095) * 1031) & mask }

fn meet(c: Crowd) <fails> {
  let n = len(c.alive)
  var size = len(c.heads)
  while size < n { for i in 0..size { push(c.heads, -1) }; size *= 2 }
  for i in 0..size { c.heads[i] = -1 }
  var widest = 0.0
  for i in 0..n { if c.alive[i] { widest = max(widest, c.radius[i]) } }
  let reach = max(widest * 12.0, 0.001)
  for i in 0..n { if c.alive[i] {
    let h = square_of(floor(c.x[i] / reach), floor(c.z[i] / reach), size - 1)
    c.next[i] = c.heads[h]
    c.heads[h] = i
  } }
  for i in 0..n { if c.alive[i] { find_near(c, i, reach) } }
}

fn find_near(c: Crowd, i: int, reach: float) <fails> {
  let x = c.x[i]
  let y = c.y[i]
  let z = c.z[i]
  let gx = floor(x / reach)
  let gz = floor(z / reach)
  let range = c.radius[i] * 12.0
  let near = c.near
  let base = i * 6
  let mask = len(c.heads) - 1
  var n = 0
  for sz in gz - 1..gz + 2 { for sx in gx - 1..gx + 2 {
    var j = c.heads[square_of(sx, sz, mask)]
    while j >= 0 {
      if j != i {
        let dx = c.x[j] - x
        let dz = c.z[j] - z
        let d = dx * dx + dz * dz
        # near enough, and on the same floor; another square can share this list
        if d < range * range && abs(c.y[j] - y) < (c.height[i] + c.height[j]) * 0.5 {
          if floor(c.x[j] / reach) == sx && floor(c.z[j] / reach) == sz {
            var k = n
            if n == 6 { if d < off(c, i, near[base + 5]) { k = 5 } else { k = -1 } } else { n += 1 }
            if k >= 0 {
              while k > 0 {              # keep them nearest first
                let q = near[base + k - 1]
                if off(c, i, q) <= d { break }
                near[base + k] = q
                k -= 1
              }
              near[base + k] = j
            }
          }
        }
      }
      j = c.next[j]
    }
  } }
  c.nears[i] = n
}

fn off(c: Crowd, i: int, j: int) -> float <fails> { (c.x[j] - c.x[i]) * (c.x[j] - c.x[i]) + (c.z[j] - c.z[i]) * (c.z[j] - c.z[i]) }

# ---- where to ----

fn steer(c: Crowd, i: int) <fails> {
  c.wx[i] = 0.0
  c.wz[i] = 0.0
  let x = c.x[i]
  let z = c.z[i]
  let top = c.speed[i]
  if c.state[i] == 3 {                   # pushed off their spot: go back
    let to = c.target[i]
    if away(x, z, to.x, to.z) > c.radius[i] { c.state[i] = 2 }
  }
  if c.state[i] == 2 {
    let to = c.target[i]
    let here = spot(c, i)
    navmesh.clear_floats(c.corners)
    var n = navmesh.tighten(c.map, c.route[i], here, to, 3, c.corners)
    var first = 0
    while first < n {             # corners they're standing on are done
      if away(x, z, c.corners[first * 3], c.corners[first * 3 + 2]) > 0.01 { break }
      first += 1
    }
    if first >= n { c.state[i] = 3 }
    else {
      let ax = c.corners[first * 3]
      let az = c.corners[first * 3 + 2]
      let d = away(x, z, ax, az)
      # if they've been pushed off the route, perhaps they can see a better way to the corner
      if (i + c.turn[0]) % 8 == 0 && len(c.route[i]) > 2 && d < c.radius[i] * 30.0 {
        if navmesh.sight(c.map, here, ax, az, c.crossed) > 0.99 { mend(c.route[i], c.crossed, true) }
      }
      # head for the corner, leaning towards the one after it to round it off
      let last = if first + 1 < n { first + 1 } else { first }
      let bx = c.corners[last * 3] - x
      let bz = c.corners[last * 3 + 2] - z
      let b = max(sqrt(bx * bx + bz * bz), 0.001)
      let hx = ax - x - bx / b * d * 0.5
      let hz = az - z - bz / b * d * 0.5
      let h = sqrt(hx * hx + hz * hz)
      let ending = n - first == 1 && ax == to.x && az == to.z
      let slow = if ending { min(d / (c.radius[i] * 2.0), 1.0) } else { 1.0 }
      if h > 0.0 { c.wx[i] = hx / h * top * slow; c.wz[i] = hz / h * top * slow }
      if ending && d < 0.05 { c.state[i] = 3 }
    }
  }
  # keep a little distance from the people around
  let range = c.radius[i] * 12.0
  var px = 0.0
  var pz = 0.0
  let n = c.nears[i]
  if n > 0 && c.state[i] == 2 {
    for k in 0..n {
      let j = c.near[i * 6 + k]
      let dx = x - c.x[j]
      let dz = z - c.z[j]
      let d = dx * dx + dz * dz
      if d > 0.00001 {
        let r = sqrt(d)
        let w = 1.0 - d / (range * range)
        px += dx * w / r
        pz += dz * w / r
      }
    }
    let wx = c.wx[i] + px / float(n)
    let wz = c.wz[i] + pz / float(n)
    let v = sqrt(wx * wx + wz * wz)
    let s = if v > top { top / v } else { 1.0 }
    c.wx[i] = wx * s
    c.wz[i] = wz * s
  }
}

fn away(ax: float, az: float, bx: float, bz: float) -> float { sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az)) }

# ---- not bumping into things ----

# Walls near someone, kept until they've moved a bit.
fn look_for_walls(c: Crowd, i: int) <fails> {
  let x = c.x[i]
  let z = c.z[i]
  let range = c.radius[i] * 12.0
  if c.wall_count[i] >= 0 && away(x, z, c.wall_x[i], c.wall_z[i]) < range * 0.25 { return }
  c.wall_x[i] = x
  c.wall_z[i] = z
  let m = c.map
  let s = c.work
  let queue = s.heap
  let walls = c.walls
  let base = i * 40
  navmesh.clear(queue)
  s.round[0] += 1
  let round = s.round[0]
  push(queue, c.poly[i])
  s.seen[c.poly[i]] = round
  var n = 0
  var at = 0
  while at < len(queue) && at < 64 {
    let p = queue[at]
    at += 1
    let b = m.first[p + 1]
    var j = b - 1
    for e in m.first[p]..b {
      let f = m.corners[j] * 3
      let g = m.corners[e] * 3
      let ax = m.verts[f]
      let az = m.verts[f + 2]
      let bx = m.verts[g]
      let bz = m.verts[g + 2]
      let q = m.beyond[j]
      j = e
      var new = true
      if q >= 0 { new = s.seen[q] != round }
      if new {
        let t = navmesh.along(x, z, ax, az, bx, bz)
        let d = away(x, z, ax + (bx - ax) * t, az + (bz - az) * t)
        if d <= range {
          if q >= 0 { s.seen[q] = round; push(queue, q) }
          else {
            var k = n
            if n == 8 { if d < walls[base + 39] { k = 7 } else { k = -1 } } else { n += 1 }
            if k >= 0 {
              while k > 0 {
                let o = base + k * 5
                if walls[o - 1] <= d { break }
                for w in 0..5 { walls[o + w] = walls[o + w - 5] }
                k -= 1
              }
              let o = base + k * 5
              walls[o] = ax; walls[o + 1] = az; walls[o + 2] = bx; walls[o + 3] = bz; walls[o + 4] = d
            }
          }
        }
      }
    }
  }
  c.wall_count[i] = n
}

# Picks the velocity that's closest to the one they'd like and least likely to hit something soon.
fn avoid(c: Crowd, i: int) <fails> {
  let n = c.nears[i]
  let wx = c.wx[i]
  let wz = c.wz[i]
  let vx = c.vx[i]
  let vz = c.vz[i]
  if n == 0 && c.state[i] != 2 { c.nx[i] = 0.0; c.nz[i] = 0.0; return }
  if c.state[i] == 2 { look_for_walls(c, i) }
  let x = c.x[i]
  let z = c.z[i]
  let top = c.speed[i]
  # what's in the way: for each person where they are from here, how they move, their size with ours,
  # the direction to them and which way round is better; then each wall
  let o = c.others
  navmesh.clear_floats(o)
  for k in 0..n {
    let j = c.near[i * 6 + k]
    let ox = c.x[j] - x
    let oz = c.z[j] - z
    let d = max(sqrt(ox * ox + oz * oz), 0.000001)
    let dx = ox / d
    let dz = oz / d
    let left = if (c.wz[j] - wz) * dx - (c.wx[j] - wx) * dz > -0.01 { 1.0 } else { -1.0 }
    let r = c.radius[i] + c.radius[j]
    push(o, ox); push(o, oz); push(o, c.vx[j] + vx); push(o, c.vz[j] + vz)
    push(o, ox * ox + oz * oz - r * r); push(o, dx); push(o, dz); push(o, left)
  }
  var walls = 0
  if c.state[i] == 2 { for k in 0..c.wall_count[i] {
    let b = i * 40 + k * 5
    let ax = c.walls[b] - x
    let az = c.walls[b + 1] - z
    let ex = c.walls[b + 2] - c.walls[b]
    let ez = c.walls[b + 3] - c.walls[b + 1]
    if ax * ez - az * ex <= 0.0 {        # facing us
      walls += 1
      push(o, ax); push(o, az); push(o, ex); push(o, ez)
      push(o, if gap_to(ax, az, ex, ez) < 0.0001 { 1.0 } else { 0.0 })
    }
  } }
  let len_w = sqrt(wx * wx + wz * wz)
  if n == 0 && walls == 0 { c.nx[i] = wx; c.nz[i] = wz; return }

  # a pattern of points: two rings of seven around the middle, turned towards where we're heading
  let pat = c.pattern
  if len(pat) == 0 { for k in 0..30 { push(pat, 0.0) } }
  let hx = if len_w > 0.0 { wx / len_w } else { 0.0 }
  let hz = if len_w > 0.0 { wz / len_w } else { 0.0 }
  let step = 3.141592653589793 * 2.0 / 7.0
  for ring in 0..2 {
    let size = if ring == 0 { 1.0 } else { 0.5 }
    let turn = if ring == 0 { 0.0 } else { step * 0.5 }
    for k in 0..7 {
      let a = turn + step * float(k)
      let cs = cos(a)
      let sn = sin(a)
      pat[2 + (ring * 7 + k) * 2] = (hx * cs - hz * sn) * size
      pat[3 + (ring * 7 + k) * 2] = (hx * sn + hz * cs) * size
    }
  }
  var bx = wx * 0.4
  var bz = wz * 0.4
  var reach = top * 0.6
  let limit = (top + 0.001) * (top + 0.001)
  for round in 0..5 {                    # the best one becomes the middle of a smaller pattern
    var least = 1000000000000.0
    var mx = 0.0
    var mz = 0.0
    for k in 0..15 {
      let tx = bx + pat[k * 2] * reach
      let tz = bz + pat[k * 2 + 1] * reach
      if tx * tx + tz * tz <= limit {
        let p = penalty(o, n, walls, tx, tz, wx, wz, vx, vz, 1.0 / top, least)
        if p < least { least = p; mx = tx; mz = tz }
      }
    }
    bx = mx
    bz = mz
    reach *= 0.5
  }
  c.nx[i] = bx
  c.nz[i] = bz
}

# The square of how far the wall from a, going e, is from here.
fn gap_to(ax: float, az: float, ex: float, ez: float) -> float {
  let t = navmesh.along(0.0, 0.0, ax, az, ax + ex, az + ez)
  let x = ax + ex * t
  let z = az + ez * t
  x * x + z * z
}

# How bad it would be to go at x, z. Gives up once it's sure to be worse than `least`.
fn penalty(o: [float], people: int, walls: int, x: float, z: float, wx: float, wz: float, vx: float, vz: float, per_top: float, least: float) -> float <fails> {
  let horizon = 2.5
  let stray = 2.0 * away(x, z, wx, wz) * per_top + 0.75 * away(x, z, vx, vz) * per_top
  let spare = least - stray
  let soon = (2.5 / spare - 0.1) * horizon            # hitting anything sooner than this is too bad
  if spare <= 0.0 || soon >= horizon { return least }
  var first = horizon
  var side = 0.0
  for k in 0..people {
    let b = k * 8
    let rx = x * 2.0 - o[b + 2]                        # they'll dodge too: meet halfway
    let rz = z * 2.0 - o[b + 3]
    let dx = o[b + 5]
    let dz = o[b + 6]
    let turn = o[b + 7]
    side += max(0.0, min(1.0, min((dx * rx + dz * rz) * 0.5 + 0.5, (dx * rz - dz * rx) * turn * 2.0)))
    let a = rx * rx + rz * rz
    if a >= 0.0001 {
      let d = rx * o[b] + rz * o[b + 1]
      let e = d * d - a * o[b + 4]
      if e >= 0.0 {
        let r = sqrt(e)
        var t = (d - r) / a
        if t < 0.0 && d + r > 0.0 { t = t * -0.5 }     # already touching
        if t >= 0.0 && t < first { first = t; if t < soon { return least } }
      }
    }
  }
  for k in 0..walls {
    let b = people * 8 + k * 5
    let ex = o[b + 2]
    let ez = o[b + 3]
    var t = -1.0
    if o[b + 4] > 0.5 { if ex * z - ez * x >= 0.0 { t = 0.0 } }
    else {
      let d = z * ex - x * ez
      if abs(d) >= 0.000001 {
        let ax = 0.0 - o[b]
        let az = 0.0 - o[b + 1]
        let u = (ez * ax - ex * az) / d
        let v = (z * ax - x * az) / d
        if u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0 { t = u * 2.0 }
      }
    }
    if t >= 0.0 && t < first { first = t; if t < soon { return least } }
  }
  if people > 0 { side = side / float(people) }
  stray + 0.75 * side + 2.5 / (0.1 + first / horizon)
}

# ---- moving ----

# Pushes people who overlap apart: dx, dz hold where everyone is about to be.
fn apart(c: Crowd) <fails> {
  let n = len(c.alive)
  for i in 0..n { if c.alive[i] {
    var px = 0.0
    var pz = 0.0
    var hits = 0
    for k in 0..c.nears[i] {
      let j = c.near[i * 6 + k]
      var x = c.dx[i] - c.dx[j]
      var z = c.dz[i] - c.dz[j]
      let r = c.radius[i] + c.radius[j]
      let d = x * x + z * z
      if d <= r * r {
        let gap = sqrt(d)
        var by = 0.01
        if gap < 0.0001 {                # in the same spot: step to different sides
          let s = if i > j { 1.0 } else { -1.0 }
          let still = c.wx[i] == 0.0 && c.wz[i] == 0.0
          x = if still { s } else { 0.0 - c.wz[i] * s }
          z = if still { 0.0 } else { c.wx[i] * s }
        } else { by = (r - gap) * 0.35 / gap }
        px += x * by
        pz += z * by
        hits += 1
      }
    }
    c.nx[i] = if hits > 0 { px / float(hits) } else { 0.0 }
    c.nz[i] = if hits > 0 { pz / float(hits) } else { 0.0 }
  } }
  for i in 0..n { if c.alive[i] { c.dx[i] += c.nx[i]; c.dz[i] += c.nz[i] } }
}

fn walk(c: Crowd, i: int) <fails> {
  let s = navmesh.slide(c.map, c.work, spot(c, i), c.dx[i], c.dz[i], c.crossed)
  c.x[i] = s.x
  c.y[i] = s.y
  c.z[i] = s.z
  c.poly[i] = s.poly
  if c.state[i] >= 2 { mend(c.route[i], c.crossed, false) } else { stay(c.route[i], s.poly) }
}
