# Runtime navigation: turn a level's triangles into a map, find ways through it, walk a crowd.
# The polygon counts and sums below are the same as navcat's (a JavaScript version of Recast).
import navmesh
import crowd

var seed = 3
fn r() -> float { seed = seed * 48271 % 2147483647; float(seed) / 2147483647.0 }

struct Level { verts: [float], tris: [int] }
fn quad(l: Level, xs: [float]) { let n = len(l.verts) / 3; for x in xs { push(l.verts, x) }; for i in [0, 1, 2, 0, 2, 3] { push(l.tris, n + i) } }
fn box(l: Level, x: float, y: float, z: float, w: float, h: float, d: float) {
  let a = x + w
  let b = y + h
  let c = z + d
  quad(l, [x, b, z, x, b, c, a, b, c, a, b, z]); quad(l, [x, y, z, a, y, z, a, y, c, x, y, c])
  quad(l, [x, y, z, x, b, z, a, b, z, a, y, z]); quad(l, [x, y, c, a, y, c, a, b, c, x, b, c])
  quad(l, [x, y, z, x, y, c, x, b, c, x, b, z]); quad(l, [a, y, z, a, b, z, a, b, c, a, y, c])
}
fn level(size: float, things: int) -> Level {
  let l = Level { verts: [], tris: [] }
  quad(l, [0.0, 0.0, 0.0, 0.0, 0.0, size, size, 0.0, size, size, 0.0, 0.0])
  for k in 0..things {
    let x = r() * size * 0.9
    let z = r() * size * 0.9
    let w = 0.3 + r() * size / 5.0
    let d = 0.3 + r() * size / 5.0
    let q = r()
    if q < 0.5 { let h = 0.2 + r() * 3.0; box(l, x, 0.0, z, w, h, d) }
    else if q < 0.7 { let y = 2.0 + r() * 2.0; box(l, x, y, z, w, 0.3, d) }
    else if q < 0.85 { let h = 0.5 + r() * 3.0; quad(l, [x, 0.0, z, x, 0.0, z + d, x + w * 2.0, h, z + d, x + w * 2.0, h, z]) }
    else { for s in 0..6 { box(l, x + float(s) * 0.4, 0.0, z, 0.4, 0.3 * float(s + 1), d + 0.5) } }
  }
  l
}

fn total(xs: [float]) -> float { var t = 0.0; for x in xs { t += x }; t }
fn whole(xs: [int]) -> int { var t = 0; for i in 0..len(xs) { t = (t * 31 + (xs[i] or 0)) % 1000003 }; t }

for k in 0..4 {
  let l = level(12.0 + 4.0 * float(k), 8 + k * 4)
  let m = navmesh.build(l.verts, l.tris, navmesh.person(0.2)) or navmesh.empty()
  print(len(l.tris) / 3, "triangles:", navmesh.count(m), "polygons", len(m.verts) / 3, "corners", whole(m.corners), round(total(m.verts) * 1000.0))
  let a = navmesh.nearest(m, 1.0, 0.0, 1.0, 5.0)
  let way = navmesh.path(m, a.x, a.y, a.z, 11.0, 0.0, 11.0)
  for p in way { print("  ", round(p.x * 1000.0), round(p.y * 1000.0), round(p.z * 1000.0)) }
}
print(navmesh.count(navmesh.build([], [], navmesh.person(0.2)) or navmesh.empty()), len(navmesh.path(navmesh.empty(), 0.0, 0.0, 0.0, 1.0, 0.0, 1.0)), navmesh.nearest(navmesh.empty(), 0.0, 0.0, 0.0, 9.0).poly)
print(navmesh.count(navmesh.build([0.0, 1.0], [0, 1, 7], navmesh.person(0.2)) or navmesh.empty()))    # corners that aren't there

# thirty people cross a room with a wall in the middle, both ways at once
let room = Level { verts: [], tris: [] }
quad(room, [0.0, 0.0, 0.0, 0.0, 0.0, 20.0, 20.0, 0.0, 20.0, 20.0, 0.0, 0.0])
box(room, 9.0, 0.0, 0.0, 2.0, 3.0, 14.0)
let m = navmesh.build(room.verts, room.tris, navmesh.person(0.2)) or navmesh.empty()
let c = crowd.start(m)
fn home(i: int) -> float { if i % 2 == 0 { 2.0 + float(i % 6) } else { 13.0 + float(i % 6) } }
for i in 0..30 { let who = crowd.add(c, home(i), 0.0, 2.0 + float(i / 6)); if !crowd.send(c, who, 20.0 - home(i), 0.0, 2.0 + float(i / 6)) { print("can't go") } }
print(crowd.add(c, 99.0, 0.0, 99.0), crowd.send(c, 77, 1.0, 0.0, 1.0), crowd.place(c, 77).poly)
var touching = 0
var inside_wall = 0
for f in 0..1200 {
  crowd.step(c, 1.0 / 60.0)
  if f % 60 == 0 { for i in 0..30 {
    let p = crowd.place(c, i)
    if p.x > 8.8 && p.x < 11.2 && p.z < 14.2 { inside_wall += 1 }
    for j in 0..i { let q = crowd.place(c, j); if (p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z) < 0.49 { touching += 1 } }
  } }
}
var there = 0
for i in 0..30 { let p = crowd.place(c, i); if abs(p.x - 20.0 + home(i)) + abs(p.z - 2.0 - float(i / 6)) < 1.0 { there += 1 } }
print(there, "of 30 arrived;", inside_wall, "times inside the wall;", touching, "times overlapping")
crowd.leave(c, 3)
print(crowd.add(c, 1.0, 0.0, 1.0), crowd.add(c, 1.0, 0.0, 5.0))

# lists of empty lists take the type they're given
var grid: [[int]] = []
grid = [[], []]
if let row = grid[1] { push(row, 4) }
print(grid)
