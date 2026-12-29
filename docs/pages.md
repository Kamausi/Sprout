# Web pages in Sprout

A page is a loop. Each turn describes the whole page; `page.next()` makes the real page match, then waits
until something happens. What the page remembers is ordinary variables.

```nim
import page

var count = 0
while page.next() {
  page.put("h1", "Clicked " + str(count) + " times")
  if page.button("Add") { count += 1 }
}
```

```
bin/sprout dev count.spr       # shows it, and anew whenever you save
bin/sprout build count.spr     # count.html: one file, nothing else needed
bin/sprout run count.spr       # prints the page's first HTML, for a quick look or a test
```

The playground shows the page live while you type, with nothing to install: pick one of its two *Web page* examples.
*Copy as HTML* there gives the same file as `sprout build`. For larger pages there's [React.spr](https://github.com/Kamausi/React.spr)
([how to use it](projects.md)): it's quicker, and a page made with it is WebAssembly throughout.

There is no HTML, no JavaScript and nothing to subscribe to. Only what differs is changed on the real page, so
what's typed, chosen or focused stays.

## What there is

| | |
|---|---|
| Text and elements | `text`, `put(tag, text)`, `tag(tag, fn() { ... })`, `box(class, fn() { ... })`, `link`, `title` |
| Looks | `css(rules)` for the page; `style(css)`, `set(name, value)` and `flag(name, on)` for the element being described |
| Things to use | `if button(label)`, `text = input(text, hint)` then `if entered()`, `area`, `on = check(label, on)`, `x = slider(label, x, low, high)`, `i = choose(label, options, i)`, `if on("dblclick")`, `pressed()` for keys |
| Lists that change | `name(id)` before an element keeps it the same one when those around it come and go |
| The network | `get(url)`, `post(url, body)`: a `Reply` with `ok`, `status` and `text`. They wait, so put them in `spawn { }` |
| Drawing | `canvas(width, height, fn() { ... })` with `rect`, `circle`, `line`, `shape`, `write`, and `mouse_x`, `mouse_y`, `mouse_down` |
| Movement | `t += frame()` keeps the page moving and gives the seconds since the last frame |

```nim
import page

var x = 0.0
var news = "..."
while page.next() {
  if page.button("Load") { spawn { news = page.get("news.txt").text } }
  page.put("p", news)
  x += 60.0 * page.frame()
  page.canvas(300, 40, fn() { page.circle(x, 20.0, 10.0, "tomato") })
}
```

## Inside a page you already have

`sprout build sky.spr --web` writes a JavaScript module with the program inside it as WebAssembly. What its functions make
stays in WebAssembly's memory between calls, so nothing is copied each time:

```nim
struct Star { x: float, y: float, speed: float }
struct Sky { stars: [Star], time: float }

fn make(count: int) -> Sky {
  let stars: [Star] = []
  for i in 0..count { push(stars, Star { x: float(i), y: 0.0, speed: 1.0 }) }
  Sky { stars: stars, time: 0.0 }
}

fn step(sky: inout Sky, seconds: float) {
  for &s in sky.stars { s.y += s.speed * seconds }
  sky.time += seconds
}
```

```js
import open from './sky.js'

const { fns } = await open()
const sky = fns.make(1000)             // it stays in WebAssembly
fns.step(sky, 0.5)                     // changed where it is
console.log(sky.time)                  // 0.5
console.log(sky.stars.at(2).x)         // 2
console.log(sky.stars.view().length)   // 3000
```

`view()` gives the numbers of a list as they lie in memory, one after the other, ready for WebGPU:
`device.queue.writeBuffer(buffer, 0, Float32Array.from(sky.stars.view()))`. Ask for it again after each call.
`read()` gives an ordinary JavaScript copy.

Memory cleans up after itself, but JavaScript only tells what's no longer used now and then, and never while a script goes on
without a pause. If you make something large again and again, say when you're done with it: `sky.free()`. Its memory is used
again right away, and using `sky` after that is an error. (A field called `read` or `free` is `$read` or `$free` out here.)

Graphics cards mostly want numbers of 32 bits. A function that writes them into `bytes` with `write_f32` saves that last step: `view()`
of bytes is a `Uint8Array` that goes to the card as it is.

Only functions that are typed all the way can be called like this; `sprout build` says which ones it left out, and why.
From Node, `await Sprout.open(source)` gives the same. [`examples/web/`](../examples/web) is a whole page made this way: a
town, its map, a crowd and a small WebGPU renderer (`node examples/web/build.js`).

## Good to know

- **Text is only text.** Nothing in it is read as HTML. `set` refuses attributes that hold code (`onclick`) and
  `javascript:` addresses, and there is no way to add a `<script>`. `css` is trusted: don't build it from what others wrote.
- **Typed functions run as WebAssembly**, as everywhere; describing the page is JavaScript. So heavy work belongs in
  typed functions, and thousands of elements a frame belong on a canvas.
- A function that waits or can fail can't be handed to `tag`: do the waiting in `spawn`, handle the failure inside.
- `run` and native builds have no page. `run` prints the first turn's HTML; `sprout build` makes the page.
- A small page is about 13 KB (5.5 zipped): what a program doesn't use is left out. A page's own content rules must allow inline
  scripts and WebAssembly.
- Drawing is 2D. For WebGPU, use `sprout build --web` and `view()`, as `examples/web/` does.
