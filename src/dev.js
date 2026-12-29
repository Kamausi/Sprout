// `sprout dev`: shows a page while somebody writes it. A small web server on this computer builds the page, looks whether a file of the project has changed,
// builds it anew, and tells the browser, which shows it again where it was. If something's wrong, the last good page stays, and says what. Node only.
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), cp = require('child_process'), crypto = require('crypto');
const { make } = require('./make.js'), packages = require('./packages.js');
const TALK = '/~sprout';      // where the page listens
const text = (t) => `text/${t}; charset=utf-8`, TYPES = { html: text('html'), htm: text('html'), css: text('css'), js: text('javascript'), mjs: text('javascript'), txt: text('plain'), md: text('plain'), csv: text('csv'), xml: text('xml'), json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', pdf: 'application/pdf', glb: 'model/gltf-binary', gltf: 'model/gltf+json', hdr: 'image/vnd.radiance' };

// Copied as text into every page that's shown, so it can use nothing from outside itself. version: what the page is made of; talk: where to listen
function inPage(version, talk) {
  const root = document.documentElement, KEY = '~sprout ' + location.pathname; let box = null, ear = null, leaving = false;
  const tell = (what) => {
    if (!what) { if (box) box.remove(); box = null; return; }
    if (!box) { box = document.createElement('div'); box.setAttribute('role', 'alert'); box.style.cssText = 'all:initial;position:fixed;left:0;right:0;bottom:0;z-index:2147483647'; box.attachShadow({ mode: 'open' }); root.append(box); }
    const p = document.createElement('pre'); p.textContent = what; p.style.cssText = 'margin:0;padding:16px 20px;max-height:60vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#1d1f24;color:#f4f1ea;border-top:4px solid #e2553d'; box.shadowRoot.replaceChildren(p);
  };
  // back to where the page was. (It may be a moment until everything's there again, and the page is long enough)
  try { const y = +sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); let left = 60; if (y) { const back = () => { scrollTo(0, y); if (Math.abs(scrollY - y) > 2 && left--) requestAnimationFrame(back); }; back(); } } catch { /* no memory */ }
  const listen = () => {
    if (ear || document.hidden) return;      // (a browser keeps no more than six lines open to one place, so pages that nobody looks at don't listen)
    ear = new EventSource(`${talk}?page=${encodeURIComponent(location.pathname)}`);
    ear.onmessage = (e) => {
      const m = JSON.parse(e.data); if (leaving) return; if (m.wrong) { tell(m.wrong); return; } tell(null);
      if (m.version !== version) { leaving = true; try { sessionStorage.setItem(KEY, String(scrollY)); } catch { /* no memory */ } location.reload(); }
    };
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (ear) ear.close(); ear = null; } else listen(); }); listen();
}
const client = (version) => `<script>(${inPage})(${JSON.stringify(version)}, ${JSON.stringify(TALK)})</script>`;
// ... in front of everything else, so that it's there even if the page's own script never ends
const withClient = (html, version) => { const at = /<head\b[^>]*>/i.exec(html) || /<html\b[^>]*>/i.exec(html) || /<!doctype[^>]*>/i.exec(html), k = at ? at.index + at[0].length : 0; return html.slice(0, k) + client(version) + html.slice(k); };
const empty = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not yet</title></head><body></body></html>';

// Calls `changed` when a file in one of these folders is another than before, new or gone. The system says when something happens in a folder, but not on
// every disk, so there's also a look once a second.
function watch(dirs, changed) {
  const eyes = new Map(); let was = null, soon = null;
  const look = () => {
    const now = new Map(), seen = new Set();
    const walk = (d, deep) => {
      let all; try { all = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } seen.add(d);
      for (const e of all) { if (e.name.startsWith('.') || e.name === 'node_modules') continue; const p = path.join(d, e.name); if (e.isDirectory()) { if (deep < 12) walk(p, deep + 1); } else try { const s = fs.statSync(p); now.set(p, `${s.mtimeMs} ${s.size}`); } catch { /* just gone */ } }
    };
    for (const d of dirs) walk(d, 0);
    for (const [d, w] of eyes) if (!seen.has(d)) { w.close(); eyes.delete(d); }
    for (const d of seen) if (!eyes.has(d)) try { const w = fs.watch(d, () => { clearTimeout(soon); soon = setTimeout(check, 15); }); w.on('error', () => {}); eyes.set(d, w); } catch { /* the look once a second is enough */ }
    return now;
  };
  const check = () => { const now = look(), old = was; was = now; if (old && (old.size !== now.size || [...now].some(([p, s]) => old.get(p) !== s))) changed(); };
  was = look(); const slow = setInterval(check, 1000);
  return { close() { clearInterval(slow); clearTimeout(soon); for (const w of eyes.values()) w.close(); eyes.clear(); }, more(all) { for (const d of all) if (!dirs.includes(d)) { dirs = [...dirs, d]; was = look(); } } };
}

// Serves `file` (a program with a page, or an HTML file) and whatever lies around it. say(text): what the person at the keyboard should know.
// Gives back { url, close() } once it's there
async function dev(S, file, { port = 7700, network = false, say = () => {} } = {}) {
  const main = path.resolve(file), project = packages.find(path.dirname(main)), dir = project ? project.dir : path.dirname(main), real = fs.realpathSync(dir), pages = new Map(), short = (f) => path.relative(dir, f) || path.basename(f);
  // A page is built when somebody asks for it, and anew after a change if somebody's looking at it
  const page = (f) => { if (!pages.has(f)) pages.set(f, { file: f, html: null, version: null, wrong: null, stale: true, job: null, ears: new Set() }); return pages.get(f); };
  const built = (p) => (p.job ||= (async () => {
    let check = null;
    while (p.stale) {
      p.stale = false; check = null; const t = performance.now(); let made; try { made = await make(S, p.file, { dev: true, say }); } catch (e) { p.wrong = (e.plain && e.message) || e.message || String(e); say(`${short(p.file)}: ${p.wrong}`); }
      if (made) { const v = crypto.createHash('sha256').update(made.text).digest('hex').slice(0, 16), same = v === p.version && !p.wrong; p.html = made.text; p.version = v; p.wrong = null; check = made.check; eye.more(made.dirs); if (!same) say(`${short(p.file)} built in ${((performance.now() - t) / 1000).toFixed(2)} s`); }
    }
    for (const r of p.ears) tell(p, r);
    // (what only shows while it runs is looked for when the page is on its way already)
    if (check) { const v = p.version; setTimeout(() => check().catch((e) => { if (p.version !== v || p.stale || p.wrong) return; p.wrong = e.message; say(`${short(p.file)}: ${p.wrong}`); for (const r of p.ears) tell(p, r); }), 50); }
  })().finally(() => { p.job = null; }));
  const tell = (p, r) => r.write(`data: ${JSON.stringify(p.wrong ? { wrong: p.wrong } : { version: p.version })}\n\n`);
  const eye = watch([dir], () => { for (const p of pages.values()) { p.stale = true; if (p.ears.size || p.file === main) built(p); } });

  // Which file an address means: { page } or { file }. Only what lies in the project, and nothing hidden
  const meant = (where) => {
    const parts = where.split('/').filter(Boolean); if (parts.some((s) => s.startsWith('.') || /[\\\0:]/.test(s))) return null; if (!parts.length) return { page: main };
    const f = path.join(dir, ...parts), is = (g) => { try { const r = fs.realpathSync(g); return (r === real || r.startsWith(real + path.sep)) && fs.statSync(r).isFile(); } catch { return false; } };
    if (is(f)) return /\.(?:html?|spr)$/i.test(f) ? { page: f } : { file: f }; if (is(path.join(f, 'index.html'))) return { page: path.join(f, 'index.html') };
    const program = f.replace(/\.html$/i, '') + '.spr'; if (is(program)) return { page: program };
    return /\.\w+$/.test(parts[parts.length - 1]) ? null : { page: main };      // (an address that the program itself makes something of)
  };
  // Another website mustn't get at this one by giving a name of its own to this computer's address
  const near = (host = '') => { const h = host.replace(/:\d+$/, '').toLowerCase(); return h === 'localhost' || h.endsWith('.localhost') || h.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(h); };
  const server = http.createServer(async (q, r) => {
    const send = (code, type, body, more = {}) => { r.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...more }); r.end(q.method === 'HEAD' ? undefined : body); }, no = (code, why) => send(code, text('plain'), why);
    try {
      if (!network && !near(q.headers.host)) return no(403, 'sprout dev only answers to this computer\'s own names. With --network it answers to any.');
      if (q.method !== 'GET' && q.method !== 'HEAD') return no(405, 'sprout dev only shows things');
      const u = new URL(q.url, 'http://localhost'); let where; try { where = decodeURIComponent(u.pathname); } catch { return no(400, 'what an address'); }
      if (where === TALK) {
        const m = meant(u.searchParams.get('page') || '/'); if (!m || !m.page) return no(404, 'no such page'); const p = page(m.page);
        r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); r.write('retry: 500\n\n'); p.ears.add(r); r.on('close', () => p.ears.delete(r)); if (p.stale || p.job) await built(p); else tell(p, r); return;
      }
      const m = meant(where); if (!m) return no(404, `there's no ${where} in ${path.basename(dir)}`);
      if (m.page) { const p = page(m.page); if (p.stale || p.job) await built(p); return send(200, TYPES.html, withClient(p.html ?? empty, p.version)); }
      const size = fs.statSync(m.file).size, type = TYPES[path.extname(m.file).slice(1).toLowerCase()] || 'application/octet-stream', part = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range || '');      // (some browsers ask for films in pieces)
      if (part && (part[1] || part[2]) && size) { const from = part[1] ? +part[1] : Math.max(0, size - part[2]), to = part[1] && part[2] ? Math.min(+part[2], size - 1) : size - 1; if (from > to) return send(416, text('plain'), '', { 'content-range': `bytes */${size}` }); r.writeHead(206, { 'content-type': type, 'cache-control': 'no-store', 'content-range': `bytes ${from}-${to}/${size}`, 'content-length': to - from + 1 }); if (q.method === 'HEAD') return r.end(); return fs.createReadStream(m.file, { start: from, end: to }).on('error', () => r.destroy()).pipe(r); }
      r.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-length': size, 'accept-ranges': 'bytes' }); if (q.method === 'HEAD') return r.end(); fs.createReadStream(m.file).on('error', () => r.destroy()).pipe(r);
    } catch (e) { if (r.headersSent) r.destroy(); else no(500, String((e && e.message) || e)); }
  });
  const listen = (n) => new Promise((done, fail) => { server.once('error', fail); server.listen(n, network ? undefined : '127.0.0.1', () => { server.removeListener('error', fail); done(); }); });
  for (let n = port; ; n++) { try { await listen(n); break; } catch (e) { if (e.code !== 'EADDRINUSE' || n >= port + 20) { eye.close(); throw e; } } }
  const on = server.address().port, url = `http://localhost:${on}`, others = network ? Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => `http://${a.address}:${on}`) : [];
  const first = page(main); return { url, others, first: built(first), close() { eye.close(); for (const p of pages.values()) for (const r of p.ears) r.end(); server.closeAllConnections?.(); return new Promise((done) => server.close(done)); } };
}
// The same for a program without a page: it runs anew whenever something's saved
function rerun(file, sprout, { say = () => {} } = {}) {
  const at = path.resolve(file), project = packages.find(path.dirname(at)); let child = null;
  const go = () => { if (child) child.kill(); const c = child = cp.spawn(process.execPath, [sprout, 'run', at], { stdio: 'inherit' }); c.on('exit', (code, sign) => { if (c === child) { child = null; if (!sign) say(`${path.basename(at)} is done${code ? ` (${code})` : ''}. It runs again when you save`); } }); };
  const eye = watch([project ? project.dir : path.dirname(at)], go); go(); return { close() { eye.close(); if (child) child.kill(); } };
}
module.exports = { dev, rerun, watch };
