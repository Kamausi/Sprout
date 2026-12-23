#include <stdio.h>
enum { LOAD, ADD, MUL, MOD, LESS, JUMP, UNLESS, STOP };
typedef struct { int op; long a, b, c; } Op;
static long run(const Op *code){
  long r[8] = {0}, pc = 0, steps = 0;
  for (;;) {
    const Op *o = &code[pc++]; steps++;
    switch (o->op) {
      case LOAD: r[o->a] = o->b; break; case ADD: r[o->a] = r[o->b] + r[o->c]; break; case MUL: r[o->a] = r[o->b] * r[o->c]; break;
      case MOD: r[o->a] = r[o->b] % o->c; break; case LESS: r[o->a] = r[o->b] < r[o->c]; break; case JUMP: pc = o->a; break;
      case UNLESS: if (r[o->a] == 0) pc = o->b; break; case STOP: return r[1] * 100 + steps % 100;
    }
  }
}
int main(void){
  Op code[] = {{LOAD, 0, 0}, {LOAD, 1, 7}, {LOAD, 2, 5000000}, {LOAD, 3, 1}, {LOAD, 4, 16807}, {LESS, 5, 0, 2}, {UNLESS, 5, 11}, {MUL, 1, 1, 4}, {MOD, 1, 1, 2147483647}, {ADD, 0, 0, 3}, {JUMP, 5}, {STOP}};
  Op *volatile p = code; printf("%ld\n", run(p)); return 0;
}
