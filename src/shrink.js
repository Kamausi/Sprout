// Smaller files for the web: a built page or module gets only the part of the runtime it uses, without
// comments and spare spaces. It reads JavaScript the compiler wrote, not any JavaScript: every top-level
// `const` or `let` there can go when nothing kept mentions it, and so can the members of the objects
// in OBJECTS, which are only ever reached as `$b.name` (or `this.name` within the object itself).
(function (V) {
  const OBJECTS = new Set(['$b', '$wa', '$imp']);
  const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'await', 'yield']);
  const word = /[A-Za-z0-9_$\u0080-\uffff]/;

  // { k: 'id' | 'num' | 'str' | 'tpl' | 're' | 'op', s, nl: a line ended before it, gap: something lay before it, sub: the tokens inside a template }
  function tokens(js, from = 0, inside = false) {
    const out = []; let i = from, nl = false, depth = 0, last = from;
    const add = (k, end, sub) => { out.push({ k, s: js.slice(i, end), nl, gap: i > last, sub }); i = last = end; nl = false; };
    while (i < js.length) {
      const c = js[i], d = js[i + 1];
      if (c === '\n') { nl = true; i++; continue; }
      if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
      if (c === '/' && d === '/') { while (i < js.length && js[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { const e = js.indexOf('*/', i + 2) + 2; if (js.slice(i, e).includes('\n')) nl = true; i = e; continue; }
      if (c === '"' || c === "'") { let e = i + 1; while (js[e] !== c) e += js[e] === '\\' ? 2 : 1; add('str', e + 1); continue; }
      if (c === '`') {
        let e = i + 1; const sub = [];
        while (js[e] !== '`') {
          if (js[e] === '\\') e += 2;
          else if (js[e] === '$' && js[e + 1] === '{') { const r = tokens(js, e + 2, true); sub.push(...r.out, { k: 'op', s: ';' }); e = r.end; }
          else e++;
        }
        add('tpl', e + 1, sub); continue;
      }
      if (c >= '0' && c <= '9' || (c === '.' && d >= '0' && d <= '9')) { const m = /^(0[xob][\da-f_]+n?|(\d[\d_]*)?(\.\d*)?(e[-+]?\d+)?n?)/i.exec(js.slice(i, i + 400)); add('num', i + m[0].length); continue; }
      if (word.test(c)) { let e = i + 1; while (e < js.length && word.test(js[e])) e++; add('id', e); continue; }
      const p = out[out.length - 1];
      if (c === '/' && (!p || (p.k === 'op' && p.s !== ')' && p.s !== ']' && p.s !== '}') || (p.k === 'id' && REGEX_AFTER.has(p.s)))) {
        let e = i + 1, set = false;
        while (set || js[e] !== '/') { if (js[e] === '\\') e++; else if (js[e] === '[') set = true; else if (js[e] === ']') set = false; e++; }
        e++; while (word.test(js[e] || ' ')) e++;
        add('re', e); continue;
      }
      if (inside) { if (c === '{') depth++; else if (c === '}' && --depth < 0) return { out, end: i + 1 }; }
      add('op', i + (js.startsWith('...', i) ? 3 : 1));
    }
    return out;
  }

  // Back to text. Operators were read one character at a time, so two that touched must still touch
  // and two that didn't must not (`a + +b`): `gap` says which.
  function text(ts) {
    let s = '', p = null, last = '';   // the last letter so far (asking `s` for it would copy the whole text every time)
    for (const t of ts) {
      if (p) {
        const join = p.k === 'op' && (p.s === ';' || p.s === ',' || p.s === '{' || p.s === '(' || p.s === '[');
        if (t.nl && !join && !(t.k === 'op' && /^[;,)\]}.:?]$/.test(t.s))) { s += '\n'; last = '\n'; }
        else if (word.test(last) && word.test(t.s[0])) s += ' ';
        else if (t.gap && t.k !== 'str' && t.k !== 'tpl' && /[-+*/<>=!&|?.]/.test(last) && /[-+*/<>=!&|?.]/.test(t.s[0])) s += ' ';
        else if (p.k === 'num' && t.s[0] === '.') s += ' ';
      }
      s += t.s; p = t; last = t.s[t.s.length - 1];
    }
    return s;
  }

  const OPEN = { '(': 1, '[': 1, '{': 1, ')': -1, ']': -1, '}': -1 };
  // Cuts at `at` wherever it isn't inside brackets.
  function split(ts, at) {
    const parts = [[]]; let depth = 0;
    for (const t of ts) {
      if (t.k === 'op') { depth += OPEN[t.s] || 0; if (depth === 0 && t.s === at) { parts.push([]); continue; } }
      parts[parts.length - 1].push(t);
    }
    if (!parts[parts.length - 1].length) parts.pop();
    return parts;
  }

  // imports: the names the program's WebAssembly module imports from $imp.
  function shrink(js, imports = []) {
    const all = tokens(js);
    const kept = [], decls = new Map();
    for (const st of split(all, ';')) {
      const kw = st[0].s, isDecl = kw === 'const' || kw === 'let';
      if (isDecl && st[0].k === 'id') { let d = 0; for (const t of st.slice(1)) { if (t.k === 'op') d += OPEN[t.s] || 0; else if (d === 0 && /^(const|let|function|return)$/.test(t.s)) throw new Error('internal: a semicolon is missing before: ' + text(st.slice(0, 12))); } }
      if (!isDecl) { kept.push({ ts: st }); continue; }
      for (const ts of split(st.slice(1), ',')) {
        const d = { kw, name: ts[0].s, ts, used: false };
        if (OBJECTS.has(d.name) && ts[1].s === '=' && ts[2].s === '{') {
          d.members = new Map();
          for (const m of split(ts.slice(3, -1), ',')) d.members.set(m[0].s === 'async' && m[1].s !== ':' ? m[1].s : m[0].s, { ts: m, used: false });
        }
        decls.set(d.name, d); kept.push(d);
      }
    }
    // Everything reached from the statements that aren't declarations.
    const todo = kept.filter((d) => !d.name).map((d) => [d.ts, null]);
    const member = (d, name) => { const m = d.members.get(name); if (m && !m.used) { m.used = true; todo.push([m.ts, d]); } };
    const mark = (d) => { if (!d.used) { d.used = true; if (!d.members) todo.push([d.ts, null]); } };
    if (decls.has('$imp')) for (const n of imports) member(decls.get('$imp'), n);
    while (todo.length) {
      const [ts, own] = todo.pop();
      ts.forEach((t, i) => {
        if (t.sub) todo.push([t.sub, own]);
        if (t.k !== 'id' || (i > 0 && ts[i - 1].s === '.')) return;
        const dot = ts[i + 1] && ts[i + 1].s === '.' && ts[i + 2].s;
        if (t.s === 'this' && own && dot) { member(own, dot); return; }
        const d = decls.get(t.s); if (!d) return;
        mark(d);
        if (!d.members || t.s === '$imp') return;
        if (dot) member(d, dot); else for (const n of d.members.keys()) member(d, n);   // used as a whole: keep all of it
      });
    }
    return kept.filter((d) => !d.name || d.used).map((d) => {
      if (!d.name) return text(d.ts);
      if (d.members) return `${d.kw} ${d.name}={${[...d.members.values()].filter((m) => m.used).map((m) => text(m.ts)).join(',')}}`;
      return `${d.kw} ${text(d.ts)}`;
    }).join(';\n') + '\n';
  }
  V.shrink = shrink;
})(globalThis.Sprout = globalThis.Sprout || {});
