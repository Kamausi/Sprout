# Sprout in ten minutes

Every block here runs as it stands, and prints what its comments say: `tests/readme.js` checks that. Try them in the
[playground](../playground/index.html) (one file, no connection needed) or with `bin/sprout run file.spr`.

[Names and numbers](#names-and-numbers) · [Functions](#functions) · [Lists, maps and text](#lists-maps-and-text) ·
[When something can fail](#when-something-can-fail) · [Structs](#structs) · [Enums](#enums) ·
[Promises](#promises) · [What a function may do](#what-a-function-may-do) ·
[Several things at once](#several-things-at-once) · [More than one file](#more-than-one-file) ·
[One function for many types](#one-function-for-many-types) · [Memory](#memory) · [Keeping it fast](#keeping-it-fast) ·
[Files and bytes](#files-and-bytes) ·
[Calling C](#calling-c) · [Built-in functions](#built-in-functions)

## Names and numbers

`let` gives something a name for good. `var` makes a variable that can change. A `#` starts a comment.

```nim
let name = "Ada"
var tries = 0
tries += 1
print("hello,", name, tries)            # hello, Ada 1

print(7 / 2, 7 % 2, 7.0 / 2.0)          # 3 1 3.5
print(1_000_000, 0xff, 1.5e3)           # 1000000 255 1500.0
print(2 > 1 && !(3 == 4))               # true
```

- **`int`** is a whole number of 64 bits. If a result doesn't fit, the program stops and says where; it never carries on
  with a wrong number. (`wrap_add`, `wrap_sub` and `wrap_mul` wrap round on purpose, for hashes and the like.)
- **`float`** is a number with a fraction, 64 bits. An `int` becomes one by itself where a `float` is wanted.
- **`bool`** is `true` or `false`, **`str`** is text.
- `&`, `|`, `^`, `<<`, `>>` and `>>>` work on the lowest 32 bits of a number. `>>` keeps the sign, `>>>` fills up with zeros, so
  `x >>> 0` is those 32 bits as a number from 0 to 4294967295.

## Functions

The last value in a function is its result; `return` leaves earlier. Types are up to you: without them a function takes
anything, with them it's checked before it runs, and fast.

```nim
fn area(w: float, h: float) -> float { w * h }

fn larger(a: int, b: int) -> int {
  if a > b { return a }
  b
}

fn twice(f, x) { f(f(x)) }                  # no types: works for anything that fits

print(area(2.0, 3.5), larger(3, 8))         # 7.0 8
print(twice(fn(x) { x * 3 }, 2))            # 18
```

`if` and `match` have a value too: `let sign = if x < 0 { "-" } else { "+" }`.

A long sum can go on in the next line: `a`, and below it `- b`. Written `-b`, without the space, it's a value of its own.

## Lists, maps and text

```nim
let xs = [3, 1, 2]
push(xs, 9)
sort(xs)
print(xs, len(xs))                          # [1, 2, 3, 9] 4

for x in xs { if x > 2 { print(x) } }       # 3, then 9
for i in 0..3 { print(i) }                  # 0, then 1, then 2

var ages: map[int] = dict()                 # text to int, in the order they came
ages["Ada"] = 36
ages["Alan"] = 41
print(ages, has(ages, "Bob"))               # {"Ada": 36, "Alan": 41} false

let words = split("the quick brown fox", " ")
print(join(words, "-"), upper("done"))      # the-quick-brown-fox DONE

var n = 100
while n > 10 { n = n / 2 }
print(n)                                    # 6
```

A list or map is shared: after `let ys = xs`, both names mean the same list. An empty list needs its type
(`let names: [str] = []`), because nothing in it says.

## When something can fail

Looking into a list, dividing, reading a number from text: these can fail. A program that doesn't say what happens then
doesn't run. There are four ways to say it.

```nim
let xs = [10, 20, 30]

print(xs[1] or 0, xs[9] or 0)                                    # 20 0

if let x = xs[9] { print(x) } else { print("nothing there") }    # nothing there

try { xs[0] = 11; xs[9] = 1 } else { print("undone") }           # undone
print(xs)                                                        # [10, 20, 30]

fn half(x: int) -> int <fails> {        # hands it on to whoever calls
  if x % 2 != 0 { fail }
  x / 2
}
print(half(10) or 0, half(7) or 0)                               # 5 0
```

When a `try` fails, everything it changed is as it was before: variables, lists, maps and structs, also in the functions
it called. The same goes for the left side of an `or`, and for a condition.

## Structs

A struct is a value. Giving it another name makes a copy, and a function gets a copy too, unless it asks for the
original with `inout` and you hand it over with `&`.

```nim
struct Point { x: float, y: float }

let a = Point { x: 1.0, y: 2.0 }
var b = a
b.x = 9.0
print(a.x, b.x)                             # 1.0 9.0

fn move(p: inout Point, by: float) { p.x += by }
move(&b, 0.5)
print(b.x, a == b)                          # 9.5 false

let path = [a, b]
for &p in path { p.y = 0.0 }                # & again: change them where they are
print(path[1] or a)                         # Point{x: 9.5, y: 0}
```

## Enums

An enum is one of several things, each with what belongs to it. `match` takes them apart, and the compiler says which
one you forgot. An enum may hold itself.

```nim
enum Tree { Leaf, Node(left: Tree, value: int, right: Tree) }

fn insert(t: Tree, v: int) -> Tree {
  match t {
    Leaf => Tree.Node(Tree.Leaf, v, Tree.Leaf)
    Node(l, x, r) => if v < x { Tree.Node(insert(l, v), x, r) } else { Tree.Node(l, x, insert(r, v)) }
  }
}
fn sum(t: Tree) -> int {
  match t {
    Leaf => 0
    Node(l, x, r) => sum(l) + x + sum(r)
  }
}

var tree = Tree.Leaf
for v in [5, 2, 8, 1] { tree = insert(tree, v) }
print(sum(tree))                            # 16
```

## Promises

`requires` is what a function needs, `ensures` is what it promises in return. They're checked as the program runs,
until `sprout verify` proves them for every possible input. Then the checks are left out.

```nim
fn clamp(x: int, lo: int, hi: int) -> int <pure>
    requires lo <= hi
    ensures lo <= result && result <= hi {
  max(lo, min(x, hi))
}
print(clamp(12, 0, 10))                     # 10
```

```
$ sprout verify clamp.spr
  ✓  clamp: 1 obligation proven, and it always terminates
```

`invariant` says what stays true in every round of a loop, and `decreases` what gets smaller, so that it must end.
[More about proofs](verification.md).

## What a function may do

`<pure>`: changes nothing and only works something out. `<fails>`: can fail. `<suspends>`: can wait. The compiler holds
functions to it: a `<pure>` one that prints is refused.

```nim
fn distance(x: float, y: float) -> float <pure> { sqrt(x * x + y * y) }
print(distance(3.0, 4.0))                   # 5.0
```

## Several things at once

`sync` waits for all of them, `race` for the first and drops the rest, `spawn` for none.

```nim
fn fetch(name: str, seconds: float) -> str <suspends> {
  sleep(seconds)
  name
}

print(sync { fetch("map", 0.02)  fetch("players", 0.01) })      # ["map", "players"]
print(race { fetch("far away", 0.3)  fetch("nearby", 0.01) })   # nearby
spawn { fetch("music", 0.01) }
print("meanwhile")                                              # meanwhile
```

## More than one file

`import shapes` finds `shapes.spr` beside your file, a library that you've [added](projects.md) (`sprout add`), or one that
comes with Sprout. What's in it is called `shapes.something`.
Each file has its own types, so two may use the same name. (Sprout's files used to end in `.sp`. Those still run.)

```nim
# shapes.spr
struct Box { w: float, h: float }
fn area(b: Box) -> float <pure> { b.w * b.h }
```

```nim
import shapes
import stats

struct Box { label: str }                   # not the same as shapes.Box
let lid = shapes.Box { w: 2.0, h: 1.5 }
print(shapes.area(lid), Box { label: "tea" }.label)     # 3.0 tea
print(stats.median([4.0, 1.0, 9.0]))                    # 4.0
```

## One function for many types

A parameter that is a `type` makes a pattern: the compiler writes the function once for each type you use it with.
`comptime` runs ordinary Sprout while compiling, and only the result goes into the program.

```nim
fn total(T: type, xs: [T]) -> T {
  var sum = zero(T)
  for x in xs { sum += x }
  sum
}
print(total(int, [1, 2, 3]), total(float, [0.5, 0.25]))     # 6 0.75

fn powers(n: int) -> [int] {
  let xs = [1]
  for i in 1..n { push(xs, (xs[i - 1] or 0) * 2) }
  xs
}
let POWERS = comptime powers(8)
print(POWERS)                                               # [1, 2, 4, 8, 16, 32, 64, 128]
```

Inside such a pattern, `fields(T)`, `field(v, name)`, `field_type(T, name)`, `type_name(T)`, `is_struct(T)`,
`is_array(T)` and `elem(T)` tell about the type. [`examples/12.spr`](../examples/12.spr) prints and compares any struct
that way.

## Memory

You don't have to think about it. Natively, whatever nobody uses any more is freed at once, with no pauses. In code that
makes many short-lived things, an `arena` keeps them together and lets go of them all when it ends. The program means the
same with it or without.

```nim
struct Vec { x: float, y: float }

var total = 0.0
for frame in 0..3 {
  arena {
    let p = Vec { x: float(frame), y: 1.0 }
    total += p.x + p.y
  }
}
print(total)                                # 6.0
```

## Keeping it fast

Write a program the plain way first. Where it works hard, this is what counts:

- **Types.** A function with types becomes WebAssembly or machine code; one without them stays JavaScript.
- **Lists of numbers are the quickest**, on their own or in a struct. In the same loop, a list of structs takes about four
  times as long, and lists in a list (`rows[y][x]`) 3 to 16 times: keep the rows in one list, `cells[y * width + x]`.
- **In a browser, hand a function what it needs.** One that uses a variable from outside stays JavaScript there, and a loop
  in it can take a hundred times as long. Natively it makes hardly any difference.
- **A `try` inside a loop, not around it.** It has to remember all that was written since it began, to put it back.

```nim
struct Dots { x: [float], speed: [float] }

fn move(d: Dots, dt: float) {
  for i in 0..len(d.x) { try { d.x[i] += d.speed[i] * dt } else { } }
}

let dots = Dots { x: [0.0, 1.0], speed: [3.0, 5.0] }
move(dots, 0.5)
print(dots.x)                           # [1.5, 3.5]
```

## Files and bytes

Files are bytes, and what's in them is the library's business (`json`, `csv`, `zlib`, `bin`). A slice of bytes is a view
into them, not a copy.

```nim
let notes = read_file("notes.txt") or bytes_of("")
for line in split(text(notes), "\n") { if starts_with(line, "todo") { print(line) } }   # todo: water, then todo: wait
write_file("copy.txt", notes)
```

```nim
import json

let level = json.parse("{\"name\": \"cave\", \"enemies\": [{\"hp\": 30}]}") or null
print(json.at(level, "name") or "?", json.at(level, "enemies.0.hp") or 0)               # cave 30
```

## Calling C

Any C function can be declared and called, in native programs. Nothing about it can be checked, so the call says
`unsafe`.

```nim
extern fn hypot(a: float, b: float) -> float
print(unsafe { hypot(6.0, 8.0) })           # 10.0
```

## When a program stops

A few mistakes can't be handled, because going on would be worse. The program stops then, and says in which line:

- a whole number that doesn't fit in 64 bits;
- a promise (`requires`, `ensures`, `invariant`, `assert`) that doesn't hold;
- a loop in which a whole round changed nothing that could end it.

`sprout verify file.spr --all` looks for the first kind before the program runs, in every function.

## Built-in functions

Those marked *fails* need `or`, `if let`, `try` or `<fails>` around them.

**Numbers**

| | |
|---|---|
| `min(a, b)`, `max(a, b)` | the smaller, the larger |
| `abs(x)`, `sqrt(x)`, `pow(x, y)`, `exp(x)`, `log(x)` | give a `float` |
| `sin(x)`, `cos(x)`, `tan(x)`, `atan2(y, x)` | in radians; `sin` and `cos` give the same number on every device, to the last digit |
| `floor(x)`, `round(x)`, `int(x)` | to a whole number: down, to the nearest, towards zero |
| `float(x)` | a whole number or text as a `float` |
| `wrap_add(a, b)`, `wrap_sub(a, b)`, `wrap_mul(a, b)` | wrap round at 64 bits instead of stopping |
| `random()` | from 0 up to, but not including, 1. `rand` in the library gives the same numbers again for the same seed |
| `PI`, `INT_MIN`, `INT_MAX` | |

**Lists**

| | |
|---|---|
| `len(xs)` | how many |
| `push(xs, x)`, `pop(xs)` | add at the end; take from the end (*fails* when it's empty) |
| `sort(xs)` | smallest first, where it is; equal ones keep their order |
| `slice(xs, from, to)` | a part, without `to` (*fails* outside the list) |
| `concat(a, b)`, `array(n, x)` | both as a new list; `n` times `x` |

**Maps** (text to anything)

| | |
|---|---|
| `dict()` | a new one |
| `m[key]`, `has(m, key)` | *fails* when it isn't there; is it there? |
| `keys(m)`, `values(m)`, `remove(m, key)`, `len(m)` | in the order they came |

**Text**

| | |
|---|---|
| `str(x)`, `print(...)` | anything as text; on a line, with spaces between |
| `split(s, by)`, `join(list, between)` | apart; together |
| `find(s, part)`, `starts_with(s, part)`, `ends_with(s, part)` | where it is (*fails* when it isn't); yes or no |
| `replace(s, old, new)`, `repeat(s, n)`, `trim(s)`, `lower(s)`, `upper(s)` | |
| `to_int(s)`, `to_float(s)` | *fail* when it isn't a number |
| `s[i]`, `code(s)`, `char(n)` | the letter at `i` (*fails* outside); its number (*fails* when empty); back again |

**Files and bytes**

| | |
|---|---|
| `read_file(path)`, `map_file(path)`, `write_file(path, data)`, `exists(path)` | the first two *fail* when it can't be read; the second doesn't copy it into memory |
| `open(path)`, `read_chunk(f, size)`, `close(f)` | a large file, piece by piece |
| `text(b)`, `bytes_of(s)`, `new_bytes(n)`, `bytes_from(list)` | between bytes and other things |
| `read_f32(b, i)`, `read_f64(b, i)`, `read_i32(b, i)` | the number that starts at byte `i`: a float of 4 or 8 bytes, or a whole number of 4; *fail* when not all of it is there |
| `write_f32(b, i, x)`, `write_f64(b, i, x)`, `write_i32(b, i, n)` | puts one there, and *fails* the same way; of a larger `n`, the lowest 32 bits |
| `copy_bytes(to, i, from, j, n)` | `n` bytes at once, also within the same bytes; *fails* when they aren't all there |
| `f32_bytes(x)`, `f64_bytes(x)` | a float as new bytes |
| `embed(path)`, `embed_bytes(path)` | a file beside the program, put into it while compiling: text, or bytes |

**The rest**

| | |
|---|---|
| `now()`, `sleep(seconds)` | a clock in seconds; wait |
| `kind(x)` | what an untyped value is, as text |
| `old(x)` | in `ensures`: `x` as it was when the function began |
| `null_ptr()`, `is_null(p)`, `read_ptr(b, i)`, `ptr_str(p)`, `ptr_bytes(p, n)`, `ptr_cell(p)` | C's pointers, natively |
| `py_exec`, `py_eval`, `py_set`, `py_error` | what the `py` package calls Python with ([`examples/14.spr`](../examples/14.spr)) |
