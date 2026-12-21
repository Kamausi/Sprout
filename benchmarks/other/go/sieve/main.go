package main
import "fmt"
func main() {
	n := 20000000; f := make([]bool, n+1); for i := range f { f[i] = true }; count := 0
	for i := 2; i <= n; i++ { if f[i] { count++; for j := i * i; j <= n; j += i { f[j] = false } } }
	fmt.Println(count)
}
