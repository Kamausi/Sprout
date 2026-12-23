#include <stdio.h>
#include <stdlib.h>
typedef struct { long key, left, right; } Node;
static Node *ns; static long len, cap;
static void push(Node n){ if (len == cap) { cap = cap ? cap * 2 : 16; ns = realloc(ns, cap * sizeof *ns); } ns[len++] = n; }
static void insert(long key){
  if (!len) { push((Node){key, -1, -1}); return; }
  long at = 0;
  for (;;) {
    if (key == ns[at].key) return;
    long next = key < ns[at].key ? ns[at].left : ns[at].right;
    if (next < 0) { push((Node){key, -1, -1}); if (key < ns[at].key) ns[at].left = len - 1; else ns[at].right = len - 1; return; }
    at = next;
  }
}
static long has(long key){
  long at = 0, steps = 0;
  while (at >= 0) { Node *n = &ns[at]; steps++; if (key == n->key) return steps; at = key < n->key ? n->left : n->right; }
  return 0;
}
int main(void){
  long seed = 7, total = 0;
  for (int i = 0; i < 200000; i++) { seed = seed * 16807 % 2147483647; insert(seed % 1000000); }
  for (long k = 0; k < 1000000; k++) total += has(k);
  printf("%ld\n", total + len); return 0;
}
