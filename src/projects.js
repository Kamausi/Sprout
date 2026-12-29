// `sprout new`, `add`, `remove` and `dev`: what they do with what somebody typed, and what they say. The work itself is in packages.js (libraries) and
// dev.js (the page that's shown while somebody writes it). Node only, like native.js.
'use strict';
const fs = require('fs'), path = require('path'), packages = require('./packages.js');
const said = (s) => (/^[\w./-]+$/.test(s) ? s : `"${s}"`), plain = /^[\w-][\w. -]*$/;      // (as it has to be typed; a file's name without a folder)
const list = () => Object.entries(packages.known()).map(([n, l]) => `  ${n.padEnd(8)}${l.about}`).join('\n');
const HELLO = (name) => `# ${name}

fn greeting(who: str) -> str { "Hello, " + who }

print(greeting("world"))
`;

// A folder to begin in: its sprout.json, and a first program: the library's own, if it has one ("start" in its sprout.json: { "app.spr": "examples/start.spr" })
async function fresh(S, [name, library, ...more], say) {
  if (!name || more.length) throw new Error('sprout new needs a name, and perhaps a library to begin with: sprout new shop, sprout new shop react');
  const dir = path.resolve(name), title = path.basename(dir), there = fs.existsSync(dir); if (there && (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).length)) throw new Error(`there's something called ${name} already`);
  const made = []; for (let d = dir; !fs.existsSync(d); d = path.dirname(d)) made.push(d);
  const files = {}; let lib = null;
  try {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, packages.FILE), JSON.stringify({ title }) + '\n');
    if (library) {
      lib = (await packages.add(S, dir, library, say)).lib; const start = Object.entries(lib.info.start || {}), whole = fs.realpathSync(lib.dir);
      for (const [to, from] of start) {
        const at = path.resolve(lib.dir, String(from)); let real; try { real = fs.realpathSync(at); } catch { real = null; }
        if (!plain.test(to) || !real || !real.startsWith(whole + path.sep)) throw new Error(`${lib.name}: its ${packages.FILE} says that a project begins with ${to} (${from}), and that isn't there`); files[to] = fs.readFileSync(real);
      }
      if (!start.length) files['app.spr'] = `import ${lib.name}\n`;
    } else files['app.spr'] = HELLO(title);
    const main = Object.keys(files)[0], p = packages.find(dir), own = Object.keys(files); p.info = { title, main, ...(p.info.uses ? { uses: p.info.uses } : {}) }; packages.save(p);
    for (const f of own) fs.writeFileSync(path.join(dir, f), files[f]);
    const page = require('./make.js').kind(path.join(dir, main)), built = /\.html?$/i.test(main) ? main.replace(/\.html?$/i, '.built.html') : main.replace(/\.spr$/, page ? '.html' : ''); fs.writeFileSync(path.join(dir, '.gitignore'), `# what \`sprout build\` makes\n/${built}\n${page ? '' : `/${built}.exe\n`}`);
    say(`made ${name}${lib ? ` with ${lib.name}` : ''}: ${own.join(', ')}\n\n  cd ${said(name)}\n${page ? '  sprout dev      shows the page, and anew whenever you save' : `  sprout run      runs ${main}\n  sprout dev      runs it again whenever you save`}\n  sprout build    makes ${built}, which needs nothing else${page ? '' : ' (this takes clang)'}`);
  } catch (e) { if (there) for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true }); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); throw e; }      // (nothing half-done is left)
}

async function add(S, names, say) {
  if (!names.length) {
    const p = packages.find('.'); if (!p || !Object.keys(p.info.uses || {}).length) throw new Error(`which library? On Sprout's list:\n${list()}\nAny other one on GitHub: sprout add owner/repository    One in a folder: sprout add ../that/folder`);
    const { missing } = packages.libraries(p); await packages.ready(p, say); say(missing.length ? 'everything is there now' : `${Object.keys(p.info.uses).join(', ')}: all there`); return;
  }
  for (const n of names) {
    const { name, use, lib, was } = await packages.add(S, '.', n, say), which = packages.short(use), about = lib.info.about ? ` (${lib.info.about})` : '', listed = Object.values(packages.known()).some((l) => l.from.toLowerCase() === use.from.toLowerCase());
    if (was && was.sha256 && was.sha256 === use.sha256) say(`${name} is the newest there is (${which})`); else if (was && was.sha256 && use.sha256) say(`${name}: ${packages.short(was)} -> ${which}`);
    else say(`added ${name}${about}: \`import ${name}\``);
    if (lib.info.page && use.sha256 && !listed && !was) say(`(${lib.info.page} in it runs on this computer whenever you build a page with it)`);
  }
}

async function remove(S, names, say) {
  if (!names.length) throw new Error('sprout remove needs the library\'s name');
  for (const n of names) {
    const p = packages.remove('.', n), still = fs.readdirSync(p.dir).filter((f) => f.endsWith('.spr') && new RegExp(`^import[ \\t]+${n}\\b`, 'm').test(fs.readFileSync(path.join(p.dir, f), 'utf8')));
    say(`${n} isn't used any more${still.length ? `, but ${still.join(' and ')} still import${still.length === 1 ? 's' : ''} it` : ''}`);
  }
}

// Shows a page while somebody writes it, or runs a program again and again. A program that moves a page that's there already is shown in that page.
async function dev(S, file, { port, network = false, say, sprout }) {
  if (!fs.existsSync(file)) throw new Error(`there's no ${file}`); const n = port === null || port === undefined ? 7700 : Number(port); if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`--port needs a number up to 65535, not ${port}`);
  const p = packages.find(path.dirname(path.resolve(file))); if (p) await packages.ready(p, say);
  const { dev: show, rerun } = require('./dev.js'), { kind } = require('./make.js'), what = kind(file), done = '\nstop it with Ctrl+C';
  if (!what) { rerun(file, sprout, { say }); return; }
  let page = file;
  if (what === 'script') {
    const dir = path.dirname(path.resolve(file)), name = path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), asks = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f) && new RegExp(`<script\\b[^>]*\\bsrc=["']?(?:\\./)?${name}["'\\s>]`, 'i').test(fs.readFileSync(path.join(dir, f), 'utf8')));
    if (!asks.length) throw new Error(`${file} moves a page that's there already: put <script src="${path.basename(file)}"></script> into an HTML file, and show that`); page = path.join(dir, asks[0]);
  }
  const d = await show(S, page, { port: n, network, say }); say(`${d.url}${d.others.length ? `\n${d.others.join('\n')}` : ''}${done}\n`); await d.first; return d;
}
module.exports = { new: fresh, add, remove, dev };
