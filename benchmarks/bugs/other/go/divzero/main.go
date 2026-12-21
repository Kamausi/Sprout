package main
import ("fmt"; "os")
func mean(total, count int64) int64 { return total / count }
func main() { fmt.Println(mean(10, int64(len(os.Args)-1))) }
