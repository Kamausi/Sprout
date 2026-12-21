# arena { ... }: manual memory for hot code.
# Sprout counts references by default, so memory is freed the moment nothing uses it. For code that
# makes lots of short-lived values every frame, wrap it in an arena: inside, new structs and strings
# skip the counting and are all freed at once when the block ends. The program means exactly the
# same thing with or without the arena (the JS backend ignores it); only the speed changes.
struct Vec { x: float, y: float }
fn add(a: Vec, b: Vec) -> Vec { Vec { x: a.x + b.x, y: a.y + b.y } }
fn scale(a: Vec, k: float) -> Vec { Vec { x: a.x * k, y: a.y * k } }

var ships = [Vec { x: 0.0, y: 0.0 }, Vec { x: 10.0, y: 5.0 }, Vec { x: -4.0, y: 8.0 }]
var log: [str] = []
var status = ""

for frame in 0..3 {
  arena {  # this frame's temporary memory
    var center = Vec { x: 0.0, y: 0.0 }
    for s in ships { center = add(center, s) }  # every add makes a new Vec: all freed together
    center = scale(center, 1.0 / float(len(ships)))
    for i in 0..len(ships) {
      if let s = ships[i] { try { ships[i] = add(s, scale(add(center, scale(s, -1.0)), 0.1)) } else { } }
    }
    # values that outlive the frame are copied out of the arena automatically:
    status = "frame " + str(frame) + ": center " + str(center)  # an older variable
    push(log, "f" + str(frame))  # an array (arrays live on the heap)
  }
}
print(status)
print(log, ships[0] or Vec { x: 0.0, y: 0.0 })

# An arena is an expression: its value is copied out too.
let summary = arena { "ships: " + str(len(ships)) + ", first at " + str(ships[0] or Vec { x: 0.0, y: 0.0 }) }
print(summary)
