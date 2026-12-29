// The libraries that a program uses: `sprout add`, `sprout remove`, and where `import` finds them. Node only, like native.js.
//
// A project is a folder with a sprout.json in it:
//   { "main": "garden.spr", "uses": { "react": { "from": "Kamausi/React.spr", "commit": "48bb46d...", "sha256": "..." } } }
// A library is a folder like that too; its `main` is what `import` gives. What comes from the net lies in Sprout's cache folder, under a name made of what's
// in it. So all projects on a computer share it, a project has no folder full of other people's files, and whoever gets the project gets the very same
// libraries: if one byte differs, `sprout add` refuses it.
// Adding a library runs nothing of it. Its page half (if it has one) only runs when a program that imports it is built: see make.js.
'use strict';
const fs = require('fs'), path = require('path');      // (the rest is loaded when it's needed: `sprout run` looks in here every time)
const cacheDir = () => require('./native.js').cacheDir();
const MOST = 2 ** 27, MOST_OPEN = 2 ** 29, FILE = 'sprout.json';      // bytes of a download, and of what's in it
const GITHUB = process.env.SPROUT_GITHUB || 'https://codeload.github.com';      // (the tests have one of their own)
const known = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'libraries.json'), 'utf8'));
const NAME = /^[a-z_]\w*$/i, here = (from) => /^(?:\.{1,2}(?:[\\/]|$)|[\\/]|[a-z]:[\\/])/i.test(from), short = (use) => (use.commit || use.sha256 || '').slice(0, 7);

// One file from the net. (Node's own fetch doesn't go through a company's proxy.)
function get(url, hops = 5) {
  const http = require('http'), https = require('https'), tls = require('tls');
  const u = new URL(url), plain = u.protocol === 'http:', env = process.env, out = env.NO_PROXY || env.no_proxy || '';
  const direct = out.split(',').map((s) => s.trim().replace(/^\*?\./, '')).some((s) => s && (s === '*' || u.hostname === s || u.hostname.endsWith('.' + s))), via = !plain && !direct && (env.HTTPS_PROXY || env.https_proxy);
  if (plain && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return Promise.reject(new Error(`${u.host} is only there without encryption (http:), so anybody on the way could change it`));
  return new Promise((done, fail) => {
    const answer = (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) { r.resume(); if (hops) done(get(new URL(r.headers.location, url).href, hops - 1)); else fail(new Error(`${u.host} sends us round in circles`)); return; }
      if (r.statusCode !== 200) { r.resume(); fail(Object.assign(new Error(`${u.host} says ${r.statusCode}`), { status: r.statusCode })); return; }
      const parts = []; let size = 0;
      r.on('data', (b) => { size += b.length; if (size > MOST) r.destroy(new Error(`that's more than ${MOST >> 20} MB`)); else parts.push(b); }); r.on('end', () => done(Buffer.concat(parts))); r.on('error', fail); r.on('aborted', () => fail(new Error(`${u.host} hung up halfway`)));
    };
    // (a proxy leaves the line open when everything has arrived, and breaks it off some time later: nobody would be there any more to hear of that)
    const ask = (more, line) => { const q = (plain ? http : https).get(u, { headers: { 'user-agent': 'sprout', connection: 'close' }, timeout: 30000, ...more }, answer); q.on('close', () => { if (line) line.destroy(); }); q.on('error', fail); q.on('timeout', () => q.destroy(new Error(`${u.host} doesn't answer`))); };
    if (!via) { ask({}); return; }
    const p = new URL(via), who = p.username ? { 'proxy-authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString('base64') } : {};
    const c = (p.protocol === 'https:' ? https : http).request({ host: p.hostname, port: p.port || (p.protocol === 'https:' ? 443 : 80), method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, headers: who, timeout: 30000 });
    c.on('connect', (r, socket) => { socket.on('error', () => {}); if (r.statusCode === 200) ask({ agent: false, createConnection: () => tls.connect({ socket, servername: u.hostname }) }, socket); else { socket.destroy(); fail(new Error(`the proxy says ${r.statusCode}`)); } });
    c.on('timeout', () => c.destroy(new Error(`the proxy ${p.host} doesn't answer`))); c.on('error', fail); c.end();
  });
}

// What's in a .tar.gz: { files: Map of path -> bytes, commit }. The folder that everything lies in is left out. Only ordinary files count, and only ones that stay inside.
function unpack(packed) {
  const b = require('zlib').gunzipSync(packed, { maxOutputLength: MOST_OPEN }), files = new Map(), damaged = () => { throw new Error('the download is damaged'); }; let at = 0, long = null, commit = null;
  const text = (from, n) => { let e = from; while (e < from + n && b[e]) e++; return b.toString('utf8', from, e); };
  const notes = (from, to) => { const r = {}; while (from < to) { const gap = b.indexOf(32, from), n = parseInt(b.toString('latin1', from, gap), 10); if (!(n > 0) || from + n > to) damaged(); const s = b.toString('utf8', gap + 1, from + n - 1), k = s.indexOf('='); r[s.slice(0, k)] = s.slice(k + 1); from += n; } return r; };
  while (at + 512 <= b.length && b[at]) {
    const size = parseInt(text(at + 124, 12).trim() || '0', 8), kind = String.fromCharCode(b[at + 156] || 48), from = at + 512; if (!(size >= 0) || from + size > b.length) damaged();
    if (kind === 'g') { commit = notes(from, from + size).comment || commit; } else if (kind === 'x') { long = notes(from, from + size).path ?? long; } else if (kind === 'L') { long = text(from, size); } else {
      const front = b.toString('latin1', at + 257, at + 263) === 'ustar\0' ? text(at + 345, 155) : '', full = long ?? (front ? front + '/' : '') + text(at, 100), name = full.split('/').slice(1).join('/'); long = null;
      if (kind === '0' && name) { if (/[\\\0-\x1f:]/.test(name) || name.split('/').some((s) => !s || s === '.' || s === '..')) throw new Error(`a file in there wants to lie somewhere else: ${JSON.stringify(name)}`); files.set(name, b.subarray(from, from + size)); }
    }
    at = from + Math.ceil(size / 512) * 512;
  }
  if (!files.size) damaged(); return { files, commit: /^[0-9a-f]{40}$/.test(commit || '') ? commit : null };
}
const stamp = (files) => { const h = require('crypto').createHash('sha256'); for (const f of [...files.keys()].sort()) { h.update(`${f}\0${files.get(f).length}\n`); h.update(files.get(f)); } return h.digest('hex'); };

// ---- a project
const wrongFile = (f, why) => Object.assign(new Error(`${f}: ${why}`), { plain: true });
function read(file) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw wrongFile(file, e.code ? `can't be read (${e.code})` : `isn't JSON (${e.message})`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw wrongFile(file, 'has to be one object: { "uses": { ... } }');
  for (const [n, u] of Object.entries(j.uses || {})) if (!NAME.test(n) || !u || typeof u.from !== 'string') throw wrongFile(file, `"uses" has to say where "${n}" is from: { "${n}": { "from": "owner/repository" } }`);
  return j;
}
// The project that a file or folder belongs to: the nearest sprout.json, from there upwards.
function find(from) { for (let d = path.resolve(from); ; d = path.dirname(d)) { const f = path.join(d, FILE); if (fs.existsSync(f)) return { dir: d, file: f, info: read(f) }; if (path.dirname(d) === d) return null; } }
const where = (project, name, use) => (here(use.from) ? path.resolve(project.dir, use.from) : path.join(cacheDir(), 'libraries', `${name}-${String(use.sha256).slice(0, 24)}`));

// A library as it lies there: { name, dir, info, main }. Without a sprout.json, its main file is the one that's called like it, or the only one.
function look(name, dir) {
  const f = path.join(dir, FILE), info = fs.existsSync(f) ? read(f) : {}, all = fs.readdirSync(dir).filter((n) => n.endsWith('.spr'));
  const main = info.main || (all.includes(name + '.spr') ? name + '.spr' : all.length === 1 ? all[0] : null);
  if (!main || !all.includes(main)) throw wrongFile(dir, all.length ? `which file is the library? It has ${all.join(', ')}, and no ${FILE} that says "main"` : 'has no .spr file in it, so it\'s no library');
  return { name, dir, info, main, all };
}
// Everything a project uses, and what that uses: { found: Map of name -> library, missing: [{ name, use, by }] }. What the project itself says about a library goes first.
// A project that is a library itself can be imported by what lies in its folders, such as its examples.
function libraries(project) {
  const found = new Map(), missing = [], seen = new Set(), own = project.info.name; if (own && project.info.main && NAME.test(own)) { seen.add(own); found.set(own, { ...look(own, project.dir), use: { from: '.' } }); }
  const todo = Object.entries(project.info.uses || {}).map(([name, use]) => ({ name, use, by: project }));
  for (const t of todo) {      // (it grows meanwhile)
    if (seen.has(t.name)) continue; seen.add(t.name); const dir = where(t.by, t.name, t.use);
    if (!fs.existsSync(dir)) { missing.push({ ...t, dir }); continue; }
    const lib = look(t.name, dir); found.set(t.name, { ...lib, use: t.use }); for (const [name, use] of Object.entries(lib.info.uses || {})) todo.push({ name, use, by: lib });
  }
  return { found, missing };
}
// The texts of all that a file can import from libraries: { name: text }, where each lies, and which library it's from.
function modules(file) {
  const me = path.resolve(file), project = find(path.dirname(me)), texts = {}, paths = {}, from = {}; if (!project || !(project.info.uses || project.info.name)) return { texts, paths, from, project, found: new Map(), missing: [] };
  const { found, missing } = libraries(project);
  for (const lib of found.values()) for (const f of [lib.main, ...lib.all.filter((f) => f !== lib.main)]) {
    const name = f === lib.main ? lib.name : f.slice(0, -4), at = path.join(lib.dir, f); if (at === me) continue; if (from[name]) { if (f === lib.main || from[name].main !== name + '.spr') throw wrongFile(project.file, `both ${from[name].name} and ${lib.name} have a file called ${name}.spr`); continue; }
    texts[name] = fs.readFileSync(at, 'utf8'); paths[name] = at; from[name] = lib;
  }
  return { texts, paths, from, project, found, missing };
}

// ---- adding
// What somebody wrote after `sprout add`: { name?, from, ref? }. A folder is meant from where they are, and noted from where the project is (`dir`)
function meant(S, what, dir) {
  const own = known();
  if ((S.STDLIB || {})[what] !== undefined || (S.OFFICIAL || {})[what]) throw new Error(`${what} comes with Sprout: \`import ${what}\` is all it takes`);
  if (here(what)) { const d = path.resolve(what); if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error(`there's no folder ${what}`); return { from: (path.relative(dir, d) || '.').split(path.sep).join('/').replace(/^(?!\.{1,2}(?:\/|$)|\/|[a-z]:)/i, './') }; }
  if (/^https?:\/\//.test(what)) { const g = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git|\/)?$/.exec(what); return g ? { from: g[1] } : { from: what }; }
  const [, base, , ref] = /^([^@]+)(@(.+))?$/.exec(what) || [], called = (base || '').toLowerCase().replace(/\.spr$/, '');      // (React.spr is what the library's own page calls it)
  if (own[called]) return { name: called, from: own[called].from, ref }; if (base && /^[\w.-]+\/[\w.-]+$/.test(base) && !/^\.+$/.test(base.split('/')[1])) return { from: base, ref };
  throw new Error(`there's no library called ${what} on Sprout's list. On it: ${Object.keys(own).join(', ')}.\nAny other one on GitHub: sprout add owner/repository    One in a folder: sprout add ../that/folder`);
}
const address = (use, ref) => (/^https?:/.test(use.from) ? use.from : `${GITHUB}/${use.from}/tar.gz/${encodeURIComponent(ref || use.commit || 'HEAD').replace(/%2F/g, '/')}`);
async function fetched(use, ref) {
  let b; try { b = await get(address(use, ref)); } catch (e) { throw new Error(e.status === 404 ? `${use.from}${ref ? ` has no ${ref}, or it` : ''} isn't there (or it's private)` : `${use.from} can't be reached: ${e.message}`); }
  try { const { files, commit } = unpack(b); return { files, commit, sha256: stamp(files) }; } catch (e) { throw new Error(`${use.from}: ${e.message}`); }
}
function keep(dir, files) {
  if (fs.existsSync(dir)) return; const top = path.dirname(dir), wait = path.join(top, `.new-${process.pid}-${require('crypto').randomBytes(4).toString('hex')}`);
  try {
    for (const [f, bytes] of files) { const to = path.join(wait, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, bytes); }
    fs.renameSync(wait, dir);      // (all of it is there, or nothing)
  } catch (e) { fs.rmSync(wait, { recursive: true, force: true }); if (!fs.existsSync(dir)) throw e; }
}
// Gets whatever a project uses that isn't on this computer. What comes has to be what was there when it was added.
async function ready(project, say = () => {}) {
  for (let left = 100; left; left--) {
    const { missing } = libraries(project); if (!missing.length) return;
    for (const m of missing) {
      if (here(m.use.from)) throw new Error(`${m.name}: there's no folder ${m.use.from}`); if (!m.use.sha256) throw new Error(`${m.name}: ${FILE} doesn't say which one. \`sprout add ${m.name}\` gets the newest`);
      say(`getting ${m.name} (${m.use.from}, ${short(m.use)})`); const got = await fetched(m.use);
      if (got.sha256 !== m.use.sha256) throw new Error(`${m.name} isn't what it was when it was added: ${m.use.from} has something else under ${short(m.use)} now.\nIf that's meant to be, \`sprout add ${m.name}\` takes the new one.`);
      keep(m.dir, got.files);
    }
  }
}
const older = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
const save = (project) => fs.writeFileSync(project.file, JSON.stringify(project.info, null, 2) + '\n');
// Adds one library to a project (makes the project's file if there's none), or takes a newer one of it. Returns { name, use, lib, was }
async function add(S, dir, what, say = () => {}) {
  const project = find(dir) || { dir: path.resolve(dir), file: path.join(path.resolve(dir), FILE), info: {} }, uses = project.info.uses || {}, old = NAME.test(what) && uses[what];
  const m = old ? { name: what, from: old.from, ref: old.ref } : meant(S, what, project.dir), use = { from: m.from }; if (m.ref) use.ref = m.ref; let files, at;
  if (here(m.from)) at = path.resolve(project.dir, m.from); else { say(`getting ${m.from}${m.ref ? ' ' + m.ref : ''}`); const got = await fetched(use, m.ref); if (got.commit) use.commit = got.commit; use.sha256 = got.sha256; files = got.files; }
  const own = files ? (files.has(FILE) ? JSON.parse(files.get(FILE).toString('utf8')) : {}) : fs.existsSync(path.join(at, FILE)) ? read(path.join(at, FILE)) : {};
  const mains = files ? [...files.keys()].filter((f) => /^[^/]+\.spr$/.test(f)) : fs.readdirSync(at).filter((f) => f.endsWith('.spr'));
  const name = m.name || own.name || (mains.length === 1 ? mains[0].slice(0, -4) : path.basename(m.from).replace(/\.spr$/i, '').replace(/\.tar\.gz$|\.tgz$/, '').toLowerCase().replace(/\W/g, '_'));
  if (!NAME.test(name)) throw new Error(`${m.from} calls itself ${JSON.stringify(name)}, and \`import\` can't say that`); if ((S.STDLIB || {})[name] !== undefined || (S.OFFICIAL || {})[name]) throw new Error(`${m.from} is called ${name}, and there's a ${name} that comes with Sprout`);
  if (own.needs && older(S.version, own.needs)) throw new Error(`${name} needs Sprout ${own.needs}, and this is ${S.version}`);
  if (files) { at = where(project, name, use); keep(at, files); }
  const lib = look(name, at), was = uses[name], next = { ...project, info: { ...project.info, uses: Object.fromEntries(Object.entries({ ...uses, [name]: use }).sort(([a], [b]) => (a < b ? -1 : 1))) } };
  await ready(next, say); const { texts } = modulesOf(next), r = S.compile(`import ${name}\n`, { official: true, modules: texts, wasm: false, checkOnly: true });
  if (r.errors.length) throw new Error(`${name} doesn't work with Sprout ${S.version}:\n${S.report(texts[name], r.errors[0], lib.main, texts)}`);
  save(next); return { name, use, lib, was };
}
function modulesOf(project) { const { found } = libraries(project), texts = {}; for (const lib of found.values()) for (const f of [...lib.all.filter((f) => f !== lib.main), lib.main]) { const n = f === lib.main ? lib.name : f.slice(0, -4); if (f === lib.main || texts[n] === undefined) texts[n] = fs.readFileSync(path.join(lib.dir, f), 'utf8'); } return { texts }; }
function remove(dir, name) {
  const project = find(dir); if (!project || !(project.info.uses || {})[name]) throw new Error(`this project doesn't use ${name}${project && Object.keys(project.info.uses || {}).length ? `. It uses ${Object.keys(project.info.uses).join(', ')}` : ''}`);
  delete project.info.uses[name]; save(project); return project;
}
module.exports = { find, libraries, modules, add, remove, ready, save, known, look, unpack, stamp, short, FILE };
