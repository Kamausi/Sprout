<!-- Blocks of Sprout are marked `nim`: GitHub has no colours for Sprout, and Nim's fit. tests/readme.js runs all of them,
     and checks what their comments say they print. The numbers under "How fast is it?" are written by tools/readme_numbers.py. -->
<p align="center">
  <img src="docs/assets/banner.png" alt="Sprout, a programming language" width="620">
</p>

<p align="center">
  <b>Quick to write like a script, fast like C, and proven where it matters.</b>
</p>

<p align="center">
  <a href="#try-it">Try it</a> &nbsp;·&nbsp;
  <a href="docs/guide.md">Learn it in ten minutes</a> &nbsp;·&nbsp;
  <a href="#how-fast-is-it">Speed</a> &nbsp;·&nbsp;
  <a href="#proofs">Proofs</a> &nbsp;·&nbsp;
  <a href="#not-there-yet">Not there yet</a>
</p>

Many programs get written twice: first in a language that's quick to write, then the slow parts again in one that's
quick to run. Sprout is one language for both. Sketch without types, add them where speed matters, and write down what
must be true where a mistake would hurt.

## One function, three steps

**Sketch it.** No types, nothing to set up.

```nim
fn largest(xs) {
  var best = xs[0] or 0
  for x in xs { best = max(best, x) }
  best
}
print(largest([3, 1, 4, 1, 5]))   # 5
```

**Add types.** Now the same function becomes machine code, or WebAssembly in a browser.

```nim
fn largest(xs: [int]) -> int {
  var best = xs[0] or 0
  for x in xs { best = max(best, x) }
  best
}
print(largest([3, 1, 4, 1, 5]))   # 5
```

**Say what must be true.** Sprout proves it for every list there could ever be, not for the few you would test.

```nim
fn largest(xs: [int]) -> int
    requires len(xs) > 0
    ensures forall i in 0..len(xs): xs[i] <= result {
  var best = xs[0] or 0
  for i in 0..len(xs) invariant forall j in 0..i: xs[j] <= best {
    best = max(best, xs[i] or 0)
  }
  best
}
```

```
$ sprout verify largest.spr
  ✓  largest: 8 obligations proven, and it always terminates
```

## Try it

You need [Node](https://nodejs.org) 18 or later, and nothing else.

```
git clone https://github.com/Kamausi/Sprout.git
cd Sprout
bin/sprout run examples/00.spr
```

To begin with something of your own, put `bin` on your `PATH`, and:

```
sprout new shop react      # a folder with a first web page in it
cd shop
sprout dev                 # shows the page, and anew whenever you save
```

Or install nothing at all: download [`playground/index.html`](playground/index.html) and open it in a browser, on a
phone too. The whole language is in that one file. It runs, proves and formats your code on the device, without a
connection.

## One program, everywhere

| Command | What you get |
|---|---|
| `sprout run app.spr` | The program, running |
| `sprout build app.spr` | A native program, tuned for your computer. `--portable` makes one for others too. Needs clang. If the program describes a page: that page as one HTML file ([how](docs/pages.md)) |
| `sprout build app.spr --js` | One JavaScript file for Node or a web page |
| `sprout build app.spr --web` | WebAssembly for a page you already have ([how](docs/pages.md#inside-a-page-you-already-have)) |
| `sprout verify app.spr` | Proofs, or an input that breaks what you said |
| `sprout check app.spr`, `sprout fmt app.spr` | Mistakes found without running it; tidy code |
| `sprout dev`, `sprout new`, `sprout add` | The page while you write it; a project to begin in; libraries ([how](docs/projects.md)) |

Whichever you choose, the program prints exactly the same, down to the last digit. Thousands of random programs are run
every way there is to check that.

This is a complete web page:

```nim
import page

var count = 0
while page.next() {
  page.put("h1", "Clicks: " + str(count))
  if page.button("Add") { count += 1 }
}
```

## How fast is it?

<!-- numbers: chart -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/speed-dark.svg">
    <img src="docs/assets/speed-light.svg" alt="How many times as fast as C native Sprout is on 41 programs: from 8.9× (sorting numbers) to 0.4× (pieces of DNA)" width="500">
  </picture>
</p>
<!-- /numbers -->

<!-- numbers: speed -->
- **Native Sprout is faster than C on 25 of 41 programs** and about level on eight, and faster than Rust on 28 and about level on six. It checks every place in a list and every sum on the way, which C doesn't.
- **It's still behind** the faster of the two on 10, most of all on pieces of DNA (it takes 2.7 times as long), all shortest paths (2.0×), sudoku (1.5×) and knapsack (1.5×). That's what gets worked on next.
- **In a browser or Node**, with nothing installed, the same programs are faster than hand-written JavaScript on 36 of 41 and about level on two, up to 22 times as fast. Behind on permutations (1.2×), CRC checksums (1.2×) and Fourier transform (1.1×).
- **Among 23 languages** timed on the seven main programs, C++, Go, Java, C#, Swift, Julia, JavaScript and Python among them, native Sprout is the fastest on all of them. It's ahead of Blood, a new language with the same aims, on all of them too, natively and on the web.
<!-- /numbers -->

Each program does the same work in every language, and whole commands are timed, start to finish. The C programs are
written the way C usually is; by hand, with vector instructions, some could be faster. All of it can be run again from
[`benchmarks/`](benchmarks). [Every number](docs/benchmarks.md).

## Mistakes it doesn't let through

The same four mistakes in each language, in release builds ([the test](docs/benchmarks.md#bugs-the-language-stops)):

| | **Sprout** | C | Rust | Go, Java | JavaScript | Python |
|---|---|---|---|---|---|---|
| a sum beyond 64 bits | **found before it runs** | wrong answer | wrong answer | wrong answer | slightly wrong | right |
| past the end of a list | **doesn't compile** | wrong answer | stops | stops | `undefined` | stops |
| dividing by zero | **doesn't compile** | crashes | stops | stops | `Infinity` | stops |
| an endless loop | **found before it runs** | crashes | hangs | hangs | hangs | hangs |

Looking into a list or dividing can go wrong, so Sprout wants to know what should happen then:

```nim
fn average(xs: [int]) -> int {
  var sum = 0
  for x in xs { sum += x }
  sum / len(xs)
}
```

```
$ sprout check average.spr
error: integer '/' (divisor might be zero) can fail, and nothing here handles the failure
 --> average.spr:4:7
  |
4 |   sum / len(xs)
  |       ^
```

`sum / len(xs) or 0` settles it. The other two are found by `sprout verify --all`. Without that, a sum that's too large
stops the program and says in which line, and so does a loop when a whole round changes nothing that could end it.

## Proofs

Halfway between two numbers: `(lo + hi) / 2`. Java's own library
[had it that way for about nine years](https://research.google/blog/extra-extra-read-all-about-it-nearly-all-binary-searches-and-mergesorts-are-broken/)
before somebody's program broke. Sprout sees it at once:

```nim
fn middle(lo: int, hi: int) -> int
    requires 0 <= lo && lo <= hi
    ensures lo <= result && result <= hi {
  (lo + hi) / 2
}
```

```
$ sprout verify middle.spr
error: this addition can overflow: its result might not fit in a 64-bit int
4 |   (lo + hi) / 2
  |       ^
  = help: counterexample: lo = 1, hi = 9223372036854775807
```

With `lo + (hi - lo) / 2` it's proven, for all numbers. What's proven needs no check while the program runs, so it costs
nothing. The prover is part of Sprout and written in plain JavaScript: it works in the browser, on a phone too.
[More about proofs](docs/verification.md).

## A taste of the language

**When something fails, what it changed is undone.**

```nim
var gold = 100
let bag: [str] = []

fn buy(item: str, price: int) <fails> {
  gold -= price
  push(bag, item)
  if gold < 0 { fail }
}

try { buy("sword", 60) } else { print("no") }
try { buy("castle", 500) } else { print("no") }   # no
print(gold, bag)   # 40 ["sword"]
```

**A value can be one of several things**, and the compiler says which one you forgot.

```nim
enum Shape {
  Circle(r: float),
  Box(w: float, h: float),
  Dot
}

fn area(s: Shape) -> float {
  match s {
    Circle(r) => PI * r * r
    Box(w, h) => w * h
    Dot => 0.0
  }
}
print(area(Shape.Box(2.0, 3.5)))   # 7.0
```

**Several things at once:** wait for all of them, or take the first.

```nim
fn fetch(what: str, wait: float) -> str <suspends> {
  sleep(wait)
  what
}
print(sync {
  fetch("map", 0.02)
  fetch("players", 0.01)
})   # ["map", "players"]
print(race {
  fetch("far away", 0.3)
  fetch("nearby", 0.01)
})   # nearby
```

There's more in [the guide](docs/guide.md): functions that promise to change nothing, code that runs while compiling,
one function for many types, memory for hot code, and calling C.

## What comes with it

- **Every promise proven:** `arrays`, `math`, `stats`, and `rand`, which gives the same numbers for the same seed on every
  device.
- **Web pages:** `page`. **Files:** `json`, `csv`, `zlib`, `bin`. **Numbers:** `matrix`.
- **Finding the way:** `navmesh` through a level, `crowd` for many people at once, round walls and each other.

**Libraries**, each in a repository of its own, and in your project after `sprout add`:

- `react`, web pages out of parts that change by themselves: [React.spr](https://github.com/Kamausi/React.spr), after the example of React.
- `gsap`, movement on web pages: [GSAP.spr](https://github.com/Kamausi/GSAP.spr), after the example of GSAP.
- `three`, 3D scenes: [three.spr](https://github.com/Kamausi/three.spr), after the example of three.js.

**Your editor:** `sprout lsp` shows mistakes as you type, suggests names, jumps to where something is defined and renames
safely. There's an extension for VS Code. [How to set it up](docs/editors.md).

## Not there yet

- **Native programs** can't have functions without types, functions kept in variables, `sync`, `race` and `spawn`, or
  structs that hold a list of themselves (enums can). `sprout run`, `--js` and pages do all of it.
- **Proofs** know nothing yet about enums, variables outside functions or single letters of a text. What isn't proven is
  checked as the program runs.
- **Few libraries:** `sprout add` takes any from GitHub, but there are only three so far. There's no `sprout test` yet, no web
  server, and Sprout can't call JavaScript libraries.
- **Memory** is freed as soon as nothing uses it, natively. Data that leads back to itself, like a list inside itself,
  stays until the program ends. There's no checking of who owns what, as in Rust.
- It's version 0.7: things can still change.

## More to read

- [The guide](docs/guide.md): the language in ten minutes, and every built-in function
- [Proofs](docs/verification.md): what you can promise, and what the prover knows
- [Projects and libraries](docs/projects.md): `sprout new`, `add` and `dev`, and how to make a library
- [Web pages](docs/pages.md): whole pages in Sprout, and Sprout inside a page
- [Editors](docs/editors.md): VS Code, Neovim, Helix, Emacs
- [Benchmarks](docs/benchmarks.md): every measurement, and how to repeat it
- [Methods](docs/algorithms.md): the published ideas Sprout is built on
- [Sprout and Verse](docs/verse.md): next to the language its way of failing comes from

<details>
<summary><b>What's in this repository</b></summary>

| Folder | What's in it |
|---|---|
| `bin/` | The commands |
| `src/` | The compiler, the prover and the editor support: plain JavaScript that uses nothing from outside |
| `std/` | The library, written in Sprout. `std/checked/` holds the modules that aren't proven completely |
| `examples/` | Small programs, one for each part of the language; `examples/web/` is a page with a town and a crowd in it |
| `playground/` | The page that has everything in it, and what builds it |
| `editors/` | The VS Code extension |
| `benchmarks/` | Speed and mistakes, against more than 20 other languages |
| `tests/` | Every example and proof, and testers that write random programs and compare every way of running them |
| `tools/` | Helpers for working on Sprout |

`node tests/run.js` checks every example, every proof and the library (about a minute). [CLAUDE.md](CLAUDE.md) says how it
all fits together and which tests go with what, and [HANDOFF.md](HANDOFF.md) where things stand.

</details>

## License

[MIT](LICENSE)
