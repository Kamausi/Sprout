# Enums with match: a value that is one of several shapes, each with its own fields.
# A weapon is idle, firing a burst, or reloading; `match` handles each case, and the
# compiler says which cases a match forgot. Typed enums run as WebAssembly and native code.
enum Weapon {
  Idle,
  Firing(shots: int, every: float, wait: float),
  Reloading(left: float)
}

fn update(w: Weapon, trigger: bool, dt: float) -> Weapon {
  match w {
    Idle => if trigger { Weapon.Firing(3, 0.1, 0.0) } else { Weapon.Idle }
    Firing(shots, every, wait) => {
      if wait > dt { Weapon.Firing(shots, every, wait - dt) }
      else if shots > 1 { Weapon.Firing(shots - 1, every, every) }
      else { Weapon.Reloading(0.5) }
    }
    Reloading(left) => if left > dt { Weapon.Reloading(left - dt) } else { Weapon.Idle }
  }
}

fn label(w: Weapon) -> str {
  match w {
    Idle => "ready"
    Firing(shots, _, _) => "firing (" + str(shots) + " left)"
    Reloading(_) => "reloading"
  }
}

var gun = Weapon.Idle
var t = 0.0
while t < 1.2 {
  gun = update(gun, t < 0.05, 0.1)
  print(str(round(t * 10.0) / 10.0) + "s", label(gun))
  t += 0.1
}
print(gun == Weapon.Idle)
