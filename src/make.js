// One HTML file of a program, whoever draws its page: `sprout build` and `sprout dev`. Node only, like native.js.
//   app.spr      that imports `page`: the page it describes
//   app.spr      that imports a library with a page half: the page that the library makes of it. The library's sprout.json says which file that is,
//                { "page": "build.js" }: a module with page(src, o) -> a whole page, script(src, o) -> a script for a page that's there already, or both
//                (or promises of them), and perhaps check(src, o), which plays the program for a moment and throws what goes wrong then.
//                o: { S, name, title, modules, readFile, dev }, where dev means that it's being shown while somebody writes it
//   index.html   a page of one's own: every <script src="app.spr"></script> in it becomes a script that needs nothing else
'use strict';
const fs = require('fs'), path = require('path'), packages = require('./packages.js');
const SCRIPT = /<script\b[^>]*?\bsrc=(["']?)([^"'\s>]+\.spr)\1[^>]*>\s*<\/script>/gi, HTML = /\.html?$/i;
const wrong = (m) => Object.assign(new Error(m), { plain: true }), shown = (file) => path.relative(process.cwd(), file) || file;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { throw wrong(`can't read ${shown(file)}: ${e.code || e.message}`); } };
// (a program's text in a page: nothing in it may end the script)
const inside = (js) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const imports = (src) => [...src.matchAll(/^import[ \t]+(\w+)/gm)].map((m) => m[1]);

// Which library draws this program: { page, script, name }, or null. A library in a folder of one's own may have changed since the last time.
function drawer(m, src) {
  for (const n of imports(src)) {
    const lib = m.from[n]; if (!lib || lib.name !== n || !lib.info.page) continue; const file = path.resolve(lib.dir, lib.info.page), out = path.relative(lib.dir, file);
    if (out.startsWith('..') || path.isAbsolute(out) || !fs.existsSync(file)) throw wrong(`${n}: its sprout.json says that ${lib.info.page} makes its pages, and there's no such file in it`);
    if (!lib.use.sha256) for (const k of Object.keys(require.cache)) if (k.startsWith(fs.realpathSync(lib.dir) + path.sep)) delete require.cache[k];
    return { name: n, ...require(file) };
  }
  return null;
}
// What kind of program is it? 'page', 'script' (a library draws it into a page that's there already) or null: it has no page
function kind(file) { if (HTML.test(file)) return 'page'; const src = read(file), own = packages.modules(file); if (imports(src).includes('page') && !own.from.page) return 'page'; const d = drawer(own, src); return d ? (d.page ? 'page' : 'script') : null; }

async function draw(S, file, want, { title, dev, from, checks }) {
  const src = read(file), name = path.basename(file), dir = path.dirname(path.resolve(file)), own = packages.modules(file), modules = { ...own.texts, ...S.beside(file) }, d = drawer(own, src);
  const readFile = (p) => { for (const at of [dir, process.cwd()]) { try { return new Uint8Array(fs.readFileSync(path.resolve(at, p))); } catch { /* next */ } } return null; };
  if (!d) {
    if (!imports(src).includes('page')) throw wrong(`${name} has no page: it imports neither \`page\` nor a library that makes one`); if (want === 'script') throw wrong(`${from} asks for ${name}, but \`import page\` makes a whole page of its own: sprout build ${name}`);
    const w = S.webPage(src, { official: true, modules, readFile, title }); if (w.errors.length) throw wrong(w.errors.map((e) => S.report(src, e, name, modules)).join('\n\n')); return w.text;
  }
  if (!d[want]) throw wrong(want === 'script' ? `${from} asks for ${name}, but ${d.name} makes whole pages: sprout build ${name}` : `${name} moves a page that's there already: put <script src="${name}"></script> into an HTML file, and build that`);
  const o = { S, name, title, modules, readFile, dev }; if (d.check) checks.push(() => d.check(src, o)); return d[want](src, o);
}
// { text, dirs, check }: the whole page, the folders it's made of, and what finds the mistakes that only show while it runs: that's done already, unless it's
// for somebody who's writing it, and wants to see it first. A library that isn't on this computer yet is fetched first
async function make(S, file, { dev = false, say } = {}) {
  const at = path.resolve(file), dir = path.dirname(at), project = packages.find(dir); if (project) await packages.ready(project, say);
  const dirs = new Set([project ? project.dir : dir]), checks = [], libs = (f) => { for (const l of packages.modules(f).found.values()) if (!l.use.sha256) dirs.add(l.dir); }; let text;
  if (HTML.test(file)) {
    const html = read(at); let last = 0; text = '';
    for (const m of html.matchAll(SCRIPT)) { const p = path.resolve(dir, decodeURI(m[2])); libs(p); text += html.slice(last, m.index) + `<script>\n${inside(await draw(S, p, 'script', { dev, checks, from: path.basename(at) }))}</script>`; last = m.index + m[0].length; }
    text += html.slice(last);
  } else { libs(at); text = await draw(S, at, 'page', { dev, checks, title: (project && project.info.title) || path.basename(at).replace(/\.spr?$/, '') }); }
  const check = async () => { for (const c of checks) await c(); }; if (!dev) await check(); return { text, dirs: [...dirs], check };
}
module.exports = { make, kind, imports };
