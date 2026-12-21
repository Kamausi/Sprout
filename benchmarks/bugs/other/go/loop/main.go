package main
import ("fmt"; "os")
func walk(n, step int64) int64 { var i, steps int64; for i < n { i += step; steps++ }; return steps }
func main() { fmt.Println(walk(10, int64(len(os.Args)-1))) }
