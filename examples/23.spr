# print evaluates all of its arguments before it writes anything.
var name = "first"
fn rename() -> int { name = "second" + str(len(name)); print("renaming"); 1 }
print(name, rename(), name)            # "renaming" comes out first; the old name is still printed

fn show(xs: [str], i: int) <fails> { print("item:", xs[i]) }
var words = ["a" + "1", "b" + "2"]
try { show(words, 5) } else { print("failed, with no half-printed line") }

fn last_two(xs: [str]) <fails> { print(xs[0], pop(xs), xs) }
try { last_two(words) } else { print("no") }

fn only(xs: [str]) <fails> { print(xs[0], pop(xs), len(xs)) }   # prints a string that's just been popped
try { only(words) } else { print("no") }
