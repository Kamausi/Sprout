#include <stdio.h>
long walk(long n, long step) { long i = 0, steps = 0; while (i < n) { i += step; steps++; } return steps; }
int main(int argc, char **argv) { printf("%ld\n", walk(10, argc - 1)); }
