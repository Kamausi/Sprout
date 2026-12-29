

// Sprout public API: compile, check, run. Works in Node and in the browser.
(function (V) {
  // opts.readFile(path) -> string | Uint8Array | null   (for embed / embed_bytes)
  // opts.modules { name: source }                        (extra importable modules)
  // opts.official: true makes the packages importable that come with Sprout besides its standard library, as the command line and the playground do.
  // A function without `-> T` gets its return type from its body. A call written above the function
  // it calls (or a chain of them) is checked before that body, so it saw an unknown (any) result and
  // the caller stayed untyped. When that happened, compile again, telling each function what the
  // last pass found it returns, until the answers stop changing. The first pass takes such a result to be
  // whatever the function's other ends give (LATER in checker.js): the next one finds out whether that holds.
  // Only the last pass goes on to make code, which takes longer than everything before it.
  function compile(src, opts = {}) {
    if (opts.retHints !== undefined) return compileOnce(src, opts);
    const ct = opts.ctCache || new Map(), look = (retHints) => compileOnce(src, { ...opts, retHints, ctCache: ct, noCode: true }), done = (r) => (r.errors.length || opts.checkOnly ? r : { ...r, ...codeOf(r.ast, opts) });
    const first = look(null), plain = () => done(look(new Map()));
    if (!first.ast || !first.ast.retPending) return done(first);
    let hints = first.ast.retInferred;
    for (let pass = 0; pass < 6; pass++) {
      const r = look(hints);
      if (!r.ast || !r.ast.retInferred) return plain();
      const now = r.ast.retInferred, same = [...now].every(([k, t]) => V.showType(t) === V.showType(hints.get(k) || { k: 'any' }));
      if (same) return done(r);
      hints = now;
    }
    return plain();   // the answers kept changing: do without
  }
  function markProven(tree) {
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === 'Fn') n.provenStd = true;   // proven to terminate too
      for (const c of n.ensures || []) c.proven = true;
      for (const c of n.invariants || []) c.proven = true;
      if (n.kind === 'Assert') n.clause.proven = true;
      for (const k in n) if (!['rec', 'scope', 'ty', 'sig', 'module'].includes(k)) walk(n[k]);
    })(tree);
  }
  // An error names a type the way this file would write it, not by its inner name (src/names.js).
  function compileOnce(src, opts = {}) {
    const r = compileAll(src, opts);
    for (const e of r.errors) { e.message = said(e.message); if (e.hint) e.hint = said(e.hint); }
    return r;
  }
  const said = (s) => String(s).replace(/\b([A-Za-z_]\w*)\$([a-z_]\w*)/g, '$2.$1');
  function compileAll(src, opts) {
    let ast;
    const cache = new Map();
    const loadMod = (name) => {
      if (cache.has(name)) return cache.get(name);
      const own = (o) => (o && Object.hasOwn(o, name) ? o[name] : undefined), text = own(opts.modules) ?? own(V.STDLIB) ?? (opts.official ? (own(V.OFFICIAL) || {}).source : undefined);      // (a file with nothing in it is a module, too)
      if (text == null) { cache.set(name, null); return null; }
      let m; try { m = V.parse(text, name); } catch (e) { e.file = name; throw e; }
      // a standard module the test suite proves (std/*.spr): its own guarantees need no runtime
      // checks. Its requires stay: meeting them is the caller's side.
      if (V.PROVEN_STD && V.PROVEN_STD.has(name) && !(opts.modules && opts.modules[name]) && text === V.STDLIB[name] && !opts.checkStd) markProven(m);
      cache.set(name, m); resolve(m); return m;
    };
    const toB64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
    function resolve(tree) {
      (function walk(n) {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if (n.kind === 'Import') n.module = loadMod(n.name);
        if (n.kind === 'Call' && n.callee.kind === 'Ident' && (n.callee.name === 'embed' || n.callee.name === 'embed_bytes') && n.args[0] && n.args[0].kind === 'Str') {
          const d = opts.readFile ? opts.readFile(n.args[0].value) : null;
          if (d != null) n.embedded = n.callee.name === 'embed'
            ? (typeof d === 'string' ? d : new TextDecoder().decode(d))
            : toB64(typeof d === 'string' ? new TextEncoder().encode(d) : d);
          // a file's text is a text like any other from here on (an editor still wants to know that it was `embed`)
          if (d != null && n.callee.name === 'embed' && n.args.length === 1 && !opts.checkOnly) { n.kind = 'Str'; n.value = n.embedded; delete n.callee; delete n.args; delete n.embedded; return; }
        }
        for (const k in n) if (k !== 'module' && k !== 'rec' && k !== 'scope') walk(n[k]);
      })(tree.body);
    }
    try { ast = V.parse(src); resolve(ast); } catch (e) { if (e instanceof V.SproutError) return { errors: [e] }; throw e; }
    const wrong = V.names(ast);
    if (wrong.length) return { ast, errors: wrong };
    // comptime <expr>: run the expression as its own small program and bake in the value
    const cterr = comptime(ast, src, opts);
    if (cterr.length) return { ast, errors: cterr };
    // Compile-time values next (type parameters, reflection, comptime { } blocks): what's left is plain Sprout.
    const staged = V.stage(ast);
    if (staged.length) return { ast, errors: staged };
    // an unrolled loop can repeat one mistake per field; report it once
    const seen = new Set();
    ast.exportFns = !!opts.exports; ast.forWeb = !!opts.forWeb;
    ast.retHints = opts.retHints || null;
    const errors = V.check(ast).filter(e => { const k = `${e.file}:${e.line}:${e.col}:${e.message}`; return !seen.has(k) && seen.add(k); });
    if (errors.length || opts.checkOnly || opts.noCode) return { ast, errors };   // checkOnly: an editor wants the types, not the code
    return { ast, errors, ...codeOf(ast, opts) };
  }
  function codeOf(ast, opts) {
    V.treeChanged();      // (by now, every node knows its type)
    // Mixed mode: typed numeric functions also compile to WebAssembly (opts.wasm === false turns it off).
    if (opts.wasm !== false && V.genWasm) { try { ast.wasm = V.genWasm(ast, { always: opts.wasm === 'always', noChunk: !!opts.wasmNoChunk, simd: opts.simd, text: opts.wasmText }); } catch (e) { ast.wasm = { bytes: null, fns: [], skipped: [], error: String(e && e.message || e) }; } }
    return { js: V.toJS(ast, opts.comptimeDepth ? CT_STEPS : opts.steps || 0), wasm: ast.wasm };
  }
  // comptime: evaluate each `comptime <expr>` while compiling, by compiling and running a small
  // program made of this file's declarations plus that expression, then bake the value in as a
  // literal. Numbers, text, bools, and arrays or structs of them can be baked in.
  function comptime(ast, src, opts) {
    const found = [];
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === 'Comptime') { found.push(n); return; }
      for (const k in n) if (k !== 'module' && k !== 'rec' && k !== 'scope') walk(n[k]);
    })(ast.body);
    if (!found.length) return [];
    const depth = (opts.comptimeDepth || 0) + 1;
    const err = (n, msg, hint) => new V.SproutError(msg, n.line, n.col, hint);
    if (depth > 8) return [err(found[0], 'comptime code goes too deep (comptime inside comptime, 8 levels)')];
    // keep the declarations: functions, structs, imports, externs, and lets with literal values
    const lines = src.split('\n'), body = ast.body;
    const literal = (e) => e && (['Num', 'Str', 'Bool', 'Comptime'].includes(e.kind) || (e.kind === 'Unary' && literal(e.e)) || (e.kind === 'Array' && e.items.every(literal)) || (e.kind === 'StructLit' && e.fields.every(f => literal(f.value))));
    const hasCt = (e) => { let f = false; (function w(x) { if (!x || typeof x !== 'object' || f) return; if (x.kind === 'Comptime') { f = true; return; } for (const k in x) if (k !== 'module' && k !== 'rec') w(x[k]); })(e); return f; };
    const piece = (s, i) => {
      const from = s.line - 1, to = i + 1 < body.length ? body[i + 1].line - 1 : lines.length;
      if (to <= from || (i + 1 < body.length && body[i + 1].line === s.line)) return null;
      if (['Fn', 'Struct', 'Enum', 'Import', 'Extern'].includes(s.kind)) return lines.slice(from, to).join('\n');
      // a let whose value is already known (a literal, or a comptime value baked in above)
      if (s.kind === 'Let' && !s.mut && literal(s.value) && !hasCt(s.value)) return `let ${s.name}${s.type ? ': ' + V.showType(s.type) : ''} = ${litSrc(s.value)}`;
      return null;
    };
    const errors = [];
    // Only the functions that it gets to: another one may use what only exists when the program runs.
    const reached = (n) => {
      const fns = new Map(body.filter(s => s.kind === 'Fn').map(s => [s.name, s])), names = new Set();
      (function walk(x) {
        if (!x || typeof x !== 'object') return;
        if (x.kind === 'Ident' && fns.has(x.name) && !names.has(x.name)) { names.add(x.name); walk(fns.get(x.name)); }
        for (const k in x) if (k !== 'module' && k !== 'rec' && k !== 'scope') walk(x[k]);
      })(n);
      return names;
    };
    for (const n of found) {
      const names = reached(n), keep = body.map((s, i) => (s.kind === 'Fn' && !names.has(s.name) ? null : piece(s, i))).filter(x => x != null);
      const prog = keep.join('\n') + `\nextern fn __sprout_ct(x: any)\nunsafe { __sprout_ct(${n.src}) }\n`;
      const ck = opts.ctCache && depth + '\u0000' + prog;
      if (ck && opts.ctCache.has(ck)) { const c = opts.ctCache.get(ck); if (c.error) errors.push(c.error); else { (function names(x) { if (!x || typeof x !== 'object') return; if (x.kind === 'Ident') (ast.comptimeUses = ast.comptimeUses || new Set()).add(x.name); for (const k in x) if (k !== 'module') names(x[k]); })(n.expr); for (const k of Object.keys(n)) delete n[k]; Object.assign(n, JSON.parse(c.lit)); } continue; }
      const r = compile(prog, { ...opts, wasm: false, checkOnly: false, comptimeDepth: depth, retHints: undefined, ctCache: undefined });
      if (r.errors.length) {
        const e = r.errors[0], m = /^nothing named '(\w+)'/.exec(e.message);
        if (m && new RegExp(`\\b${m[1]}\\b`).test(src)) errors.push(err(n, `comptime code can't use '${m[1]}': it only exists when the program runs`, 'comptime code can use functions, structs, imports, and lets that are known while compiling'));
        else errors.push(err(n, /^comptime/.test(e.message) ? e.message : `comptime code doesn't compile: ${e.message}`, e.hint));
        if (ck) opts.ctCache.set(ck, { error: errors[errors.length - 1] });
        continue;
      }
      const last = r.ast.body[r.ast.body.length - 1];
      const ty = last.kind === 'ExprStmt' && last.expr.body ? last.expr.body.stmts[0].expr.args[0].ty : null;
      let got = false, value, failed = null; const out = [];
      try {
        // comptime code can read files the way embed() does (but not write them)
        const enc = (d) => d == null ? null : typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d);
        const ctfs = { read: (p) => enc(opts.readFile ? opts.readFile(p) : null), write: () => {}, exists: (p) => !!(opts.readFile && opts.readFile(p) != null), open: () => null };
        const p = new Function('$out', '$host', '$fs', r.js)((s) => out.push(s), { __sprout_ct: (v) => { got = true; value = v; }, $tooLong() { throw (failed = new Error(`it ran for more than ${CT_STEPS / 1e6} million steps; is there a loop that never ends?`)); } }, ctfs);
        p.catch(() => {});
      } catch (e) { failed = e; }
      if (!got) { errors.push(err(n, failed ? `comptime code failed: ${failed.message || failed}` : `comptime code didn't finish while compiling`, 'comptime code runs in the compiler: it can call your functions, but not wait or read files')); if (ck) opts.ctCache.set(ck, { error: errors[errors.length - 1] }); continue; }
      const lit = toLiteral(value, ty, n);
      if (lit.error) { errors.push(err(n, lit.error, 'comptime can bake in numbers, text, bools, and arrays or structs of them')); if (ck) opts.ctCache.set(ck, { error: errors[errors.length - 1] }); continue; }
      (function names(x) { if (!x || typeof x !== 'object') return; if (x.kind === 'Ident') (ast.comptimeUses = ast.comptimeUses || new Set()).add(x.name); for (const k in x) if (k !== 'module') names(x[k]); })(n.expr);
      if (ck) opts.ctCache.set(ck, { lit: JSON.stringify(lit) });
      for (const k of Object.keys(n)) delete n[k];
      Object.assign(n, lit);
    }
    return errors;
  }
  const CT_STEPS = 50000000;   // loop turns + calls, the same as for a comptime { } block
  const litSrc = (e) => e.kind === 'Num' ? (e.isFloat && Number.isInteger(e.value) ? e.value.toFixed(1) : String(e.value)) : e.kind === 'Str' ? JSON.stringify(e.value)
    : e.kind === 'Bool' ? String(e.value) : e.kind === 'Unary' ? e.op + litSrc(e.e) : e.kind === 'Array' ? `[${e.items.map(litSrc).join(', ')}]`
    : e.kind === 'StructLit' ? `${V.fullName(e.name)} { ${e.fields.map(f => `${f.name}: ${litSrc(f.value)}`).join(', ')} }` : 'null';
  function toLiteral(v, ty, at) {
    const pos = { line: at.line, col: at.col };
    const k = ty && ty.k;
    if (typeof v === 'boolean') return { kind: 'Bool', value: v, ...pos };
    if (typeof v === 'string') return { kind: 'Str', value: v, ...pos };
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return { error: `comptime made ${v}, which can't be written as a literal` };
      const isFloat = k === 'float' || (k !== 'int' && !Number.isInteger(v));
      return v < 0 || Object.is(v, -0) ? { kind: 'Unary', op: '-', e: { kind: 'Num', value: -v, isFloat, ...pos }, ...pos } : { kind: 'Num', value: v, isFloat, ...pos };
    }
    if (Array.isArray(v)) {
      const items = v.map(x => toLiteral(x, ty && ty.k === 'arr' ? ty.of : null, at));
      const bad = items.find(x => x.error); if (bad) return bad;
      return { kind: 'Array', items, ...pos };
    }
    if (v && typeof v === 'object' && v.$s && v.$v !== undefined) {   // an enum value: Name.Case or Name.Case(...)
      const args = [];
      for (const key of Object.keys(v)) if (key[0] !== '$') { const f = toLiteral(v[key], null, at); if (f.error) return f; args.push(f); }
      const callee = { kind: 'Field', obj: { kind: 'Ident', name: v.$s, ...pos }, name: v.$v, ...pos };
      return args.length ? { kind: 'Call', callee, args, ...pos } : callee;
    }
    if (v && typeof v === 'object' && v.$s) {
      const st = ty && ty.k === 'struct' && ty.fields ? ty : null;
      const fields = [];
      for (const key of Object.keys(v)) if (key[0] !== '$') { const f = toLiteral(v[key], st ? (st.fields.find(x => x.name === key) || {}).type : null, at); if (f.error) return f; fields.push({ name: key, value: f }); }
      return { kind: 'StructLit', name: v.$s, fields, ...pos };
    }
    return { error: `comptime made a ${v instanceof Map ? 'map' : v instanceof Uint8Array ? 'bytes value' : typeof v}, which can't be baked into the program yet` };
  }
  const defaultHost = (out) => {
    const h = Object.create(null);
    for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === 'function') h[k] = Math[k];
    return Object.assign(h, V.pageHost(null, out));   // without a page, std/page prints its HTML
  };
  // An in-memory file system (used by the playground, and as the default host).
  function memoryFS(files = {}) {
    const enc = (d) => typeof d === 'string' ? new TextEncoder().encode(d) : d;
    const store = new Map(Object.entries(files).map(([k, v]) => [k, enc(v)]));
    return {
      store,
      read: (p) => store.has(p) ? store.get(p).slice() : null,   // a copy: changing it doesn't change the file
      write: (p, d) => { store.set(p, d); },
      exists: (p) => store.has(p),
      open: (p) => {
        if (!store.has(p)) return null;
        const data = store.get(p); let pos = 0;
        return { read: async (n) => { await Promise.resolve(); const c = data.subarray(pos, pos + n); pos += c.length; return c; }, close() {} };
      },
    };
  }
  async function run(src, { out = (s) => console.log(s), host = {}, fs = memoryFS(), readFile, modules, wasm, official, checkStd, wasmNoChunk, simd } = {}) {
    const r = compile(src, { readFile: readFile || ((p) => fs.read(p)), modules, wasm, official, checkStd, wasmNoChunk, simd });
    if (r.errors.length) return r;
    const fn = new Function('$out', '$host', '$fs', r.js);
    await fn(out, Object.assign(defaultHost(out), host), fs);
    return r;
  }
  // Embed Sprout in a host: compile, run the top level, and hand back the program's functions.
  //   const r = await Sprout.load(src, { official: true })
  //   if (!r.errors.length) r.fns.update(state, input, dt)   // typed ones run as WebAssembly
  // A function that fails throws r.FAIL. Struct values are plain objects ({ $s: 'Name', ...fields }),
  // arrays are arrays. Call load again with edited source and swap in the new r.fns: hot reload.
  async function load(src, { out = (s) => console.log(s), host = {}, fs = memoryFS(), readFile, modules, wasm, official, simd } = {}) {
    const r = compile(src, { readFile: readFile || ((p) => fs.read(p)), modules, wasm, official, simd, exports: true });
    if (r.errors.length) return r;
    let ex = null;
    const fn = new Function('$out', '$host', '$fs', r.js);
    await fn(out, Object.assign(defaultHost(out), host, { $exports: (x) => { ex = x; } }), fs);
    r.fns = ex.fns; r.FAIL = ex.fail; r.wasmStats = ex.stats;
    return r;
  }
  // Like load, but lists and structs stay in WebAssembly memory between calls (src/live.js): for state
  // that lives on, such as a world stepped every frame. Doesn't run the file's top level.
  //   const p = await Sprout.open(src); const w = p.fns.make(1000); p.fns.step(w, dt); w.positions.view()
  async function open(src, { out = (s) => console.log(s), host = {}, readFile = () => null, modules, official, simd, slack } = {}) {
    const r = compile(src, { readFile, modules, official, simd, wasm: 'always', exports: true });
    if (r.errors.length) return r;
    return Object.assign(await new Function('$out', '$host', '$fs', V.liveJS(r.ast, { slack }))(out, Object.assign(defaultHost(out), host), memoryFS()), { errors: [] });
  }
  // The same as a JavaScript module for a web page, with no compiler in it: { errors, text, skipped, fns }. fns: the names of all functions that are in it, those of modules too.
  function webModule(src, { name = 'main.spr', ...opts } = {}) {
    const r = compile(src, { ...opts, wasm: 'always', exports: true });
    return r.errors.length ? { errors: r.errors } : { errors: [], text: V.webText(r.ast, name), skipped: (r.ast.wasm.skipped || []).filter((s) => r.ast.body.some((f) => f.kind === 'Fn' && f.name === s.name)), fns: r.ast.wasm.fns };
  }
  // One HTML file with the program in it, for one that uses std/page: { errors, text }.
  // preview: for showing it in a frame inside another page, as the playground does (see V.pageText).
  function webPage(src, { title = 'Sprout', preview = null, ...opts } = {}) {
    const r = compile(src, { ...opts, forWeb: true, steps: preview ? 10000 : 0 });
    return r.errors.length ? { errors: r.errors } : { errors: [], text: V.pageText(V.shrink(r.js, (r.wasm && r.wasm.imports) || []), title, preview) };
  }
  // Format an error against the right source: the user's file or the std module it came from.
  function report(src, e, file = 'main.spr', modules = {}) {
    if (e.file && modules[e.file]) return V.formatError(modules[e.file], e, (V.OFFICIAL || {})[e.file] ? `packages/${e.file}/src/lib.spr` : `${e.file}.spr`);
    if (e.file && (V.STDLIB || {})[e.file]) return V.formatError(V.STDLIB[e.file], e, `std/${e.file}.spr`);
    if (e.file && (V.OFFICIAL || {})[e.file]) return V.formatError(V.OFFICIAL[e.file].source, e, `packages/${e.file}/src/lib.spr`);
    if (e.file) return V.formatError('', e, `${e.file}.spr`);
    return V.formatError(src, e, file);
  }
  V.report = report;
  V.compile = compile; V.run = run; V.load = load; V.open = open; V.webModule = webModule; V.webPage = webPage; V.memoryFS = memoryFS; V.version = '0.7.0';
})(globalThis.Sprout = globalThis.Sprout || {});
