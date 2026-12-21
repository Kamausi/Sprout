#include <stdio.h>
long average(long a, long b) { return (a + b) / 2; }
int main(void) { printf("%ld\n", average(9000000000000000000L, 9000000000000000000L)); }
