package main
import ("fmt"; "strconv"; "strings")
func main() {
	vocab := strings.Split("time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact", " ")
	counts := map[string]int64{}; seed := int64(7)
	for i := 0; i < 2000000; i++ { seed = (seed * 16807) % 2147483647; w := vocab[seed%int64(len(vocab))] + strconv.FormatInt(seed%97, 10); counts[w]++ }
	best := int64(0); for _, v := range counts { if v > best { best = v } }
	fmt.Println(int64(len(counts))*100000 + best)
}
