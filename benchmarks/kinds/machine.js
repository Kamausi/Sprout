const LOAD = 0, ADD = 1, MUL = 2, MOD = 3, LESS = 4, JUMP = 5, UNLESS = 6, STOP = 7;
function run(code) {
  const r = new Array(8).fill(0); let pc = 0, steps = 0;
  for (;;) { const o = code[pc++]; steps++;
    switch (o.op) { case LOAD: r[o.a] = o.b; break; case ADD: r[o.a] = r[o.b] + r[o.c]; break; case MUL: r[o.a] = r[o.b] * r[o.c]; break; case MOD: r[o.a] = r[o.b] % o.c; break; case LESS: r[o.a] = r[o.b] < r[o.c] ? 1 : 0; break; case JUMP: pc = o.a; break; case UNLESS: if (r[o.a] === 0) pc = o.b; break; case STOP: return r[1] * 100 + (steps % 100); } }
}
const op = (op, a = 0, b = 0, c = 0) => ({ op, a, b, c });
console.log(run([op(LOAD, 0, 0), op(LOAD, 1, 7), op(LOAD, 2, 5000000), op(LOAD, 3, 1), op(LOAD, 4, 16807), op(LESS, 5, 0, 2), op(UNLESS, 5, 11), op(MUL, 1, 1, 4), op(MOD, 1, 1, 2147483647), op(ADD, 0, 0, 3), op(JUMP, 5), op(STOP)]));
