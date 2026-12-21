package main
import "fmt"
func main() {
	size, iters, inside := 1000, 200, 0
	for py := 0; py < size; py++ { for px := 0; px < size; px++ {
		cx := float64(px)*3.0/float64(size) - 2.0; cy := float64(py)*2.0/float64(size) - 1.0
		x, y, k := 0.0, 0.0, 0
		for k < iters && x*x+y*y <= 4.0 { t := x*x - y*y + cx; y = 2.0*x*y + cy; x = t; k++ }
		if k == iters { inside++ }
	} }
	fmt.Println(inside)
}
