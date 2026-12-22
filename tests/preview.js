// The playground's live page preview, in Chromium at a phone's size. Needs Playwright.
// Build first: python3 playground/build.py. Then: node tests/preview.js [screenshot folder]
'use strict';
const path = require('path'), { chromium, devices } = require('playwright');
const shots = process.argv[2];
let bad = 0, n = 0;
const ok = (what, yes, got) => { n++; if (!yes) { bad++; console.log('WRONG', what, got === undefined ? '' : JSON.stringify(got)); } };
const HEAD = 'import page\n';

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(String(e.message)));
  await p.route(/^https?:/, (r) => r.abort());
  const url = 'file://' + path.resolve(__dirname, '../playground/index.html');
  await p.goto(url);
  const frame = () => p.frameLocator('#stage iframe:not(.next)');
  const until = async (f, arg) => { try { await p.waitForFunction(f, arg, { timeout: 8000 }); return true; } catch { return false; } };
  const status = (s) => until((s) => document.getElementById('timing').textContent.includes(s), s);
  const see = async (s) => { try { await frame().getByText(s).first().waitFor({ timeout: 8000 }); return true; } catch { return false; } };
  const tab = () => p.evaluate(() => document.querySelector('.tabs [aria-selected=true]').dataset.t);
  const type = (code) => p.fill('#src', code);
  const pageTab = () => p.isVisible('.tabs [data-t=page]');
  const example = (name) => p.selectOption('#ex', { label: name });

  ok('no Page tab for an ordinary program', !await pageTab());
  await example('Web page: a list');
  ok('the list shows', await see('1 to do')); ok('the Page tab opens', await tab() === 'page');
  ok('editor and page fit on one screen', await p.evaluate(() => { const e = document.querySelector('.ed').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return e.top > -2 && s.bottom <= innerHeight + 2; }));
  ok('the line numbers stay in the editor', await p.evaluate(() => { const g = document.getElementById('gut'); return getComputedStyle(g).overflowY === 'hidden' && g.getBoundingClientRect().bottom <= document.querySelector('.ed').getBoundingClientRect().bottom + 1; }));
  ok('called a web page', (await p.textContent('#native')).includes('a web page'));
  if (shots) await p.screenshot({ path: shots + '/list.png' });
  await frame().getByPlaceholder('What next?').fill('Milk'); await frame().getByPlaceholder('What next?').press('Enter');
  ok('typing and Enter work inside', await see('2 to do'));

  const code = await p.inputValue('#src');
  await type(code.replace('" to do"', '" left"'));
  ok('it follows what is typed', await see('1 left')); ok('one frame is left', await until(() => document.querySelectorAll('#stage iframe').length === 1));
  await type(code.replace('" to do"', '" left" +'));
  ok('a mistake is named with its line', await until(() => /^line \d+: /.test(document.getElementById('timing').textContent)));
  ok('and leaves the page alone', await see('1 left') && await tab() === 'page');

  await type(HEAD + 'print("hello <b>")\nwhile page.next() {\n  page.put("p", "first")\n  if page.button("stop") { let xs = [1]\n    assert len(xs) == 2 }\n  page.link("away", "https://example.com/x")\n}\n');
  ok('another program', await see('first'));
  await frame().getByText('away').click();
  ok('a link says where it goes', await status('https://example.com/x')); ok('and goes nowhere', await see('first'));
  await p.click('.tabs [data-t=out]');
  ok('prints show in Output, as text', (await p.textContent('#pane')).includes('hello <b>'));
  await p.click('.tabs [data-t=js]'); ok('JavaScript still shows', (await p.textContent('#pane')).includes('page_next'));
  await p.click('.tabs [data-t=page]'); await frame().getByText('stop').click();
  ok('a failure is told', await status('the page stopped'));
  await p.click('.tabs [data-t=out]'); ok('and is in Output', (await p.textContent('#pane')).includes('runtime error'));
  await p.click('.tabs [data-t=page]');

  await type(HEAD + 'var n = 0\nwhile page.next() {\n  page.put("p", "before")\n  while true { n = (n + 1) % 7; if n > 9 { break } }\n}\n');
  ok('a loop that never ends is stopped', await status('busy for 3 seconds'));
  await type(HEAD + 'var t = 0.0\nwhile page.next() {\n  t += page.frame()\n  page.put("p", if t > 4.0 { "long run" } else { "going" })\n  var k = 0\n  for i in 0..30000 { k += i }\n}\n');
  ok('a page that keeps moving is not', await see('long run'), await p.textContent('#timing'));

  // the frame can't reach the playground, and strangers' messages are ignored
  ok('sandboxed', await p.evaluate(() => { const f = document.querySelector('#stage iframe'); return f.getAttribute('sandbox') === 'allow-scripts allow-forms' && f.contentDocument === null; }));
  await p.evaluate(() => window.postMessage({ sprout: 'page', error: 'forged' }, '*')); await p.waitForTimeout(100);
  ok('forged message ignored', !(await p.textContent('#timing')).includes('forged'));

  await example('Web page: things that move');
  ok('canvas', await frame().locator('canvas').waitFor().then(() => true, () => false));
  const px = () => frame().locator('canvas').evaluate((c) => c.toDataURL().length + c.toDataURL().slice(-3000));
  const a = await px(); await p.waitForTimeout(300); ok('it moves', a !== await px());
  if (shots) await p.screenshot({ path: shots + '/moving.png' });
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await p.click('#run'); await p.waitForTimeout(700);
  ok('it takes the playground\'s theme', await frame().locator('html').evaluate((h) => getComputedStyle(h).colorScheme) === 'dark');
  if (shots) await p.screenshot({ path: shots + '/dark.png' });

  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s) => { window.copied = s; } }, configurable: true }); });
  await p.click('#copy'); ok('Copy says so', await status('copied: one HTML file'));
  const text = await p.evaluate(() => window.copied);
  ok('what is copied is the built file, not the preview', text.startsWith('<!doctype html>') && !text.includes('postMessage'));
  const q = await ctx.newPage(); await q.setContent(text); ok('and it works by itself', await q.locator('canvas').isVisible()); await q.close();

  await p.reload(); ok('it comes back after a reload', await until(() => document.querySelector('#stage iframe:not(.next)')));
  await example('Tour: hello');
  ok('an ordinary program again', await until(() => document.getElementById('pane').textContent.includes('hello, world')));
  ok('and the page is gone', !await pageTab() && await tab() === 'out' && await p.locator('#stage iframe').count() === 0 && !await p.isVisible('#copy'));
  await p.evaluate(() => localStorage.setItem('vela.busy', '1')); await p.reload();
  ok('a program that locked the page is not started again', (await p.textContent('#pane')).includes('never finished'));
  await p.click('#run'); ok('but Run starts it', await until(() => document.getElementById('pane').textContent.includes('hello, world')));
  ok('nothing wider than the phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  ok('only the two errors made on purpose', errors.length === 2 && /assert/.test(errors[0]) && /3 seconds/.test(errors[1]), errors);
  await b.close();
  console.log(`${n} checks, ${bad} wrong`); process.exit(bad ? 1 : 0);
})();
