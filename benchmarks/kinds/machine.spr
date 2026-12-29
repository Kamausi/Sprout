# A small machine that runs a program of its own: a loop with many branches.
enum Op { Load(r: int, v: int), Add(r: int, a: int, b: int), Mul(r: int, a: int, b: int), Mod(r: int, a: int, m: int), Less(r: int, a: int, b: int), Jump(to: int), Unless(r: int, to: int), Stop }
fn run(code: [Op]) -> int <fails> {
  let r = array(8, 0)
  var pc = 0
  var steps = 0
  while true {
    let op = code[pc]
    pc += 1
    steps += 1
    match op {
      Load(d, v) => { r[d] = v }
      Add(d, a, b) => { r[d] = r[a] + r[b] }
      Mul(d, a, b) => { r[d] = r[a] * r[b] }
      Mod(d, a, m) => { r[d] = r[a] % m }
      Less(d, a, b) => { r[d] = if r[a] < r[b] { 1 } else { 0 } }
      Jump(to) => { pc = to }
      Unless(c, to) => { if r[c] == 0 { pc = to } }
      Stop => { return r[1] * 100 + steps % 100 }
    }
  }
  0
}
let code = [Op.Load(0, 0), Op.Load(1, 7), Op.Load(2, 5000000), Op.Load(3, 1), Op.Load(4, 16807), Op.Less(5, 0, 2), Op.Unless(5, 11), Op.Mul(1, 1, 4), Op.Mod(1, 1, 2147483647), Op.Add(0, 0, 3), Op.Jump(5), Op.Stop]
print(run(code) or -1)
