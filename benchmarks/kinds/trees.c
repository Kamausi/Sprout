#include <stdio.h>
#include <stdlib.h>
typedef struct Tree { struct Tree *l, *r; } Tree;
static Tree *build(int d){ Tree *t = malloc(sizeof *t); if (d == 0) { t->l = t->r = NULL; } else { t->l = build(d - 1); t->r = build(d - 1); } return t; }
static long count(Tree *t){ return t ? 1 + count(t->l) + count(t->r) : 0; }
static void drop(Tree *t){ if (!t) return; drop(t->l); drop(t->r); free(t); }
int main(void){
  int depth = 16; Tree *keep = build(depth); long total = 0;
  for (int d = 4; d <= depth; d += 4) {
    long rounds = 1L << (depth - d + 4), sum = 0;
    for (long i = 0; i < rounds; i++) { Tree *t = build(d); sum += count(t); drop(t); }
    total = (total * 31 + sum) % 1000000007;
  }
  printf("%ld\n", total + count(keep)); drop(keep); return 0;
}
