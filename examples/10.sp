# Game packages: ecs keeps track of entities and their components, netsync turns state into packets.
# Component data lives in typed arrays indexed by entity id, so the systems run as WebAssembly.
import vec
import ecs
import netsync

let POS = 1
let VEL = 2

fn move(ids: [int], pos: [Vec2], vel: [Vec2], dt: float) {
  for id in ids {
    try {
      let p = vec.add_scaled(pos[id], vel[id], dt)
      pos[id] = vec.v2(vec.wrap(p.x, 0.0, 100.0), vec.wrap(p.y, 0.0, 100.0))
    } else { }
  }
}
fn snapshot(ids: [int], pos: [Vec2]) -> bytes {
  var w = netsync.writer()
  netsync.varint(&w, len(ids))
  for id in ids {
    netsync.varint(&w, id)
    let p = pos[id] or vec.zero()
    netsync.q16(&w, p.x, 0.0, 100.0)
    netsync.q16(&w, p.y, 0.0, 100.0)
  }
  netsync.bytes_of_writer(w)
}

var world = ecs.world()
var pos: [Vec2] = []
var vel: [Vec2] = []
for i in 0..50 {
  let e = ecs.create(&world)
  ecs.put(Vec2, pos, e.id, vec.v2(float(i * 2), 50.0), vec.zero())
  ecs.add(&world, e, POS) or print("?")
  if i % 5 == 0 {  # every fifth one moves
    ecs.put(Vec2, vel, e.id, vec.v2(3.0, 1.0), vec.zero())
    ecs.add(&world, e, VEL) or print("?")
  }
}
let movers = ecs.query(world, POS | VEL)
print(ecs.count(world), "entities,", len(movers), "of them move")

var last = snapshot(ecs.query(world, POS), pos)
for tick in 1..4 {
  move(movers, pos, vel, 0.1)
  let now = snapshot(ecs.query(world, POS), pos)
  let d = netsync.delta(last, now)
  print("tick", tick, ":", len(now), "bytes in full,", len(d), "as a delta")
  last = now
}
