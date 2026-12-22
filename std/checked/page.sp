# Web pages. A page is a loop: each turn describes the whole page, and page.next() makes the real one
# match, then waits until something happens. State is ordinary variables.
#
#   import page
#   var count = 0
#   while page.next() {
#     page.put("h1", "Clicked " + str(count) + " times")
#     if page.button("Add") { count += 1 }
#   }
#
# `sprout build app.sp --page` makes one HTML file. `sprout run app.sp` prints the page's first HTML.

extern fn page_next() -> bool <suspends>
extern fn page_open(tag: str)
extern fn page_close()
extern fn page_name(name: str)
extern fn page_text(s: str)
extern fn page_set(name: str, value: str)
extern fn page_flag(name: str, on: bool)
extern fn page_title(s: str)
extern fn page_on(event: str) -> bool
extern fn page_value(now: str) -> str
extern fn page_ticked(now: bool) -> bool
extern fn page_entered() -> bool
extern fn page_pressed() -> str
extern fn page_frame() -> float
extern fn page_redraw()
extern fn page_fetch(method: str, url: str, body: str) -> [str] <suspends>
extern fn page_canvas(width: int, height: int)
extern fn page_draw(what: str, color: str, at: [float], text: str)
extern fn page_mouse(what: int) -> float

# Finishes the page the last turn described and waits for a click, a key, a frame... The first call returns at once.
fn next() -> bool <suspends> { unsafe { page_next() } }

# ---- what is on the page ----

# Text, just as it is: nothing in it is read as HTML.
fn text(s: str) { unsafe { page_text(s) } }

# An element with other things in it: page.tag("ul", fn() { ... })
fn tag(name: str, inside: fn()) { unsafe { page_open(name) }; inside(); unsafe { page_close() } }

# An element with only text in it: page.put("h1", "Hello")
fn put(name: str, s: str) { unsafe { page_open(name); page_text(s); page_close() } }

# A div of this CSS class.
fn box(class: str, inside: fn()) { unsafe { page_open("div"); page_set("class", class) }; inside(); unsafe { page_close() } }

# Sets an attribute of the element being described: page.set("class", "wide")
fn set(name: str, value: str) { unsafe { page_set(name, value) } }

# CSS for the element being described: page.style("color: red")
fn style(css: str) { unsafe { page_set("style", css) } }

# CSS rules for the whole page: page.css(".wide { width: 100% }")
fn css(rules: str) { unsafe { page_open("style"); page_text(rules); page_close() } }

# The title in the browser's tab.
fn title(s: str) { unsafe { page_title(s) } }

# Names the next element, so that it stays the same one when the elements around it move. Use it in lists that change.
fn name(id: str) { unsafe { page_name(id) } }

# ---- things to use: each gives back what the user just did ----

fn button(label: str) -> bool {
  unsafe { page_open("button"); page_text(label) }
  let hit = unsafe { page_on("click") }
  unsafe { page_close() }
  hit
}

# A line to type in: draft = page.input(draft, "What needs doing?")
fn input(now: str, hint: str) -> str {
  unsafe { page_open("input"); page_set("placeholder", hint); page_set("aria-label", hint) }
  let s = unsafe { page_value(now) }
  unsafe { page_close() }
  s
}

# Whether Enter was just pressed in the input before this.
fn entered() -> bool { unsafe { page_entered() } }

# Several lines to type in.
fn area(now: str, hint: str) -> str {
  unsafe { page_open("textarea"); page_set("placeholder", hint); page_set("aria-label", hint) }
  let s = unsafe { page_value(now) }
  unsafe { page_close() }
  s
}

fn check(label: str, now: bool) -> bool {
  unsafe { page_open("label"); page_open("input"); page_set("type", "checkbox") }
  let on = unsafe { page_ticked(now) }
  unsafe { page_close(); page_text(" " + label); page_close() }
  on
}

fn slider(label: str, now: float, low: float, high: float) -> float {
  unsafe {
    page_open("input"); page_set("type", "range"); page_set("aria-label", label)
    page_set("min", str(low)); page_set("max", str(high)); page_set("step", "any")
  }
  let s = unsafe { page_value(str(now)) }
  unsafe { page_close() }
  if s == str(now) { now } else { to_float(s) or now }
}

# A list to choose from; gives the place of the chosen one.
fn choose(label: str, options: [str], now: int) -> int {
  unsafe { page_open("select"); page_set("aria-label", label) }
  for i in 0..len(options) {
    unsafe { page_open("option"); page_set("value", str(i)); page_text(options[i] or ""); page_close() }
  }
  let s = unsafe { page_value(str(now)) }
  unsafe { page_close() }
  to_int(s) or now
}

fn link(label: str, url: str) { unsafe { page_open("a"); page_set("href", url); page_text(label); page_close() } }

# Whether this just happened to the element being described: page.on("click"), page.on("dblclick")
fn on(event: str) -> bool { unsafe { page_on(event) } }

# Turns an attribute without a value on or off: page.flag("disabled", true)
fn flag(name: str, on: bool) { unsafe { page_flag(name, on) } }

# The key just pressed anywhere on the page, such as "a" or "ArrowUp", or "" if none was.
fn pressed() -> str { unsafe { page_pressed() } }

# ---- time and the network ----

# Keeps the page moving: next() will wait for one frame at most. Gives the seconds since the last frame, at most 0.1.
fn frame() -> float { unsafe { page_frame() } }

# Asks for another turn, after a `spawn` block has changed something.
fn redraw() { unsafe { page_redraw() } }

# ok: it arrived and wasn't an error page. status is 0 if there was no answer at all.
struct Reply { ok: bool, status: int, text: str }

fn reply(parts: [str]) -> Reply {
  let status = to_int(parts[0] or "") or 0
  Reply { ok: status >= 200 && status < 300, status: status, text: parts[1] or "" }
}

# Fetches a page or a file. It waits, so call it in a `spawn` block to keep the page alive meanwhile.
fn get(url: str) -> Reply <suspends> { let parts = unsafe { page_fetch("GET", url, "") }; reply(parts) }
fn post(url: str, body: str) -> Reply <suspends> { let parts = unsafe { page_fetch("POST", url, body) }; reply(parts) }

# ---- drawing ----

# A place to draw, and what is drawn on it: page.canvas(300, 200, fn() { page.circle(...) })
# Places are counted from its top left corner. A color is any CSS color.
fn canvas(width: int, height: int, inside: fn()) {
  unsafe { page_open("canvas"); page_canvas(width, height) }
  inside()
  unsafe { page_close() }
}
fn rect(x: float, y: float, width: float, height: float, color: str) { unsafe { page_draw("rect", color, [x, y, width, height], "") } }
fn circle(x: float, y: float, radius: float, color: str) { unsafe { page_draw("circle", color, [x, y, radius], "") } }
fn line(x: float, y: float, to_x: float, to_y: float, width: float, color: str) { unsafe { page_draw("line", color, [x, y, to_x, to_y, width], "") } }
# corners: x, y, x, y, ...
fn shape(corners: [float], color: str) { unsafe { page_draw("shape", color, corners, "") } }
fn write(s: str, x: float, y: float, size: float, color: str) { unsafe { page_draw("write", color, [x, y, size], s) } }

# Where the mouse or finger is on the canvas being described, and whether it's pressed.
fn mouse_x() -> float { unsafe { page_mouse(0) } }
fn mouse_y() -> float { unsafe { page_mouse(1) } }
fn mouse_down() -> bool { unsafe { page_mouse(2) } > 0.0 }
