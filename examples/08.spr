# A game loop in Sprout (the v0.5 game proof). The vec package does the vector math, and every typed
# function here, vec's included, compiles to WebAssembly. Top-level number lets are constants.
# The full game, with drawing and hot reload, is the Murmur page: demo/murmur in the source.
import vec

let BOIDS = 300
let RADIUS = 40.0
let SPEED = 70.0
let W = 960.0
let H = 540.0

struct Boid { pos: Vec2, vel: Vec2 }

# separation, alignment and cohesion between every pair: 90,000 checks a frame
fn flock(bs: [Boid], dt: float) {
  let r2 = RADIUS * RADIUS
  for &b in bs {
    var sep = vec.zero()
    var ali = vec.zero()
    var coh = vec.zero()
    var n = 0
    for o in bs {
      let d2 = vec.dist_sq(b.pos, o.pos)
      if d2 < r2 && d2 > 0.0001 {
        n += 1
        ali = vec.add(ali, o.vel)
        coh = vec.add(coh, o.pos)
        if d2 < 196.0 { sep = vec.add_scaled(sep, vec.sub(b.pos, o.pos), 1.0 / d2) }
      }
    }
    var acc = vec.scale(sep, 900.0)
    if n > 0 {
      let k = 1.0 / float(n)
      acc = vec.add_scaled(acc, vec.sub(vec.scale(ali, k), b.vel), 1.1)
      acc = vec.add_scaled(acc, vec.sub(vec.scale(coh, k), b.pos), 0.9)
    }
    b.vel = vec.limit(vec.add_scaled(b.vel, acc, dt), SPEED * 2.0)
    b.pos = vec.add_scaled(b.pos, b.vel, dt)
    b.pos.x = vec.wrap(b.pos.x, 0.0, W)
    b.pos.y = vec.wrap(b.pos.y, 0.0, H)
  }
}

# how lined up the flock is: 1.0 when every boid flies the same way
fn order(bs: [Boid]) -> float {
  var sum = vec.zero()
  for b in bs { sum = vec.add(sum, vec.normalize(b.vel)) }
  vec.length(sum) / float(len(bs))
}

var bs: [Boid] = []
for i in 0..BOIDS {
  let a = float(i) * 2.399
  push(bs, Boid { pos: vec.v2(W * 0.5 + cos(a) * float(i), H * 0.5 + sin(a) * float(i) * 0.5), vel: vec.from_angle(a * 7.0, SPEED) })
}
print("order at the start:", floor(order(bs) * 100.0), "%")
let frames = 300
let t0 = now()
for f in 0..frames { flock(bs, 1.0 / 60.0) }
let per = (now() - t0) * 1000.0 / float(frames)
print("order after", frames, "frames:", floor(order(bs) * 100.0), "%")
print("one frame of flocking:", floor(per * 100.0) / 100.0, "ms of the 16.7 ms a 60 fps frame has")
