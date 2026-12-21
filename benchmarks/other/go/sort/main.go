package main
import ("fmt"; "os"; "slices")
func main() {
	n := 3000000; a := make([]int64, n); seed := int64(42)
	for i := 0; i < n; i++ { seed = (seed * 16807) % 2147483647; a[i] = seed }
	slices.Sort(a)
	check := int64(0); for i := 0; i < n; i++ { if i%1000 == 0 { check = (check + a[i]) % 1000000007 } }
	for i := 1; i < n; i++ { if a[i-1] > a[i] { os.Exit(1) } }
	fmt.Println(check)
}
