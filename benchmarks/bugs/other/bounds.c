#include <stdio.h>
long last(long *xs, long n) { return xs[n]; }
int main(void) { long xs[3] = {1, 2, 3}; printf("%ld\n", last(xs, 3)); }
