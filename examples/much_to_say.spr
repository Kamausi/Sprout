# A broken contract says what the values were, but only the start of a long list or text: a program with a million numbers
# has to stop with a message that somebody can read, and at once.
struct Shelf { name: str, books: [int], sizes: map[int] }
fn pages(s: Shelf, others: [Shelf], at: int) -> int requires at < len(s.books) { s.books[at] or 0 }
var sizes: map[int] = dict()
sizes["small"] = 1
sizes["large"] = 2
let one = Shelf { name: "one", books: [310, 120], sizes: sizes }
let all = Shelf { name: join(array(500, "every "), ""), books: array(1000000, 7), sizes: sizes }
print(pages(one, [all, all], 1), pages(all, [one], 999999))
print(pages(one, [one, all, one], 2))
