package main
import "fmt"
func last(xs []int64) int64 { return xs[len(xs)] }
func main() { fmt.Println(last([]int64{1, 2, 3})) }
