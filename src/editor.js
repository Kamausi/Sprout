// What an editor asks about a Sprout file: mistakes, what a name means, what could come next.
// src/lsp.js speaks the protocol; this file knows the answers. Node only, like native.js.
//
// Names are looked up in the plain parse, so they work in code with mistakes in it and in functions
// with type parameters (which the checker only sees as copies). Types come from the checker.
// Code that doesn't parse is repaired first (`repair`), always without moving anything that's kept.
'use strict';

const TYPES = ['int', 'float', 'bool', 'str', 'bytes', 'any', 'map', 'void', 'file', 'ptr'];
const WORDS = ['fn', 'let', 'var', 'if', 'else', 'while', 'for', 'in', 'return', 'break', 'continue', 'struct', 'enum', 'match', 'import', 'extern', 'true', 'false', 'null', 'fail', 'try', 'or',
  'spawn', 'sync', 'race', 'unsafe', 'comptime', 'arena', 'assert', 'requires', 'ensures', 'invariant', 'decreases', 'forall', 'exists', 'inout'];
const BUILTIN_DOCS = {
  print: ['print(values...)', 'Print the values on one line, with spaces between them.'],
  len: ['len(x) -> int', 'How many elements a list or map has, or how many characters or bytes.'],
  str: ['str(x) -> str', 'Any value as text.'], int: ['int(x) -> int', 'Turn a float (cut towards zero) or the number a text begins with (0 if there is none) into an int.'], float: ['float(x) -> float', 'Turn an int or text into a float.'],
  push: ['push(list, value)', 'Add a value to the end of a list.'], pop: ['pop(list) -> T <fails>', 'Take the last value off a list. Fails when the list is empty.'],
  sort: ['sort(list)', 'Sort a list in place, smallest first. Equal values keep their order.'],
  sleep: ['sleep(seconds: float) <suspends>', 'Wait without blocking other tasks.'], now: ['now() -> float', 'A clock in seconds, for measuring how long something takes.'], random: ['random() -> float', 'A random number from 0 up to, but not including, 1.'],
  wrap_add: ['wrap_add(a: int, b: int) -> int', 'Add, wrapping around at 64 bits instead of stopping.'], wrap_sub: ['wrap_sub(a: int, b: int) -> int', 'Subtract, wrapping around at 64 bits instead of stopping.'], wrap_mul: ['wrap_mul(a: int, b: int) -> int', 'Multiply, wrapping around at 64 bits instead of stopping.'],
  sqrt: ['sqrt(x: float) -> float', 'The square root.'], abs: ['abs(x) -> float', 'The size of a number, without its sign.'], floor: ['floor(x: float) -> int', 'Round down.'], round: ['round(x: float) -> int', 'Round to the nearest int.'],
  sin: ['sin(x: float) -> float', 'Sine, in radians.'], cos: ['cos(x: float) -> float', 'Cosine, in radians.'], tan: ['tan(x: float) -> float', 'Tangent, in radians.'], atan2: ['atan2(y: float, x: float) -> float', 'The angle of the point (x, y), in radians.'],
  pow: ['pow(x: float, y: float) -> float', 'x to the power y.'], exp: ['exp(x: float) -> float', 'e to the power x.'], log: ['log(x: float) -> float', 'The natural logarithm.'],
  min: ['min(a, b)', 'The smaller of two numbers.'], max: ['max(a, b)', 'The larger of two numbers.'],
  bytes_of: ['bytes_of(s: str) -> bytes', 'Text as UTF-8 bytes.'], text: ['text(b: bytes) -> str', 'UTF-8 bytes as text.'], slice: ['slice(x, from: int, to: int) <fails>', 'The part from `from` up to, but not including, `to`. Fails when it is out of range.'],
  read_file: ['read_file(path: str) -> bytes <fails>', 'Read a whole file.'], map_file: ['map_file(path: str) -> bytes <fails>', 'Open a file as memory, without copying it.'], write_file: ['write_file(path: str, data)', 'Write text or bytes to a file.'], exists: ['exists(path: str) -> bool', 'Whether a file exists.'],
  open: ['open(path: str) -> file <fails>', 'Open a file to read in parts.'], read_chunk: ['read_chunk(f: file, size: int) -> bytes <suspends>', 'Read the next part of a file.'], close: ['close(f: file)', 'Close a file.'],
  embed: ['embed(path: str) -> str', 'A file\'s text, put into the program while compiling.'], embed_bytes: ['embed_bytes(path: str) -> bytes', 'A file\'s bytes, put into the program while compiling.'],
  dict: ['dict() -> map', 'A new, empty map.'], keys: ['keys(m: map) -> [str]', 'A map\'s keys.'], values: ['values(m: map) -> [any]', 'A map\'s values.'], has: ['has(m: map, key: str) -> bool', 'Whether a map has a key.'], remove: ['remove(m: map, key: str)', 'Take a key out of a map.'],
  kind: ['kind(x) -> str', 'The name of a value\'s type.'], split: ['split(s: str, by: str) -> [str]', 'Cut text into pieces.'], join: ['join(list, between: str) -> str', 'Put a list together as text.'], trim: ['trim(s: str) -> str', 'Without spaces at either end.'],
  lower: ['lower(s: str) -> str', 'In small letters.'], upper: ['upper(s: str) -> str', 'In capitals.'], find: ['find(s: str, part: str) -> int <fails>', 'Where `part` first appears. Fails when it doesn\'t.'], replace: ['replace(s: str, old: str, new: str) -> str', 'Replace every `old` with `new`.'],
  starts_with: ['starts_with(s: str, part: str) -> bool', 'Whether text starts with `part`.'], ends_with: ['ends_with(s: str, part: str) -> bool', 'Whether text ends with `part`.'], char: ['char(code: int) -> str', 'The character with this code.'], code: ['code(s: str) -> int <fails>', 'The code of the first character.'],
  repeat: ['repeat(s: str, times: int) -> str', 'Text repeated.'], to_int: ['to_int(s: str) -> int <fails>', 'Read an int from text. Fails if it isn\'t one, or doesn\'t fit in 64 bits.'], to_float: ['to_float(s: str) -> float <fails>', 'Read a float from text.'],
  new_bytes: ['new_bytes(size: int) -> bytes', 'Bytes that are all 0.'], bytes_from: ['bytes_from(list: [int]) -> bytes', 'Bytes from a list of numbers.'], concat: ['concat(a, b)', 'Two lists, bytes or texts as one new one.'], array: ['array(size: int, value: T) -> [T]', 'A list with the same value `size` times.'],
  PI: ['PI: float', '3.14159...'], INT_MIN: ['INT_MIN: int', 'The smallest int.'], INT_MAX: ['INT_MAX: int', 'The largest int.'], old: ['old(x)', 'In `ensures`: x as it was when the function started.'],
  type_name: ['type_name(T) -> str', 'A type\'s name, while compiling.'], fields: ['fields(T) -> [str]', 'The names of a struct\'s fields, while compiling.'], field: ['field(value, name)', 'The field whose name is only known while compiling.'],
  field_type: ['field_type(T, name) -> type', 'The type of a field.'], is_struct: ['is_struct(T) -> bool', 'Whether a type is a struct.'], is_array: ['is_array(T) -> bool', 'Whether a type is a list.'], elem: ['elem(T) -> type', 'The type of a list\'s elements.'],
};
const LANGUAGE = new Set(Object.keys(BUILTIN_DOCS));   // built-ins, and names the compiler knows without a table
const err = (m) => { const e = new Error(m); e.plain = true; return e; };   // an answer for the person, not a crash

module.exports = function editor(S, host) {
  // host: { files(path) -> Map(module name -> { path, text, lib }), the .spr files beside it, and those of libraries (lib: they aren't anybody's to change);
  // library(name, text) -> where to open one that comes with Sprout, or null; readFile(path) }
  const plain = S.plainName;
  const showT = (t) => !t ? '?' : t.k === 'arr' ? `[${showT(t.of)}]` : t.k === 'struct' || t.k === 'enum' ? (t.mod ? t.mod + '.' : '') + S.fullName(t.name)
    : t.k === 'map' && t.of && t.of.k !== 'any' ? `map[${showT(t.of)}]` : t.k === 'fn' ? `fn(${t.params.map(showT).join(', ')}) -> ${showT(t.ret)}` : t.c || t.k;

  // ---- text that doesn't parse ----
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const STARTS = /^(?:fn|struct|enum|let|var|import|extern)\b/;
  // The pieces that start at the left edge: a mistake in one shouldn't hide the others.
  function pieces(text) {
    const out = []; let at = 0, cur = null;
    for (const line of text.split('\n')) {
      if (STARTS.test(line) || !cur) { cur = { from: at, to: at }; out.push(cur); }
      at += line.length + 1; cur.to = at - 1;
    }
    return out;
  }
  // Text that parses, the same length up to each piece's end, and the mistakes found on the way.
  function repair(text) {
    const errors = [];
    const tryParse = (t) => { try { return { ast: S.parse(t) }; } catch (e) { if (!(e instanceof S.SproutError)) throw e; return { e }; } };
    let r = tryParse(text); if (r.ast) return { text, ast: r.ast, errors, gone: [] };
    // each piece on its own, so that one with a brace missing doesn't swallow the next
    const first = r.e, gone = []; let out = '';
    const parts = pieces(text);
    for (const { from, to } of parts) {
      let src = text.slice(from, to);
      const lineOf = text.slice(0, from).split('\n').length - 1, p = tryParse(src);
      if (!p.ast) {
        let toks = null; try { toks = S.lex(src); } catch (e) { /* a string that never ends */ }
        const open = []; for (const t of toks || []) if ('{(['.includes(t.type)) open.push(t); else if ('})]'.includes(t.type)) open.pop();
        const closed = open.length ? src + open.reverse().map((t) => ({ '{': '}', '(': ')', '[': ']' })[t.type]).join('') : null;
        const outer = open[open.length - 1], atEnd = /'?eof'?|null/.test(p.e.message);
        errors.push(atEnd && outer ? Object.assign(new S.SproutError(`this '${outer.type}' is never closed`, outer.line + lineOf, outer.col), {}) : new S.SproutError(p.e.message, p.e.line + lineOf, p.e.col, p.e.hint));
        if (closed && !src.includes('#', src.lastIndexOf('\n') + 1) && tryParse(closed).ast) src = closed; else { src = blank(src); gone.push([from, to]); }
      }
      out += src + (to < text.length ? '\n' : '');
    }
    if (!errors.length) errors.push(first);
    r = tryParse(out); if (!r.ast) { out = blank(text); r = tryParse(out); gone.push([0, text.length]); }
    return { text: out, ast: r.ast, errors, gone };
  }

  // ---- what every name means ----
  // A declaration: { kind, name, path, text, line, col (0-based), pos, node, of (the struct or enum it's in) }
  function index(path, text, mods, module) {
    const fixed = repair(text), src = fixed.text, toks = S.lex(src);
    toks[toks.length - 1].pos = toks[toks.length - 1].end = src.length;
    if (src.length !== text.length) {       // brackets were added at the ends of lines: places are still those of the real text
      const starts = [0]; for (let k = 0; k < text.length; k++) if (text[k] === '\n') starts.push(k + 1);
      for (const t of toks) { const n = t.end - t.pos; t.pos = (starts[t.line - 1] ?? text.length) + t.col - 1; t.end = t.pos + n; }
    }
    const ix = { path, text, src, toks, errors: fixed.errors, gone: fixed.gone, ast: fixed.ast, module, refs: new Map(), late: [], fields: new Map(), typeAt: new Map(), scopes: [], types: new Map(), exports: new Map(), imports: new Map(), decls: [] };
    const byPos = new Map(toks.map((t, i) => [t.line + ':' + t.col, i])), tk = (n) => byPos.get(n.line + ':' + n.col);
    const next = (i, name) => { for (let k = i; k < i + 5 && k < toks.length; k++) if (toks[k].type === 'ident' && toks[k].value === name) return k; return null; };
    const close = (i) => { let d = 0; for (let k = i; k < toks.length; k++) { const t = toks[k].type; if (t === '{' || t === '(' || t === '[') d++; else if (t === '}' || t === ')' || t === ']') { if (--d === 0) return k; } } return toks.length - 1; };
    ix.close = close; ix.at = byPos;
    const decl = (kind, name, i, node, extra) => {
      const t = toks[i] || toks[0], d = { kind, name, path, text: src, line: t.line - 1, col: t.col - 1, pos: t.pos, node, i, module, ...extra };
      ix.decls.push(d); if (i != null) ix.refs.set(i, d); return d;
    };
    const scope = (up, from, to) => { const s = { up, vars: new Map(), from, to }; ix.scopes.push(s); return s; };
    const get = (s, name) => { for (; s; s = s.up) if (s.vars.has(name)) return s.vars.get(name); return null; };
    const use = (i, d) => { if (d && i != null) ix.refs.set(i, d); };
    const typeNamed = (name) => {
      if (ix.types.has(name)) return ix.types.get(name);
      for (const m of ix.imports.values()) if (m && m.types.has(name)) return m.types.get(name);
      return null;
    };
    ix.typeNamed = typeNamed;
    const type = (t, s) => {
      if (!t) return;
      if (t.k === 'arr' || t.k === 'map') type(t.of, s);
      else if (t.k === 'fn') { t.params.forEach((p) => type(p, s)); type(t.ret, s); }
      else if (t.k === 'struct') {
        const i = tk(t); if (i == null) return;
        if (t.mod) { use(i, get(s, t.mod)); const m = ix.imports.get(t.mod); ix.typeAt.set(i + 2, { module: t.mod }); if (m) use(i + 2, m.types.get(t.name)); }
        else { ix.typeAt.set(i, {}); const v = get(s, t.name); use(i, v && v.kind === 'type' ? v : typeNamed(t.name)); }
      }
    };
    const signature = (n, up, i) => {      // parameters, contracts and body
      const body = tk(n.body), s = scope(up, toks[i].end, toks[close(body)].end);
      for (const p of n.params) { type(p.type, s); const k = p.type && p.type.k === 'type' ? 'type' : 'param'; s.vars.set(p.name, decl(k, p.name, tk(p), p, { fn: n })); }
      type(n.ret, s); go(n.requires, s); go(n.decreases, s);
      if ((n.ensures || []).length) { const r = scope(s, toks[i].end, toks[body].pos); r.vars.set('result', decl('result', 'result', null, n, { pos: toks[i].pos })); go(n.ensures, r); }
      go(n.body, s);
    };
    const list = (stmts, s) => {
      for (const n of stmts) if (['Fn', 'Extern', 'Import'].includes(n.kind)) {
        const i = next(tk(n), n.name), d = decl(n.kind === 'Import' ? 'module' : 'fn', n.name, i, n, { pos: s.from });
        s.vars.set(n.name, d);
      }
      for (const n of stmts) go(n, s);
    };
    function go(n, s) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) go(x, s); return; }
      switch (n.kind) {
        case 'Fn': case 'Extern': case 'Lambda': {
          const i = tk(n);
          if (n.kind === 'Extern') { const e = scope(s, toks[i].end, toks[i].end); for (const p of n.params) { type(p.type, e); decl('param', p.name, tk(p), p, { fn: n }); } type(n.ret, e); return; }
          signature(n, s, i); return;
        }
        case 'Struct': case 'Enum': case 'Import': return;      // done before everything else
        case 'Let': type(n.type, s); go(n.value, s); { const i = next(tk(n), n.name); s.vars.set(n.name, decl(n.mut ? 'var' : 'let', n.name, i, n)); } return;
        case 'For': { go(n.iter, s); const b = tk(n.body), x = scope(s, toks[tk(n)].end, toks[close(b)].end); x.vars.set(n.name, decl('for', n.name, next(tk(n), n.name), n)); go(n.invariants, x); go(n.body, x); return; }
        case 'If':
          go(n.cond, s);
          if (n.bind) { const b = tk(n.then), x = scope(s, toks[b].pos, toks[close(b)].end); x.vars.set(n.bind, decl('let', n.bind, next(tk(n), n.bind), n)); go(n.then, x); } else go(n.then, s);
          go(n.else, s); return;
        case 'Quant': { go(n.lo, s); go(n.hi, s); const x = scope(s, toks[tk(n)].pos, toks[tk(n)].pos); x.vars.set(n.name, decl('for', n.name, tk(n) + 1, n)); go(n.body, x); return; }
        case 'Block': { const i = tk(n), brace = toks[i] && toks[i].type === '{'; const x = brace ? scope(s, toks[i].end, toks[close(i)].pos) : s; list(n.stmts, x); return; }
        case 'Match': {
          go(n.subj, s);
          for (const a of n.arms) {
            const x = scope(s, 0, 0); let i = tk(a.pat);
            if (!a.pat.wild) {
              if (a.pat.mod) { use(i, get(s, a.pat.mod)); i += 2; }
              let en = null;
              if (a.pat.en) { const m = a.pat.mod && ix.imports.get(a.pat.mod); en = a.pat.mod ? m && m.types.get(a.pat.en) : typeNamed(a.pat.en); use(i, en); i += 2; }
              ix.late.push({ i, name: a.pat.name, node: n.subj, en, pat: true });
              (a.pat.binds || []).forEach((b, k) => { if (b.name !== '_') x.vars.set(b.name, decl('let', b.name, tk(b), b)); });
            }
            const b = tk(a.body); if (b != null) { x.from = toks[b].pos; x.to = toks[b].type === '{' ? toks[close(b)].end : (text.indexOf('\n', toks[b].pos) + 1 || text.length + 1) - 1; }
            go(a.body, x);
          }
          return;
        }
        case 'StructLit': {
          let i = tk(n), d;
          if (n.mod) { use(i, get(s, n.mod)); const m = ix.imports.get(n.mod); d = m && m.types.get(n.name); i += 2; } else { const v = get(s, n.name); d = v && v.kind === 'type' ? v : typeNamed(n.name); }
          use(i, d); for (const f of n.fields) { if (d && d.members) use(tk(f), d.members.get(f.name)); go(f.value, s); }
          return;
        }
        case 'Field': {
          const i = tk(n) + 1, o = n.obj; let info = { node: o };
          if (o.kind === 'Ident') {
            const v = get(s, o.name);
            if (v && v.kind === 'module') { use(tk(o), v); const m = ix.imports.get(o.name); info = { module: o.name }; if (m) use(i, m.exports.get(n.name) || m.types.get(n.name)); ix.fields.set(i, info); return; }
            const en = !v && typeNamed(o.name); if (en && en.kind === 'enum') { use(tk(o), en); use(i, en.members.get(n.name)); ix.fields.set(i, { en }); return; }
          }
          if (o.kind === 'Field' && o.obj.kind === 'Ident') {      // shapes.Kind.Big
            const v = get(s, o.obj.name), m = v && v.kind === 'module' && ix.imports.get(o.obj.name), en = m && m.types.get(o.name);
            if (en && en.kind === 'enum') { go(o, s); use(i, en.members.get(n.name)); ix.fields.set(i, { en }); return; }
          }
          go(o, s); ix.fields.set(i, info); ix.late.push({ i, name: n.name, node: o }); return;
        }
        case 'Ident': { const v = get(s, n.name); use(tk(n), v || typeNamed(n.name)); return; }
      }
      for (const k in n) if (k !== 'type' && n[k] && typeof n[k] === 'object') go(n[k], s);
    }
    const top = scope(null, 0, src.length + 1); ix.top = top;
    (function types(n) {                      // structs and enums belong to the whole file
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(types); return; }
      if (n.kind === 'Import' && !ix.imports.has(n.name)) ix.imports.set(n.name, mods(n.name));
      if (n.kind === 'Struct' || n.kind === 'Enum') {
        const d = decl(n.kind === 'Struct' ? 'struct' : 'enum', n.name, next(tk(n), n.name), n, { pos: 0, members: new Map() });
        if (!ix.types.has(n.name)) ix.types.set(n.name, d);
        for (const m of n.kind === 'Struct' ? n.fields : n.variants) d.members.set(m.name, decl(n.kind === 'Struct' ? 'field' : 'case', m.name, tk(m), m, { of: d }));
      } else for (const k in n) types(n[k]);
    })(fixed.ast.body);
    for (const d of ix.types.values()) for (const m of d.kind === 'struct' ? d.node.fields : d.node.variants.flatMap((v) => v.fields)) type(m.type, top);
    list(fixed.ast.body, top);
    for (const [n, d] of top.vars) if (d.kind === 'fn' && !n.startsWith('_')) ix.exports.set(n, d);
    return ix;
  }

  // ---- types, from the checker ----
  // An expression is known by where it starts, and how many calls and [ ] come after that: f(x)[0] and f start together.
  const key = (n) => { let d = 0, b = n; for (;;) { const o = b.callee || (b.idx && b.obj); if (!o || o.line !== n.line || o.col !== n.col) break; b = o; d++; } return `${n.line}:${n.col}:${d}`; };
  const known = (t) => t && t.k !== 'any';
  function typesIn(ast) {
    const T = { ex: new Map(), names: new Map() }, seen = new Set(), SKIP = new Set(['module', 'scope', 'ty', 'sig', 'modRec', 'refs', 'fn', 'calls', 'rec', 'recs', 'resultRec', 'type']);
    const put = (m, k, t) => { if (t && !(m.has(k) && (known(m.get(k)) || !known(t)))) m.set(k, t); };
    const name = (n, nm, rec) => { if (rec) put(T.names, `${n.line}:${n.col}:${nm}`, rec.type); };
    (function walk(n) {
      if (!n || typeof n !== 'object' || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.file) return;                      // a copy of a module's function: its places are in another file
      if (n.kind === 'Call' && n.callee && n.callee.builtin && n.args[0] && n.callee.line === n.args[0].line && n.callee.col === n.args[0].col) { walk(n.args[0]); return; }   // float(...) put there by the checker
      if (n.ty) put(T.ex, key(n), n.ty);
      if (n.rec && n.name) name(n, n.name, n.rec);
      if (n.kind === 'If' && n.bind) name(n, n.bind, n.rec);
      if (n.binds && n.recs) n.binds.forEach((b, i) => name(b, b.name, n.recs[i]));
      for (const k in n) if (!SKIP.has(k)) walk(n[k]);
    })(ast && ast.body);
    return T;
  }

  // ---- a file and the ones around it ----
  let cache = new Map();
  const lib = new Map();                      // the library doesn't change
  const official = (n) => ((S.OFFICIAL || {})[n] || {}).source;
  function look(path, text) {                 // -> { ix, types(), errors(), mods }
    const id = path + '\0' + text; if (cache.has(id)) return cache.get(id);
    const files = host.files(path), loading = new Set(), done = new Map();
    const mods = (name) => {
      if (done.has(name)) return done.get(name);
      const own = files.get(name), src = own ? own.text : (S.STDLIB || {})[name] !== undefined ? S.STDLIB[name] : official(name);
      if (src === undefined || loading.has(name)) return null;
      if (!own && lib.has(name)) return lib.get(name);
      loading.add(name); const m = index(own ? own.path : host.library(name, src), src, mods, name); loading.delete(name);
      (own ? done : lib).set(name, m); return m;
    };
    const L = { path, mods, files }; cache.set(id, L);
    L.ix = index(path, text, mods, null);
    let checked = null;
    L.check = () => {
      if (checked) return checked;
      try { checked = S.compile(L.ix.src, { official: true, modules: Object.fromEntries([...files].map(([n, f]) => [n, f.text])), readFile: host.readFile, checkOnly: true, wasm: false }); }
      catch (e) { checked = { errors: [], ast: null, crash: e }; }
      return checked;
    };
    let types = null; L.types = () => types || (types = typesIn(L.check().ast));
    // the declaration of a struct or enum type, as the checker names it
    L.typeDecl = (t) => {
      if (!t || (t.k !== 'struct' && t.k !== 'enum')) return null;
      const i = t.name.indexOf('$'), nm = plain(t.name), from = i < 0 ? null : mods(t.name.slice(i + 1));
      if (from) return from.types.get(nm) || null;
      const seen = new Set(), find = (x) => { if (!x || seen.has(x)) return null; seen.add(x); if (x.types.has(nm)) return x.types.get(nm); for (const m of x.imports.values()) { const d = find(m); if (d) return d; } return null; };
      return find(L.ix);
    };
    let late = false;
    L.refs = () => {                         // fields and cases need types
      if (!late) { late = true; L.unknown = []; for (const x of L.ix.late) { const d = x.en || L.typeDecl(L.types().ex.get(key(x.node))), m = d && d.members.get(x.name); if (m) L.ix.refs.set(x.i, m); else if (!d) L.unknown.push(x); } }
      return L.ix.refs;
    };
    return L;
  }

  // ---- places ----
  const offset = (text, p) => { let at = 0; for (let l = 0; l < p.line; l++) { const n = text.indexOf('\n', at); if (n < 0) return text.length; at = n + 1; } const e = text.indexOf('\n', at); return Math.min(at + p.character, e < 0 ? text.length : e); };
  const place = (text, off) => { const before = text.slice(0, off), l = before.lastIndexOf('\n'); return { line: before.split('\n').length - 1, character: off - l - 1 }; };
  const tokRange = (t) => ({ start: { line: t.line - 1, character: t.col - 1 }, end: { line: t.line - 1, character: t.col - 1 + (t.end - t.pos) } });
  const declRange = (d) => ({ start: { line: d.line, character: d.col }, end: { line: d.line, character: d.col + d.name.length } });
  const tokenAt = (ix, off) => { const i = ix.toks.findIndex((t) => t.type !== 'eof' && t.pos <= off && off <= t.end && (t.type === 'ident' || off < t.end)); return i < 0 ? null : i; };
  const same = (a, b) => a === b || (a.path === b.path && a.line === b.line && a.col === b.col && a.name === b.name && a.kind === b.kind);
  // is this place inside text or a comment?
  function quiet(text, off) {
    let str = false;
    for (let i = 0; i < off; i++) { const c = text[i]; if (str) { if (c === '\\') i++; else if (c === '"') str = false; } else if (c === '"') str = true; else if (c === '#') { const e = text.indexOf('\n', i); if (e < 0 || e >= off) return true; i = e; } }
    return str;
  }

  // ---- describing ----
  const params = (n) => n.params.map((p) => p.name + (p.type && p.type.k !== 'any' ? `: ${p.inout ? 'inout ' : ''}${showT(p.type)}` : ''));
  const effects = (n) => (n.effects && n.effects.length ? ` <${n.effects.join(', ')}>` : '');
  function describe(d, L) {
    const n = d.node, T = L && d.path === L.path ? L.types().names : null, t = T && T.get(`${n && n.line}:${n && n.col}:${d.name}`);
    const ty = t && t.k !== 'fn' && known(t) ? showT(t) : n && n.type && n.type.k ? showT(n.type) : null, as = ty && ty !== 'any' ? `: ${ty}` : '';
    switch (d.kind) {
      case 'fn': { const r = n.ret ? showT(n.ret) : t && t.k === 'fn' && known(t.ret) && t.ret.k !== 'void' ? showT(t.ret) : null; return `${n.kind === 'Extern' ? 'extern ' : ''}fn ${d.module ? d.module + '.' : ''}${d.name}(${params(n).join(', ')})${r ? ` -> ${r}` : ''}${effects(n)}`; }
      case 'struct': case 'enum': { const i = d.text.indexOf('{', d.pos0 = lineStart(d)), e = matching(d.text, i); return d.text.slice(d.pos0, e + 1).trim(); }
      case 'field': return `${d.of.name}.${d.name}: ${showT(n.type)}`;
      case 'case': return `${d.of.name}.${d.name}${n.fields.length ? `(${n.fields.map((f) => `${f.name}: ${showT(f.type)}`).join(', ')})` : ''}`;
      case 'module': return `import ${d.name}`;
      case 'type': return `${d.name}: type`;
      case 'result': return `result${n.ret ? ': ' + showT(n.ret) : ''}`;
      case 'param': return `${d.name}${n.inout ? ': inout ' + (ty || 'any') : as}`;
      case 'for': return `for ${d.name}${as}`;
      default: return `${d.kind} ${d.name}${as}`;
    }
  }
  const lineStart = (d) => { let at = 0; for (let l = 0; l < d.line; l++) at = d.text.indexOf('\n', at) + 1; return at; };
  const matching = (s, i) => { let n = 0; for (; i < s.length; i++) { if (s[i] === '{') n++; else if (s[i] === '}' && --n === 0) return i; } return s.length; };
  // the comment above a declaration, or after it on the same line
  function docs(d, L) {
    const lines = d.text.split('\n');
    if (d.kind === 'module') { const m = L && L.ix.imports.get(d.name), out = []; for (const l of m ? m.text.split('\n') : []) { if (!l.startsWith('#')) break; out.push(l.replace(/^#+ ?/, '')); } return out.join('\n'); }
    if (['param', 'type', 'result', 'for'].includes(d.kind)) return '';
    const out = []; for (let l = d.line - 1; l >= 0 && /^\s*#/.test(lines[l]); l--) out.unshift(lines[l].replace(/^\s*#+ ?/, ''));
    if (out.length) return out.join('\n');
    const c = /^(?:[^"#]|"(?:[^"\\]|\\.)*")*#\s*(.*)$/.exec(lines[d.line] || ''); return c ? c[1] : '';
  }
  const contracts = (d) => (d.kind === 'fn' ? ['requires', 'ensures'].flatMap((k) => (d.node[k] || []).map((c) => `  ${k} ${c.text}`)) : []);

  // ---- answers ----
  const E = {
    index, look, quiet,
    forget() { cache = new Map(); },

    problems(path, text) {
      const L = look(path, text), ix = L.ix, out = [];
      const add = (e, severity, message) => {
        const i = ix.at.get(e.line + ':' + (e.col || 1)); let t = ix.toks[i], r;
        if (t && t.type === '.') r = { start: tokRange(t).start, end: tokRange(ix.toks[i + 1]).end };
        else if (t && t.type !== 'eof' && tokRange(t).end) r = tokRange(t);
        else { const line = text.split('\n')[(e.line || 1) - 1] || '', c = Math.min((e.col || 1) - 1, line.length); r = { start: { line: Math.min((e.line || 1) - 1, text.split('\n').length - 1), character: c }, end: { line: Math.min((e.line || 1) - 1, text.split('\n').length - 1), character: e.col ? c + 1 : line.length } }; }
        const nl = r.start.line === r.end.line; if (t && !nl) r.end = r.start;
        out.push({ range: r, severity, source: 'sprout', message: (message || e.message) + (e.hint ? `\n${e.hint}` : ''), ...(e.rule ? { code: e.rule } : {}), ...(/^unused|unreachable/.test(e.rule || '') ? { tags: [1] } : {}) });
      };
      for (const e of ix.errors) add(e, 1);
      if (ix.errors.length) return out;         // the rest would mostly be about what's missing
      const c = L.check();
      if (c.crash) { add({ line: 1, col: 1 }, 1, `The compiler crashed on this file: ${c.crash.message}`); return out; }
      const imp = (name) => { const all = ix.decls.filter((d) => d.kind === 'module'), reach = (m, seen = new Set()) => m && !seen.has(m) && (seen.add(m), m.module === name || [...m.imports.values()].some((x) => reach(x, seen))); return all.find((d) => d.name === name) || all.find((d) => reach(ix.imports.get(d.name))) || { line: 0, col: 0 }; };
      for (const e of c.errors) { if (!e.file) add(e, 1); else { const d = imp(e.file); add({ line: d.line + 1, col: d.col + 1, hint: e.hint }, 1, `in ${e.file}, line ${e.line}: ${e.message}`); } }
      if (!c.errors.length) for (const w of S.lint(c.ast, text)) if (!w.file) add(w, 2);
      return out;
    },

    // the declaration at a place, or a built-in's name
    at(path, text, pos) {
      const L = look(path, text), i = tokenAt(L.ix, offset(text, pos)); if (i == null) return null;
      const t = L.ix.toks[i], d = L.refs().get(i);
      return { L, i, range: tokRange(t), d, builtin: !d && t.type === 'ident' && !L.ix.fields.has(i) && (Object.hasOwn(S.BUILTINS, t.value) || LANGUAGE.has(t.value)) ? t.value : null };
    },
    hover(path, text, pos) {
      const h = E.at(path, text, pos); if (!h) return null;
      let code, doc = '';
      if (h.d) { code = [describe(h.d, h.L), ...contracts(h.d)].join('\n'); doc = docs(h.d, h.L); }
      else if (h.builtin) { const b = BUILTIN_DOCS[h.builtin], [ps, r, fx] = S.BUILTINS[h.builtin]; code = b ? b[0] : `${h.builtin}(${(ps || []).map(showT).join(', ')}) -> ${showT(r)}${effects({ effects: fx.filter((x) => x === 'fails' || x === 'suspends' || x === 'unsafe') })}`; doc = b ? b[1] : ''; }
      else return null;
      return { contents: { kind: 'markdown', value: '```sprout\n' + code + '\n```' + (doc ? '\n\n' + doc : '') }, range: h.range };
    },
    definition(path, text, pos) {
      const h = E.at(path, text, pos); if (!h || !h.d) return null;
      let d = h.d;
      if (d.kind === 'module') { const m = h.L.ix.imports.get(d.name); return m && m.path ? { path: m.path, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } } : null; }
      if (d.kind === 'result') return { path: d.path, range: tokRange(h.L.ix.toks[h.L.ix.at.get(d.node.line + ':' + d.node.col)]) };
      return d.path ? { path: d.path, range: declRange(d) } : null;
    },
    // every place that means the same thing, in this file and the ones beside it
    references(path, text, pos, only) {
      const h = E.at(path, text, pos); if (!h || !h.d) return null;
      return { d: h.d, L: h.L, list: E.uses(path, text, h.d, only) };
    },
    uses(path, text, d, only) {
      const out = [], local = only || !['fn', 'struct', 'enum', 'field', 'case'].includes(d.kind) || (d.kind === 'fn' && d.node.kind === 'Extern'), all = new Map([[path, text]]);
      if (!local) for (const f of host.files(path).values()) if (!f.lib) all.set(f.path, f.text);
      for (const [p, t] of all) {
        const L = look(p, t);
        for (const [i, r] of L.refs()) if (same(r, d)) out.push({ path: p, range: tokRange(L.ix.toks[i]), decl: r === d && L.ix.toks[i].line - 1 === d.line && L.ix.toks[i].col - 1 === d.col && p === d.path });
      }
      return out;
    },
    canRename(path, text, pos) {
      const h = E.at(path, text, pos); if (!h) return null;
      if (h.builtin) throw err(`'${h.builtin}' is built into the language`);
      if (!h.d || h.d.kind === 'result') return null;
      if (h.d.kind === 'module') throw err('rename the file to rename a module');
      if (h.d.kind === 'fn' && h.d.node.kind === 'Extern') throw err(`'${h.d.name}' is the name it has outside Sprout`);
      if (h.d.path !== path && ![...h.L.files.values()].some((f) => !f.lib && f.path === h.d.path)) throw err(`'${h.d.name}' belongs to the library`);
      return { range: h.range, placeholder: h.d.name, h };
    },
    rename(path, text, pos, to) {
      const r = E.canRename(path, text, pos); if (!r) throw err('there is no name here to rename');
      const { d, L } = r.h; if (to === d.name) return new Map();
      if (!/^[A-Za-z_]\w*$/.test(to) || S.lex(to)[0].type !== 'ident') throw err(`'${to}' can't be a name`);
      if (TYPES.includes(to)) throw err(`'${to}' is a type's name`);
      if (d.kind === 'struct' && !/^[A-Z]/.test(to)) throw err('a struct\'s name starts with a capital letter');
      const texts = new Map([[path, text]]); for (const f of L.files.values()) if (!f.lib) texts.set(f.path, f.text);
      const list = E.uses(path, text, d), edits = new Map();
      for (const p of new Set([path, ...list.map((u) => u.path)])) if (look(p, texts.get(p)).ix.errors.length) throw err('fix the syntax errors first: a name in code that can\'t be read would be missed');
      if (d.kind === 'field' || d.kind === 'case') for (const [p, t] of texts) { const X = look(p, t); X.refs(); const u = X.unknown.find((x) => x.name === d.name); if (u) throw err(`line ${X.ix.toks[u.i].line} uses '.${d.name}' on a value whose type isn't known, so it can't tell whether that's the same one`); }
      for (const u of list) { if (!edits.has(u.path)) edits.set(u.path, []); edits.get(u.path).push({ range: u.range, newText: to }); }
      // do it on a copy, and see that every name still means what it did
      const after = new Map(texts), D = to.length - d.name.length;
      for (const [p, es] of edits) { let t = texts.get(p); for (const e of [...es].sort((a, b) => b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character)) { const o = offset(t, e.range.start); t = t.slice(0, o) + to + t.slice(o + d.name.length); } after.set(p, t); }
      const real = host.files, meaning = (T) => {
        host.files = (p) => { const m = new Map(real(p)); for (const [n, f] of m) m.set(n, { ...f, text: T.get(f.path) ?? f.text }); return m; };
        try { return [...T].map(([p, t]) => { const X = look(p, t), refs = X.refs(); return [...refs].sort((a, b) => a[0] - b[0]).map(([i, r]) => `${p}|${i}|${r.path}|${r.kind}|${r.line}|${r.i}`).join('\n') + '#' + X.check().errors.length; }).join('\n'); } finally { host.files = real; cache = new Map(); }
      };
      cache = new Map();
      if (meaning(texts) !== meaning(after)) throw err(`'${to}' is already used here, or would change what the program does`);
      return edits;
    },

    symbols(path, text) {
      const L = look(path, text), ix = L.ix, K = { fn: 12, struct: 23, enum: 10, let: 14, var: 13, field: 8, case: 22 }, lines = text.split('\n');
      const one = (d, kids) => {
        const a = ix.at.get(d.node.line + ':' + d.node.col), t = ix.toks[a]; let e = a;
        if (d.kind === 'fn' && d.node.body) e = ix.close(ix.at.get(d.node.body.line + ':' + d.node.body.col)); else if (kids) { while (ix.toks[e].type !== '{') e++; e = ix.close(e); } else e = d.i;
        const end = tokRange(ix.toks[Math.min(e, ix.toks.length - 2)]).end; if (end.line >= lines.length || end.character > lines[end.line].length) { end.line = Math.min(end.line, lines.length - 1); end.character = lines[end.line].length; }
        return { name: d.name, kind: K[d.kind], detail: d.kind === 'fn' ? describe(d, null).replace(/^(extern )?fn \w+/, '') : '', range: { start: tokRange(t).start, end }, selectionRange: declRange(d), ...(kids ? { children: [...kids].map((x) => one(x)) } : {}) };
      };
      return ix.decls.filter((d) => ['struct', 'enum'].includes(d.kind) || (['fn', 'let', 'var'].includes(d.kind) && ix.ast.body.includes(d.node))).sort((a, b) => a.line - b.line).map((d) => one(d, d.members ? d.members.values() : null));
    },

    complete(path, text, pos) {
      const off = offset(text, pos); if (quiet(text, off)) return [];
      let from = off; while (from > 0 && /\w/.test(text[from - 1])) from--;
      if (/^\d/.test(text.slice(from, off))) return [];
      const before = text.slice(0, from).trimEnd(), here = off > from ? '' : 'zz__';
      if (/(^|[^\w.])import$/.test(before)) return [...new Set([...host.files(path).keys(), ...Object.keys(S.STDLIB), ...Object.keys(S.OFFICIAL || {})])].map((n) => ({ label: n, kind: 9 }));
      if (/(^|\s)(let|var|fn|struct|enum|for)$/.test(before)) return [];      // a new name
      // 1: the text as it is. If it can't be read yet: 2: this line without the statement being written, 3: and without what's before it
      const tries = [[text.slice(0, off) + here + text.slice(off), from]];
      const a = text.lastIndexOf('\n', from - 1) + 1, z0 = text.indexOf('\n', off), z = z0 < 0 ? text.length : z0;
      const chain = /(?:[\w.]|\((?:[^()]|\([^()]*\))*\)|\[(?:[^[\]]|\[[^[\]]*\])*\])*$/.exec(text.slice(a, off))[0], line = text.slice(a, z).replace(/"(?:[^"\\]|\\.)*"/g, ''), n = (c) => line.split(c).length - 1, d = n('{') - n('}');
      const lead = text.slice(a, a + /^\s*/.exec(text.slice(a, z))[0].length);
      const stem = text.slice(a, off - chain.length), braces = []; { let q = false; for (let k = 0; k < stem.length; k++) { const c = stem[k]; if (q) { if (c === '\\') k++; else if (c === '"') q = false; } else if (c === '"') q = true; else if (c === '{') braces.push(k); else if (c === '}') braces.pop(); } }
      if (braces.length && braces.length >= d) { const head = stem.slice(0, braces[braces.length - 1] + 1) + ' '; tries.push([text.slice(0, a) + head + chain + here + ' }'.repeat(braces.length - d) + text.slice(z), a + head.length + chain.length - (off - from)]); }
      tries.push([text.slice(0, a) + lead + (/^\}/.test(line.trim()) && d <= 0 ? '} ' : '') + chain + here + (d > 0 ? '; if true {'.repeat(d) : '') + text.slice(z), a + lead.length + (/^\}/.test(line.trim()) && d <= 0 ? 2 : 0) + chain.length - (off - from)]);
      // and each of them again as the start of an arm of a match
      const arm = (t, end) => t.slice(0, end) + ' => 0' + t.slice(end);
      const each = tries.flatMap(([t, at], k) => [[t, at], k ? [arm(t, at + off - from + here.length), at] : [arm(text.slice(0, off) + here + text.slice(z), off + here.length), at]]);
      let L = null, i = null, ok = false;
      for (const [t, at] of each) {
        L = look(path, t); i = L.ix.toks.findIndex((x) => x.pos === at && x.type !== 'eof'); ok = !L.ix.gone.some(([x, y]) => x <= at && at < y) && i >= 0;
        if (ok) { from = at; break; }
      }
      const K = { fn: 3, module: 9, struct: 22, enum: 13, field: 5, case: 20, type: 25, let: 6, var: 6, for: 6, param: 6, result: 6 }, out = new Map();
      const add = (d, rank, name = d.name) => { if (!out.has(name) && d.name !== 'zz__') out.set(name, { label: name, kind: K[d.kind], detail: describe(d, L).split('\n')[0], documentation: docs(d, L) || undefined, sortText: rank + name }); };
      const pat = ok && L.ix.late.find((x) => x.pat && x.i === i);
      if (pat) {                             // match x { here: the cases there are
        const en = pat.en || L.typeDecl(L.types().ex.get(key(pat.node))); if (en && en.kind === 'enum') for (const m of en.members.values()) add(m, 0);
        if (!before.endsWith('.')) { if (en && en.kind === 'enum' && !en.module) add(en, 1); for (const v of L.ix.top.vars.values()) if (v.kind === 'module') add(v, 2); }
        return [...out.values()];
      }
      if (before.endsWith('.') && !before.endsWith('..')) {
        if (!ok) return [];
        const f = L.ix.fields.get(i), t = L.ix.typeAt.get(i);
        if (t && t.module) { const m = L.ix.imports.get(t.module); if (m) for (const x of m.types.values()) add(x, 0); }
        else if (f && f.module) { const m = L.ix.imports.get(f.module); if (m) { for (const x of m.exports.values()) add(x, 0); for (const x of m.types.values()) add(x, 1); } }
        else { const x = f && (f.en || L.typeDecl(L.types().ex.get(key(f.node)))); if (x && (f.en || x.kind === 'struct')) for (const m of x.members.values()) add(m, 0); }
        return [...out.values()];
      }
      const typeOnly = ok && L.ix.typeAt.has(i);
      if (typeOnly) for (const t of TYPES) out.set(t, { label: t, kind: 14, sortText: '0' + t });
      const inside = ok ? L.ix.scopes.filter((s) => s.from <= from && from <= s.to).sort((x, y) => y.from - x.from || x.to - y.to) : [L.ix.top];
      inside.forEach((s, k) => { for (const v of s.vars.values()) if (v.pos <= from && (!typeOnly || v.kind === 'type' || v.kind === 'module')) add(v, Math.min(k, 7)); });
      for (const v of L.ix.types.values()) add(v, 7);
      for (const [nm, m] of L.ix.imports) if (m) for (const v of m.types.values()) add(v, 8, L.ix.typeNamed(v.name) === v ? v.name : `${nm}.${v.name}`);
      if (typeOnly) return [...out.values()];
      if (!ok) {                             // can't be read at all: at least the names that were declared above it here
        const p = pieces(text).find((x) => x.from <= off && off <= x.to);
        for (const m of text.slice(p ? p.from : 0, off).matchAll(/\b(?:let|var|for\s*&?)\s+([A-Za-z_]\w*)|([A-Za-z_]\w*)\s*:(?=\s*[\w[])/g)) { const nm = m[1] || m[2]; if (!out.has(nm)) out.set(nm, { label: nm, kind: 6, sortText: '1' + nm }); }
      }
      for (const b of new Set([...Object.keys(S.BUILTINS), ...LANGUAGE])) if (!out.has(b) && !b.startsWith('py_')) { const x = BUILTIN_DOCS[b]; out.set(b, { label: b, kind: 3, detail: x && x[0], documentation: x && x[1], sortText: '8' + b }); }
      for (const w of WORDS) if (!out.has(w)) out.set(w, { label: w, kind: 14, sortText: '9' + w });
      return [...out.values()];
    },

    // which parameter of which call is being written
    signature(path, text, pos) {
      const off = offset(text, pos); if (quiet(text, off)) return null;
      let toks; try { toks = S.lex(text.slice(0, off)); } catch (e) { return null; }
      let depth = 0, arg = 0, i = toks.length - 2;
      for (; i >= 0; i--) { const t = toks[i].type; if (')]}'.includes(t)) depth++; else if ('([{'.includes(t)) { if (depth) depth--; else if (t === '(') break; else return null; } else if (t === ',' && !depth) arg++; }
      if (i < 1 || toks[i - 1].type !== 'ident') return null;
      const name = toks[i - 1].value, path_ = []; for (let k = i - 2; k > 0 && toks[k].type === '.' && toks[k - 1].type === 'ident'; k -= 2) path_.unshift(toks[k - 1].value);
      if (toks[i - 2] && toks[i - 2].type === 'fn') return null;
      const L = look(path, text), ix = L.ix; let d = null;
      if (path_.length) { const m = ix.imports.get(path_[0]); if (m) d = path_.length === 1 ? m.exports.get(name) : (m.types.get(path_[1]) || { members: new Map() }).members.get(name); else { const en = ix.typeNamed(path_[0]); d = en && en.members.get(name); } }
      else { d = ix.refs.get(ix.at.get(toks[i - 1].line + ':' + toks[i - 1].col)) || ix.top.vars.get(name); if (d && d.kind !== 'fn') return null; }
      let label, ps, doc;
      if (d) { label = describe(d, L); ps = d.kind === 'fn' ? params(d.node) : d.node.fields.map((f) => `${f.name}: ${showT(f.type)}`); doc = docs(d, L); }
      else if (!path_.length && BUILTIN_DOCS[name]) { [label, doc] = BUILTIN_DOCS[name]; ps = /\((.*?)\)/.exec(label)[1].split(', ').filter(Boolean); }
      else return null;
      let at = label.indexOf('(') + 1; const parameters = ps.map((p) => { const s = label.indexOf(p, at); at = s + p.length; return { label: [s, at] }; });
      return { signatures: [{ label, parameters, ...(doc ? { documentation: doc } : {}) }], activeSignature: 0, activeParameter: /\.\.\./.test(label) ? 0 : arg };
    },

    // types that weren't written down, shown after the name
    hints(path, text, range) {
      const L = look(path, text), out = [], ix = L.ix; if (ix.errors.length) return out;
      const names = L.types().names, inRange = (l) => l >= range.start.line && l <= range.end.line;
      for (const d of ix.decls) {
        const n = d.node, t = n && names.get(`${n.line}:${n.col}:${d.name}`); if (!t || !inRange(d.line)) continue;
        if ((d.kind === 'let' || d.kind === 'var') && n.kind === 'Let' && !n.type && known(t) && t.k !== 'void' && !['Num', 'Str', 'Bool', 'StructLit', 'Unary'].includes(n.value.kind)) out.push({ position: declRange(d).end, label: `: ${showT(t)}`, kind: 1 });
        if (d.kind === 'fn' && n.kind === 'Fn' && !n.ret && known(t.ret) && t.ret.k !== 'void') out.push({ position: tokRange(ix.toks[ix.close(d.i + 1)]).end, label: ` -> ${showT(t.ret)}`, kind: 1 });
      }
      return out;
    },

    // colours: [line, column, length, kind, declared here]
    colours(path, text) {
      const L = look(path, text), ix = L.ix, refs = L.refs(), out = [];
      const K = { fn: 'function', module: 'namespace', struct: 'struct', enum: 'enum', field: 'property', case: 'enumMember', type: 'typeParameter', param: 'parameter', let: 'variable', var: 'variable', for: 'variable', result: 'variable' };
      const soft = new Set(WORDS), lines = text.split('\n');
      const put = (pos, end, kind, decl) => { let p = place(text, pos), left = end - pos; while (left > 0) { const n = Math.min(left, lines[p.line].length - p.character); if (n > 0) out.push([p.line, p.character, n, kind, decl]); left -= n + 1; p = { line: p.line + 1, character: 0 }; } };
      let toks = ix.toks; if (ix.errors.length) { try { toks = S.lex(text); } catch (e) { return []; } }
      let last = 0;
      const comments = (to) => { for (const m of text.slice(last, to).matchAll(/#[^\n]*/g)) put(last + m.index, last + m.index + m[0].length, 'comment', false); };
      toks.forEach((t) => {
        if (t.type === 'eof') return;
        comments(t.pos); last = t.end;
        const d = refs.get(ix.at.get(t.line + ':' + t.col)), ok = d && t.type === 'ident';
        const kind = ok ? K[d.kind] : t.type === 'string' ? 'string' : t.type === 'int' || t.type === 'float' ? 'number' : t.type === 'ident' ? (TYPES.includes(t.value) ? 'type' : Object.hasOwn(S.BUILTINS, t.value) ? 'function' : soft.has(t.value) ? 'keyword' : null) : /^[a-z]/.test(t.type) ? 'keyword' : null;
        if (kind) put(t.pos, t.end, kind, !!(ok && d.path === path && d.line === t.line - 1 && d.col === t.col - 1));
      });
      comments(text.length); return out;
    },

    // small repairs for the mistakes that say how to fix them
    fixes(path, text, range) {
      const L = look(path, text), out = [];
      for (const p of E.problems(path, text)) {
        if (p.range.end.line < range.start.line || p.range.start.line > range.end.line) continue;
        const fix = (title, r, newText) => out.push({ title, kind: 'quickfix', diagnostics: [p], isPreferred: true, edit: { range: r, newText } }), m = /did you mean `([\w.]+)`\?/.exec(p.message);
        if (m) { const at = offset(text, p.range.start), was = text.slice(at, offset(text, p.range.end)); fix(`Change to ${m[1]}`, p.range, was.startsWith('.') ? '.' + m[1].split('.').pop() : m[1]); }
        if (p.code === 'needless-var') { const i = tokenAt(L.ix, offset(text, p.range.start)); if (i && L.ix.toks[i - 1].type === 'var') fix('Declare it with let', tokRange(L.ix.toks[i - 1]), 'let'); }
        if (p.code === 'unused-import') fix('Remove the import', { start: { line: p.range.start.line, character: 0 }, end: { line: p.range.start.line + 1, character: 0 } }, '');
      }
      return out;
    },
    format(text) { if (repair(text).errors.length) return null; return S.format(text); },
  };
  return E;
};
