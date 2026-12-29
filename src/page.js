// The outside half of std/checked/page.spr: what its extern functions do. Each turn of a program's loop
// describes the page as a small tree; next() changes the real page only where the two differ, so what is
// typed, chosen or focused stays. Without a page (in Node, or the playground) it prints the HTML and stops.
(function (V) {
  // This function's own text goes into the HTML files `sprout build --page` makes: it uses nothing from outside.
  function pageHost(root, out) {
    const doc = root && root.ownerDocument, win = doc && doc.defaultView;
    const node = (tag, id) => ({ tag, id, set: new Map(), kids: [], on: new Set(), draw: null, value: null });
    let tree = null, open = [], last = null, name = null, started = false, title = null, dirty = false;
    let queue = [], now = null, wake = null, moving = false, frameAt = 0;
    const cur = () => { if (!open.length) throw new Error('page.next() has to be called before the page is described'); return open[open.length - 1]; };
    const arrive = (e) => { queue.push(e); if (wake) wake(); };
    const redraw = () => { dirty = true; if (wake) wake(); };
    const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/, esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    // "javascript:" in an address, or an attribute that holds code, would run text as a program
    const unsafe = (k, v) => /^on/i.test(k) || /^srcdoc$/i.test(k) || (/^(?:href|src|action|formaction|xlink:href|data)$/i.test(k) && /^(?:javascript|vbscript|data:text\/html)/i.test(v.replace(/[\u0000-\u0020]/g, '')));

    const html = (n) => {
      if (typeof n === 'string') return esc(n);
      let a = ''; for (const [k, v] of n.set) a += v === true ? ` ${k}` : ` ${k}="${esc(v)}"`;
      if (n.value !== null && n.tag === 'input') a += typeof n.value === 'boolean' ? (n.value ? ' checked' : '') : ` value="${esc(n.value)}"`;
      if (VOID.test(n.tag)) return `<${n.tag}${a}>`;
      if (n.tag === 'style') return `<style${a}>${n.kids.join('').replace(/<\/(?=style)/gi, '<\\/')}</style>`;
      const kids = n.tag === 'textarea' ? [n.value || ''] : n.tag === 'select' ? n.kids.map((o) => (o.set && o.set.get('value') === n.value ? { ...o, set: new Map([...o.set, ['selected', true]]) } : o)) : n.kids;
      return `<${n.tag}${a}>${kids.map(html).join('')}</${n.tag}>`;
    };

    // ---- the real page ----
    const SVG = 'http://www.w3.org/2000/svg';
    const make = (n, inSvg) => {
      if (typeof n === 'string') return doc.createTextNode(n);
      const el = inSvg || n.tag === 'svg' ? doc.createElementNS(SVG, n.tag) : doc.createElement(n.tag);
      el.$page = n; el.$id = n.id; return el;
    };
    const listen = (el, kind) => {
      const has = el.$has || (el.$has = new Set()); if (has.has(kind)) return; has.add(kind);
      if (kind === 'enter') el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) arrive({ el, kind }); });
      else if (kind === 'mouse') {
        const at = (e, down) => { const r = el.getBoundingClientRect(), m = el.$mouse || (el.$mouse = [0, 0, 0]); m[0] = (e.clientX - r.left) * el.$w / (r.width || 1); m[1] = (e.clientY - r.top) * el.$h / (r.height || 1); if (down !== undefined) m[2] = down; redraw(); };
        el.addEventListener('pointerdown', (e) => { if (el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch {} at(e, 1); }); el.addEventListener('pointermove', (e) => at(e)); for (const k of ['pointerup', 'pointercancel']) el.addEventListener(k, (e) => at(e, 0));
      } else el.addEventListener(kind, (e) => { if (kind === 'submit') e.preventDefault(); if (el.$page.on.has(kind)) arrive({ el, kind }); });
    };
    const patch = (el, n) => {
      const was = el.$page; el.$page = n; el.$id = n.id;
      if (el.$fresh || was !== n) {
        if (was !== n) for (const k of was.set.keys()) if (!n.set.has(k)) el.removeAttribute(k);
        for (const [k, v] of n.set) { const s = v === true ? '' : v; if (el.getAttribute(k) !== s) el.setAttribute(k, s); }
      }
      kids(el, n.kids);
      for (const k of n.on) listen(el, k);
      if (n.value !== null && !queue.some((e) => e.el === el && (e.kind === 'input' || e.kind === 'change'))) {   // not while something newer was typed
        if (typeof n.value === 'boolean') { if (el.checked !== n.value) el.checked = n.value; } else if (el.value !== n.value) el.value = n.value;
      }
      if (n.draw) paint(el, n.draw);
    };
    const kids = (el, list) => {
      const old = new Map(); for (const c of el.childNodes) if (c.$id !== undefined) old.set(c.$id, c);
      let at = el.firstChild;
      for (const n of list) {
        let c;
        if (typeof n === 'string') { if (at && at.nodeType === 3) { if (at.data !== n) at.data = n; at = at.nextSibling; continue; } c = make(n); el.insertBefore(c, at); continue; }
        c = old.get(n.id); const fresh = !c; if (fresh) { c = make(n, el.namespaceURI === SVG && el.tagName !== 'foreignObject'); c.$fresh = true; } else old.delete(n.id);
        if (c === at) at = at.nextSibling;
        else {
          // one gone from in front of it: take that away, so that this one needn't move (moving loses the focus)
          while (at && at !== c && !(at.$id !== undefined && list.some((m) => m.id === at.$id))) { const gone = at; at = at.nextSibling; el.removeChild(gone); }
          if (c === at) at = at.nextSibling; else el.insertBefore(c, at);
        }
        patch(c, n); c.$fresh = false;
      }
      while (at) { const gone = at; at = at.nextSibling; el.removeChild(gone); }
    };
    const paint = (el, d) => {
      const r = Math.min(win.devicePixelRatio || 1, 3), w = Math.round(d.w * r), h = Math.round(d.h * r); el.$w = d.w; el.$h = d.h;
      if (el.width !== w) el.width = w; if (el.height !== h) el.height = h;
      const g = el.getContext('2d'); if (!g) return; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, d.w, d.h);
      for (const [what, color, a, s] of d.list) {
        g.fillStyle = g.strokeStyle = color; g.beginPath();
        if (what === 'rect') g.fillRect(a[0], a[1], a[2], a[3]);
        else if (what === 'circle') { g.arc(a[0], a[1], Math.max(0, a[2]), 0, 7); g.fill(); }
        else if (what === 'line') { g.lineWidth = a[4]; g.lineCap = 'round'; g.moveTo(a[0], a[1]); g.lineTo(a[2], a[3]); g.stroke(); }
        else if (what === 'shape') { for (let i = 0; i + 1 < a.length; i += 2) g.lineTo(a[i], a[i + 1]); g.closePath(); g.fill(); }
        else { g.font = `${a[2]}px system-ui, sans-serif`; g.textBaseline = 'top'; g.fillText(s, a[0], a[1]); }
      }
    };
    // typing in a field isn't pressing a key for the page
    if (doc) doc.addEventListener('keydown', (e) => { if (!e.isComposing && !(e.target && /^(?:INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.key !== 'Escape')) arrive({ el: null, kind: 'key', key: e.key }); });

    const hit = (n, kind) => { n.on.add(kind); if (!now || !now.el || now.el.$id !== n.id || now.kind !== kind) return false; dirty = true; return true; };
    const child = (tag) => { const up = cur(), of = up.names || (up.names = new Map()), k = name !== null ? `#${tag} ${name.replace(/[%/:]/g, (c) => '%' + c.charCodeAt(0))}` : tag; name = null; const i = of.get(k) || 0; of.set(k, i + 1); return `${up.id}/${k}${i ? `:${i}` : ''}`; };
    return {
      async page_next(_t) {
        if (open.length > 1) throw new Error(`page.next() was called inside <${cur().tag}>`);
        if (started) {
          tree = open.pop();
          if (!doc) { out((title === null ? '' : `<title>${esc(title)}</title>\n`) + tree.kids.map(html).join('\n')); started = false; return false; }
          if (title !== null && doc.title !== title) doc.title = title;
          kids(root, tree.kids);
          // What was just used may have changed what is above it, so show that before waiting.
          if (dirty) await Promise.resolve();
          else if (!queue.length) await new Promise((ok) => { let f = 0; wake = () => { wake = null; if (f) win.cancelAnimationFrame(f); ok(); }; if (moving) f = win.requestAnimationFrame(() => { f = 0; if (wake) wake(); }); });
          // a page that redraws without end must still let the browser work
          if (dirty && !queue.length && ++this.$again > 50) { this.$again = 0; await new Promise((ok) => win.setTimeout(ok, 0)); } else if (!dirty) this.$again = 0;
        }
        if (!moving) frameAt = 0;
        now = queue.shift() || null; while (now && now.el && !now.el.isConnected) now = queue.shift() || null;   // its element is gone
        dirty = false; moving = false; started = true; last = null; name = null; title = null;
        open = [node('', '')]; return true;
      },
      $again: 0,
      page_open(tag) { if (!/^[a-z][a-z0-9-]*$/i.test(tag) || /^(?:script|iframe|object|embed|base|meta|link)$/i.test(tag)) throw new Error(`a page can't have a <${tag}> element`); const n = node(tag, child(tag)); cur().kids.push(n); open.push(n); },
      page_close() { last = open.pop(); },
      page_name(s) { name = s; },
      page_text(s) { const k = cur().kids; if (!s) return; if (typeof k[k.length - 1] === 'string') k[k.length - 1] += s; else k.push(s); },
      page_set(k, v) { if (!/^[a-z_][\w:.-]*$/i.test(k)) throw new Error(`'${k}' can't be the name of an attribute`); if (unsafe(k, v)) throw new Error(`page.set can't put code in '${k}': use page.on and a page.link to an address`); if (open.length < 2) throw new Error('page.set belongs inside an element'); const n = cur(); n.set.set(k, n.draw && k === 'style' ? `${n.set.get(k)}; ${v}` : v); },
      page_flag(k, on) { this.page_set(k, ''); if (on) cur().set.set(k, true); else cur().set.delete(k); },
      page_title(s) { title = s; },
      page_on(kind) { if (open.length < 2) throw new Error('page.on belongs inside an element'); return hit(cur(), kind); },
      page_value(v) { const n = cur(), kind = n.tag === 'select' ? 'change' : 'input'; if (hit(n, kind)) { v = now.el.value; queue = queue.filter((e) => e.el !== now.el || e.kind !== kind); } return (n.value = v); },
      page_ticked(v) { const n = cur(); if (hit(n, 'change')) v = now.el.checked; return (n.value = v); },
      page_entered() { return !!last && hit(last, 'enter'); },
      page_pressed() { if (!now || now.kind !== 'key') return ''; dirty = true; return now.key; },
      page_frame() { const t = doc ? win.performance.now() : 0, d = frameAt ? Math.min(0.1, (t - frameAt) / 1000) : 0; frameAt = t; moving = true; return d; },
      page_redraw() { redraw(); },
      async page_fetch(_t, method, url, body) {
        const f = (win && win.fetch) || globalThis.fetch; let r;
        try { const a = await f.call(win || globalThis, url, method === 'GET' ? {} : { method, body }); r = [String(a.status), await a.text()]; } catch { r = ['0', '']; }
        setTimeout(redraw, 0);   // after the lines that use the answer
        return r;
      },
      page_canvas(w, h) { const n = cur(); n.draw = { w, h, list: [] }; n.set.set('style', `width: ${w}px; max-width: 100%`); },
      page_draw(what, color, a, s) { const c = open.slice().reverse().find((n) => n.draw); if (!c) throw new Error('drawing belongs inside page.canvas'); c.draw.list.push([what, color, a.slice(), s]); },
      page_mouse(i) { const n = cur(); if (!n.draw) throw new Error('page.mouse_x and the like belong inside page.canvas'); if (!n.on.has('mouse')) { n.on.add('mouse'); n.set.set('style', n.set.get('style') + '; touch-action: none'); } if (!doc) return 0; const find = (el) => { for (const c of el.childNodes) { if (c.$id === n.id) return c; if (c.$id !== undefined && n.id.startsWith(c.$id + '/')) { const r = find(c); if (r) return r; } } return null; }, el = find(root); return el && el.$mouse ? el.$mouse[i] : 0; },
    };
  }

  // For a page shown in a frame: tells the page around it, as { sprout: 'page', ... }, that the first turn is
  // there (ready), what is printed (out), why the program stopped (error) and which address a link asked for
  // (link), since a frame has nowhere to go. Its text goes into the page. Gives the host's $tooLong, which
  // stops a loop that keeps the browser busy for 3 seconds; WebAssembly doesn't ask, so it can't stop there.
  function previewSide(root) {
    const say = (m) => parent.postMessage({ sprout: 'page', ...m }, '*');
    console.log = (...a) => say({ out: a.join(' ') });
    addEventListener('error', (e) => say({ error: String(e.message) })); addEventListener('unhandledrejection', (e) => say({ error: String(e.reason && e.reason.message || e.reason) }));
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
      const to = a.getAttribute('href'); e.preventDefault();
      if (to[0] !== '#') say({ link: to }); else { const at = document.getElementById(to.slice(1)); if (at) at.scrollIntoView(); }
    });
    document.addEventListener('submit', (e) => e.preventDefault());
    const first = new MutationObserver(() => { first.disconnect(); say({ ready: true }); }); first.observe(root, { childList: true });
    let since = 0;
    return () => {
      const t = performance.now();
      if (!since) { since = t; setTimeout(() => { since = 0; }, 0); }   // the timer runs once the browser gets a turn
      else if (t - since > 3000) throw new Error('it was busy for 3 seconds without a pause, so the preview stopped it. Is there a loop that never ends?');
      return 0;
    };
  }

  // One HTML file with the whole program in it. title: until the program sets its own.
  // preview: { theme: 'light', 'dark' or '' for the device's own } for one that is shown in a frame.
  function pageText(js, title, preview) {
    // the opening of an HTML comment, written out whole here, would break the playground, which holds this file in a <script>
    const safe = (s) => s.replace(/<\/(?=script)/gi, '<\\/').replace(/<(?=!--)/g, '<\\');
    return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;'))}</title>
<style>
:root { color-scheme: ${preview && /^(?:light|dark)$/.test(preview.theme) ? preview.theme : 'light dark'}; font: 16px/1.5 system-ui, sans-serif }
body { margin: 0 auto; max-width: 42rem; padding: 1rem }
button, input, select, textarea { font: inherit }
#error { color: #c22; white-space: pre-wrap }
</style>
<div id="page"></div>
<script>
// Made by sprout ${V.version}. Don't edit: change the .spr file and build again.
(async () => {
  const root = document.getElementById('page'), host = Object.create(null);
  for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === 'function') host[k] = Math[k];
  Object.assign(host, (${safe(String(pageHost))})(root, console.log));
${preview ? `  host.$tooLong = (${safe(String(previewSide))})(root);\n` : ''}  const files = { read: () => null, write() { throw new Error('a page can\\'t write files'); }, exists: () => false, open: () => null };
  try { await (function ($out, $host, $fs) {
${safe(js)}
})((s) => console.log(s), host, files); }
  catch (e) { const p = document.createElement('pre'); p.id = 'error'; p.textContent = 'The program stopped: ' + (e && e.message || e); document.body.append(p); throw e; }
})();
</script>
</html>
`;
  }

  V.pageHost = pageHost; V.pageText = pageText;
})(globalThis.Sprout = globalThis.Sprout || {});
