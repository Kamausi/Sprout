# A web page in Sprout. Each turn of the loop describes the whole page; page.next() shows it, then waits
# for a click or a key. Change something here: the page follows.
import page

struct Task { what: str, done: bool }
var tasks = [Task { what: "Write a page in Sprout", done: true }, Task { what: "Add something of your own", done: false }]
var draft = ""

while page.next() {
  page.css("li { list-style: none; margin: .4rem 0 } ul { padding: 0 } .done { opacity: .5; text-decoration: line-through }")
  var left = 0
  for t in tasks { if !t.done { left += 1 } }
  page.put("h1", if left == 0 { "All done" } else { str(left) + " to do" })

  draft = page.input(draft, "What next?")
  if (page.entered() || page.button("Add")) && trim(draft) != "" {
    push(tasks, Task { what: trim(draft), done: false })
    draft = ""
  }
  page.tag("ul", fn() {
    for &t in tasks {
      page.tag("li", fn() {
        if t.done { page.set("class", "done") }
        t.done = page.check(t.what, t.done)
      })
    }
  })
}
