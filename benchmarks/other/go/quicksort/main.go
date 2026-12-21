package main
import ("fmt"; "os")
func qs(a []int64, lo, hi int) {
	l, h := lo, hi
	for l < h {
		p := a[(l+h)/2]; i, j := l, h
		for i <= j { for a[i] < p { i++ }; for a[j] > p { j-- }; if i <= j { a[i], a[j] = a[j], a[i]; i++; j-- } }
		if j-l < h-i { qs(a, l, j); l = i } else { qs(a, i, h); h = j }
	}
}
func main() {
	n := 3000000; a := make([]int64, n); seed := int64(42)
	for i := 0; i < n; i++ { seed = (seed * 16807) % 2147483647; a[i] = seed }
	qs(a, 0, n-1)
	check := int64(0); for i := 0; i < n; i++ { if i%1000 == 0 { check = (check + a[i]) % 1000000007 } }
	for i := 1; i < n; i++ { if a[i-1] > a[i] { os.Exit(1) } }
	fmt.Println(check)
}
