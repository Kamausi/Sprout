# Web pages in Sprout

A page is a loop. Each turn describes the whole page; `page.next()` makes the real page match, then waits
until something happens. What the page remembers is ordinary variables.

```
import page

var count = 0
while page.next() {
  page.put("h1", "Clicked " + str(count) + " times")
  if page.button("Add") { count += 1 }
}
```

```
bin/sprout build count.sp --page      # count.html: one file, nothing else needed
bin/sprout run count.sp               # prints the page's first HTML, for a quick look or a test
```

The playground shows the page live while you type, with nothing to install: pick one of its two *Web page* examples.
*Copy as HTML* there gives the same file as `--page`.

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

```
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

## Good to know

- **Text is only text.** Nothing in it is read as HTML. `set` refuses attributes that hold code (`onclick`) and
  `javascript:` addresses, and there is no way to add a `<script>`. `css` is trusted: don't build it from what others wrote.
- **Typed functions run as WebAssembly**, as everywhere; describing the page is JavaScript. So heavy work belongs in
  typed functions, and thousands of elements a frame belong on a canvas.
- A function that waits or can fail can't be handed to `tag`: do the waiting in `spawn`, handle the failure inside.
- `run` and native builds have no page. `run` prints the first turn's HTML; a native build says to use `--page`.
- A small page is about 13 KB (5.5 zipped): what a program doesn't use is left out. A page's own content rules must allow inline
  scripts and WebAssembly.
- Drawing is 2D. For WebGPU, use `sprout build --web` and `view()`, as `examples/web/` does.
