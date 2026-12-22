# A page that moves: page.frame() keeps it going and gives the seconds since the last frame.
# The typed function runs as WebAssembly. Drag on the picture to pull the dots.
import page

struct Dot { x: float, y: float, vx: float, vy: float }
let W = 340.0
let H = 260.0

fn step(ds: [Dot], pull: bool, mx: float, my: float, dt: float) {
  for &d in ds {
    if pull { d.vx += (mx - d.x) * 4.0 * dt; d.vy += (my - d.y) * 4.0 * dt } else { d.vy += 200.0 * dt }
    d.x += d.vx * dt
    d.y += d.vy * dt
    if d.x < 4.0 { d.x = 4.0; d.vx = -0.8 * d.vx }
    if d.x > 336.0 { d.x = 336.0; d.vx = -0.8 * d.vx }
    if d.y < 4.0 { d.y = 4.0; d.vy = -0.8 * d.vy }
    if d.y > 256.0 { d.y = 256.0; d.vy = -0.8 * d.vy }
  }
}

var dots: [Dot] = []
for i in 0..60 { push(dots, Dot { x: random() * W, y: random() * H, vx: random() * 200.0 - 100.0, vy: 0.0 }) }
var color = 0
let colors = ["tomato", "seagreen", "royalblue"]

while page.next() {
  let dt = page.frame()
  color = page.choose("Colour", colors, color)
  page.canvas(340, 260, fn() {
    step(dots, page.mouse_down(), page.mouse_x(), page.mouse_y(), dt)
    page.rect(0.0, 0.0, W, H, "rgba(128, 128, 128, .15)")
    for d in dots { page.circle(d.x, d.y, 4.0, colors[color] or "gray") }
  })
}
