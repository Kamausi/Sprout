#include <stdio.h>
long mean(long total, long count) { return total / count; }
int main(int argc, char **argv) { printf("%ld\n", mean(10, argc - 1)); }
