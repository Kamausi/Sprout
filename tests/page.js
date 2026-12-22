// std/page in a real browser: what a program describes, what it does when used, and what stays put.
//   node tests/page.js          (needs Playwright; says so and passes if it isn't there)
const fs = require('fs'), path = require('path'), http = require('http');
const S = require('../src/load.js');
let pw; try { pw = require('playwright'); } catch { console.log('page: skipped, Playwright is not installed'); process.exit(0); }
let wrong = 0, n = 0;
const same = (what, got, want) => { n++; if (JSON.stringify(got) !== JSON.stringify(want)) { wrong++; console.log(`WRONG ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const pages = {
  sums: `import page
fn total(n: int) -> int { var t = 0; for i in 0..n { t += i % 7 }; t }
var n = 1000
while page.next() { page.put("p", str(total(n)) + " " + str(total(2 * n))); if page.button("More") { n *= 10 } }`,
  todo: `import page
struct Task { id: int, what: str, done: bool }
fn without(ts: [Task], id: int) -> [Task] { var kept: [Task] = []; for t in ts { if t.id != id { push(kept, t) } }; kept }
var tasks = [Task { id: 1, what: "one", done: false }, Task { id: 2, what: "a <b> & c", done: true }]
var draft = ""
var next_id = 3
while page.next() {
  page.title(str(len(tasks)) + " tasks")
  page.put("h1", str(len(tasks)) + " tasks")
  draft = page.input(draft, "What?")
  if (page.entered() || page.button("Add")) && draft != "" {
    push(tasks, Task { id: next_id, what: draft, done: false }); next_id += 1; draft = ""
  }
  var gone = -1
  page.tag("ul", fn() {
    for &t in tasks {
      page.name(str(t.id))
      page.tag("li", fn() {
        if t.done { page.set("class", "done") }
        t.done = page.check(t.what, t.done)
        page.input("", "note")
        if page.button("Remove") { gone = t.id }
      })
    }
  })
  if gone >= 0 { tasks = without(tasks, gone) }
}`,
  tools: `import page
var level = 0.5
var pick = 1
var note = "x"
var loud = ""
var got = "nothing"
var keys = ""
var boxes = 0
while page.next() {
  level = page.slider("Level", level, 0.0, 1.0)
  pick = page.choose("Fruit", ["apple", "pear", "fig"], pick)
  note = page.area(note, "Note")
  loud = upper(page.input(loud, "Loud"))
  page.put("p", str(level) + " " + str(pick) + " " + note + " " + loud)
  if page.button("Fetch") { spawn { let r = page.get("data.txt"); got = str(r.ok) + str(r.status) + r.text } }
  if page.button("Miss") { spawn { let r = page.get("nothing.txt"); got = str(r.ok) + str(r.status) } }
  if page.button("Send") { spawn { let r = page.post("echo", "hello"); got = r.text } }
  page.put("output", got)
  keys = keys + page.pressed()
  page.put("code", keys)
  page.tag("div", fn() { page.set("id", "area"); page.text("clicks " + str(boxes)); if page.on("click") { boxes += 1 } })
  page.tag("button", fn() { page.text("Off"); page.flag("disabled", boxes < 2) })
  page.tag("svg", fn() { page.tag("circle", fn() { page.set("r", "5") }) })
  page.link("Home", "https://example.com/")
}`,
  draw: `import page
var t = 0.0
var frames = 0
var x = 0.0
var down = false
while page.next() {
  if frames < 20 { t += page.frame(); frames += 1 }
  page.canvas(200, 100, fn() {
    x = page.mouse_x(); down = page.mouse_down()
    page.rect(0.0, 0.0, 200.0, 100.0, "rgb(0,0,255)")
    page.circle(50.0, 50.0, 10.0, "rgb(255,0,0)")
    page.shape([100.0, 0.0, 200.0, 0.0, 200.0, 100.0], "rgb(0,255,0)")
    page.line(0.0, 90.0, 40.0, 90.0, 6.0, "rgb(255,255,0)")
    page.write("hi", 5.0, 5.0, 14.0, "white")
  })
  page.put("p", str(frames) + " " + str(t > 0.0) + " " + str(round(x)) + " " + str(down))
}`,
  busy: `import page
var hits = 0
var turns = 0
while page.next() {
  turns += 1
  page.redraw()
  if page.button("Hit") { hits += 1 }
  page.put("p", str(hits))
}`,
  ends: `import page
var left = false
while page.next() && !left { left = page.button("Leave"); page.put("p", "<!--<script></script><script>window.bad = 1</script>") }
print("over")`,
};
const stops = {
  'page.set("onclick", "alert(1)")': /can't put code/, 'page.set("href", " java\\nscript:alert(1)")': /can't put code/,
  'page.tag("script", fn() { page.text("x") })': /can't have a <script>/, 'page.set("a b", "c")': /name of an attribute/, 'page.rect(0.0, 0.0, 1.0, 1.0, "red")': /inside page.canvas/, 'page.next()': /inside <div>/,
};
(async () => {
  // without a browser: the first turn as HTML
  for (const [what, src, want] of [['printed', pages.todo.replace('page.input("", "note")', ''), '<title>2 tasks</title>\n<h1>2 tasks</h1>\n<input placeholder="What?" aria-label="What?" value="">\n<button>Add</button>\n<ul><li><label><input type="checkbox"> one</label><button>Remove</button></li><li class="done"><label><input type="checkbox" checked> a &lt;b&gt; &amp; c</label><button>Remove</button></li></ul>']]) {
    const out = []; const r = await S.run(src, { out: (s) => out.push(s) }); same(what, [r.errors.length, out.join('\n')], [0, want]);
  }
  for (const [code, want] of Object.entries(stops)) {
    let said = 'nothing'; const inner = code === 'page.next()' ? 'page.box("a", fn() <suspends> { page.next() })' : `page.box("a", fn() { ${code} })`;
    try { const r = await S.run(`import page\nwhile page.next() { ${inner} }`, { out() {} }); if (r.errors.length) said = 'error: ' + r.errors[0].message; } catch (e) { said = e.message; }
    if (code !== 'page.next()') same(code, want.test(said), true); else same('page.next() inside an element is refused', said !== 'nothing', true);
  }
  const files = {}; for (const [k, src] of Object.entries(pages)) { const w = S.webPage(src, { title: k }); if (w.errors.length) { console.log(k, w.errors.map((e) => S.report(src, e)).join('\n')); process.exit(1); } files['/' + k] = w.text; }
  const server = http.createServer((q, a) => {
    if (q.url === '/echo') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => a.end(q.method + ' ' + b)); return; }
    if (q.url === '/data.txt') return a.end(' data');
    if (files[q.url]) { a.setHeader('content-type', 'text/html'); return a.end(files[q.url]); }
    a.statusCode = 404; a.end('no');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await pw.chromium.launch(), at = `http://127.0.0.1:${server.address().port}`;
  const go = async (k) => { const p = await browser.newPage(); p.setDefaultTimeout(5000); p.said = []; p.on('console', (m) => { if (!/404|willReadFrequently/.test(m.text())) p.said.push(m.text()); }); p.on('pageerror', (e) => p.said.push('ERROR ' + e.message)); await p.goto(`${at}/${k}`); await p.waitForSelector('#page > *'); return p; };
  const settle = (p) => p.evaluate(() => new Promise((ok) => setTimeout(ok, 60)));
  try {
    let p = await go('sums'); same('compiled functions', [await p.textContent('p'), files['/sums'].includes('$chars(')], ['2997 5995', true]); await p.click('text=More'); await settle(p); same('and again', [await p.textContent('p'), p.said], ['29994 59997', []]);
    p = await go('todo');
    const items = () => p.$$eval('li label', (l) => l.map((x) => x.textContent.trim()));
    same('title', await p.title(), '2 tasks'); same('text is only text', await items(), ['one', 'a <b> & c']);
    await p.fill('[placeholder="What?"]', 'three'); await p.press('[placeholder="What?"]', 'Enter'); await settle(p);
    same('Enter adds', [await items(), await p.inputValue('[placeholder="What?"]')], [['one', 'a <b> & c', 'three'], '']);
    await p.fill('[placeholder="What?"]', 'four'); await p.click('text=Add'); await settle(p); same('a button adds', (await items()).length, 4);
    await p.click('li:nth-child(1) [type=checkbox]'); await settle(p); same('a tick changes the class', await p.$$eval('li', (l) => l.map((x) => x.className)), ['done', 'done', '', '']);
    // named rows stay the same elements, with the focus, when one in front goes
    await p.evaluate(() => { const r = document.querySelectorAll('li')[2]; r.mark = 1; r.querySelector('[placeholder=note]').focus(); window.moved = 0; new MutationObserver((m) => { for (const x of m) window.moved += x.addedNodes.length; }).observe(document.querySelector('ul'), { childList: true }); });
    await p.evaluate(() => document.querySelector('li button').click()); await settle(p);
    same('the third row stayed itself', await p.evaluate(() => { const r = document.querySelectorAll('li')[1]; return [r.mark, r.contains(document.activeElement), window.moved]; }), [1, true, 0]);
    // two clicks before the program gets a turn: both count, each on the row it was meant for
    await p.evaluate(() => { const b = document.querySelectorAll('li button'); b[0].click(); b[1].click(); }); await settle(p); same('two quick clicks', await items(), ['four']);
    // typed while a click is still waiting for its turn
    await p.evaluate(() => { const i = document.querySelector('input'); document.querySelector('li [type=checkbox]').click(); i.value = 'late'; i.dispatchEvent(new Event('input')); }); await settle(p); same('nothing typed is lost', await p.inputValue('[placeholder="What?"]'), 'late');
    same('nothing went wrong', p.said, []);

    p = await go('tools'); const line = () => p.textContent('p');
    same('to begin with', await line(), '0.5 1 x ');
    await p.$eval('[type=range]', (e) => { e.value = '0.25'; e.dispatchEvent(new Event('input')); }); await p.selectOption('select', '2'); await p.fill('textarea', 'long'); await p.type('[placeholder=Loud]', 'abc'); await settle(p);
    same('each thing to use', [await line(), await p.inputValue('[placeholder=Loud]')], ['0.25 2 long ABC', 'ABC']);
    for (const [b, want] of [['Fetch', 'true200 data'], ['Miss', 'false404'], ['Send', 'POST hello']]) { await p.click(`text=${b}`); await p.waitForFunction((w) => document.querySelector('output').textContent === w, want).catch(() => {}); same(b, await p.textContent('output'), want); }
    await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('q'); await p.keyboard.press('ArrowUp'); await settle(p); same('keys', await p.textContent('code'), 'qArrowUp');
    same('a flag that is on', await p.$eval('text=Off', (e) => e.disabled), true); await p.click('#area'); await p.click('#area'); await settle(p);
    same('page.on, and a flag that goes off', [await p.textContent('#area'), await p.$eval('text=Off', (e) => e.disabled)], ['clicks 2', false]);
    same('svg', await p.$eval('circle', (e) => [e.namespaceURI, e.r.baseVal.value]), ['http://www.w3.org/2000/svg', 5]); same('nothing went wrong', p.said, []);

    p = await go('draw'); await p.waitForFunction(() => /^20 true/.test(document.querySelector('p').textContent)).catch(() => {});
    const dot = (x, y) => p.$eval('canvas', (c, [x, y]) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data).slice(0, 3), [x, y]);
    same('drawn', [await dot(50, 50), await dot(80, 50), await dot(190, 20), await dot(20, 90)], [[255, 0, 0], [0, 0, 255], [0, 255, 0], [255, 255, 0]]);
    const b = await (await p.$('canvas')).boundingBox(); await p.mouse.move(b.x + 70, b.y + 20); await p.mouse.down(); await settle(p); same('mouse down', (await line2(p)), '20 true 70 true'); await p.mouse.up(); await settle(p); same('mouse up', (await line2(p)), '20 true 70 false');
    same('nothing went wrong', p.said, []);

    p = await go('busy'); await p.click('text=Hit'); await p.click('text=Hit'); await settle(p); same('a page that always redraws still listens', await p.textContent('p'), '2');
    p = await go('ends'); same('text that looks like a script', await p.evaluate(() => window.bad), undefined); await p.click('text=Leave'); await settle(p); same('the loop can end', p.said, ['over']);
  } finally { await browser.close(); server.close(); }
  console.log(`page: ${n} checks, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
})().catch((e) => { console.log('WRONG', e.message); process.exit(1); });
const line2 = (p) => p.textContent('p');
