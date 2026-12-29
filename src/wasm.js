
// Sprout -> WebAssembly, emitted directly (no clang, no LLVM): Sprout's "mixed mode".
// Typed functions are compiled to one wasm module when the program starts. The JS backend keeps
// running everything else and calls the compiled versions, so hot loops run as machine code in any
// browser or in Node.
//
// What compiles: int / float / bool values; structs whose fields are those (nested structs too);
// arrays of any of these, inside each other too (but not a struct that can hold itself). Inside WebAssembly:
//  - int is i64, float f64, bool i32. A struct is one local per field, never boxed.
//  - An array lives in linear memory: a 16-byte header {len, cap, data} and 8 bytes per field.
//    When JavaScript calls in, the wrapper copies its array arguments in, and copies them back if
//    the function changed them. If the call fails or bails out, nothing is copied back, which is
//    exactly Sprout's rollback.
//  - Bytes are {length, whose they are, where they begin}, with the bytes behind it. A slice has such a header of its own, and shows
//    the bytes of the one it was cut out of.
//  - An array inside a struct or another array is a pointer. One that JavaScript shares between two
//    places is copied once, so it is still shared inside, and comes back as the same array.
//  - Failure handled inside WebAssembly ('or', 'if', 'try') rolls back too: locals are restored
//    from copies, and memory writes go to an undo log while a failure context is live: one by one, or
//    a whole array at once, which then needs no more notes until another context begins (NOTED).
//  - A function whose failure is handled by compiled code ("soft") sets G_FAIL and returns zeros; each
//    call to it checks the flag. Any other failure is thrown to JavaScript.
//
// Results must match the JS backend exactly, because the same program may run either way:
//  - JavaScript keeps ints in doubles, exact up to 2^53; when an int would leave that range the
//    call bails out and runs again on JavaScript (compiled functions have no outside effects);
//  - int '/' truncates and fails on zero; '&' '|' '^' '<<' '>>' work on 32-bit ints;
//  - sin, pow, round and friends call JavaScript's Math, so they give identical results.
// A function outside the subset simply stays on JavaScript; `skipped` says why.
(function (V) {
  const V128 = 0x7b, LANES = 8;
  let simd = null;       // does this device run vector instructions? (every browser since 2023)
  const hasSimd = () => (simd === null ? (simd = typeof WebAssembly !== 'undefined' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))) : simd);
  const F64 = 0x7c, I32 = 0x7f, I64 = 0x7e, EXT = 0x6f, EMPTY = 0x40, SAFE = 2 ** 53 - 1;       // (SAFE: JavaScript holds every int up to here exactly, and keeps larger ones as BigInts)
  const IMPORTS = [ // [name, params, result]
    ['fail', [], null], ['bail', [], null], ['fmod', [F64, F64], F64], ['round', [F64], F64],
    ['sin', [F64], F64], ['cos', [F64], F64], ['tan', [F64], F64], ['atan2', [F64, F64], F64],
    ['pow', [F64, F64], F64], ['exp', [F64], F64], ['log', [F64], F64], ['now', [], F64], ['random', [], F64],
    // strings and maps stay JavaScript values (externref); these do to them exactly what the JS backend does.
    // A failing one returns null (for a string) or sets a flag that `bad` reads (for a number).
    ['sconst', [I32], EXT], ['scat', [EXT, EXT], EXT], ['sfrom_n', [F64], EXT], ['sfrom_b', [I32], EXT], ['sshowf', [F64], EXT],
    ['slen', [EXT], F64], ['sat', [EXT, F64], EXT], ['seq', [EXT, EXT], I32], ['scmp', [EXT, EXT], I32],
    ['s_trim', [EXT], EXT], ['s_lower', [EXT], EXT], ['s_upper', [EXT], EXT], ['s_replace', [EXT, EXT, EXT], EXT],
    ['s_starts', [EXT, EXT], I32], ['s_ends', [EXT, EXT], I32], ['s_repeat', [EXT, F64], EXT], ['s_char', [F64], EXT],
    ['s_code', [EXT], F64], ['s_find', [EXT, EXT], F64], ['s_toint', [EXT], F64], ['s_tofloat', [EXT], F64], ['s_slice', [EXT, F64, F64], EXT],
    ['bad', [], I32],
    ['m_new', [], EXT], ['m_getn', [EXT, EXT], F64], ['m_getb', [EXT, EXT], I32], ['m_gets', [EXT, EXT], EXT],
    ['m_setn', [EXT, EXT, F64], null], ['m_setb', [EXT, EXT, I32], null], ['m_sets', [EXT, EXT, EXT], null],
    ['m_has', [EXT, EXT], I32], ['m_del', [EXT, EXT], null], ['m_len', [EXT], F64],
    ['sort', [I32, I32, I32], null],   // (data, length, kind: 0 int, 1 float, 2 bool)
    ['full', [I32, I32], I32],   // the undo log ends here and is full, and what lies from there on is new since the innermost context began: make room, and say where it now ends
    ['tx_enter', [], F64], ['tx_ok', [], null], ['tx_undo', [F64], null],
    // the same for text in memory (see text.js), where compiled code doesn't do it itself: 0 for a failure
    ['x_str', [F64], I32], ['x_showf', [F64], I32], ['x_lower', [I32], I32], ['x_upper', [I32], I32], ['x_replace', [I32, I32, I32], I32],
    ['x_char', [F64], I32], ['x_toint', [I32], F64], ['x_tofloat', [I32], F64], ['x_text', [I32, I32], I32],
  ];
  const IMP = Object.fromEntries(IMPORTS.map((x, i) => [x[0], i]));
  const MATH1 = { sqrt: 0x9f, abs: 0x99, floor: 0x9c };
  const WRAP = { wrap_add: '+', wrap_sub: '-', wrap_mul: '*' };
  const CALLS = new Set(['sqrt', 'abs', 'floor', 'round', 'sin', 'cos', 'tan', 'atan2', 'pow', 'exp', 'log', 'min', 'max', 'int', 'float', 'now', 'random', 'wrap_add', 'wrap_sub', 'wrap_mul']);
  // string and map builtins: [argument kinds ('s' str, 'n' number, 'm' map), result ('s', 'n' int, 'f' float, 'b' bool, '' none), import, fails]
  const SCALLS = {
    trim: ['s', 's', 's_trim'], lower: ['s', 's', 's_lower'], upper: ['s', 's', 's_upper'], replace: ['sss', 's', 's_replace'],
    starts_with: ['ss', 'b', 's_starts'], ends_with: ['ss', 'b', 's_ends'], repeat: ['sn', 's', 's_repeat'], char: ['n', 's', 's_char'],
    code: ['s', 'n', 's_code', true], find: ['ss', 'n', 's_find', true], to_int: ['s', 'n', 's_toint', true], to_float: ['s', 'f', 's_tofloat', true],
    has: ['ms', 'b', 'm_has'], remove: ['ms', '', 'm_del'], dict: ['', 'm', 'm_new'],
  };
  // The same for text in memory, by functions in text.js. A name that starts with x_ is an import: what JavaScript does with a text that the function in
  // text.js leaves to it (an empty text to replace, letters that aren't in ASCII to make small or large, a number that isn't just a few digits).
  const TCALLS = {
    trim: ['s', 's', 'ttrim'], lower: ['s', 's', 'tcase', false, 'x_lower'], upper: ['s', 's', 'tcase', false, 'x_upper'], replace: ['sss', 's', 'treplace', false, 'x_replace'], repeat: ['si', 's', 'trepeat'],
    split: ['ss', 'a', 'tsplit'], join: ['as', 's', 'tjoin'], to_int: ['s', 'n', 'ttoint', true, 'x_toint'], to_float: ['s', 'f', 'ttofloat', true, 'x_tofloat'],
    starts_with: ['ss', 'b', 'tstarts'], ends_with: ['ss', 'b', 'tends'], char: ['i', 's', 'tchar'], code: ['s', 'n', 'tcode', true], find: ['ss', 'n', 'tfind', true],
    has: ['ms', 'b', 'mfind'], remove: ['ms', '', 'mdel'], dict: ['', 'm', 'mnew'], keys: ['m', 'a', 'mlist'], values: ['m', 'a', 'mlist'],
  };
  // Memory: [0, LOG0) mostly unused, [LOG0, LOG_END) the undo log (16 bytes an entry), then the places apart that longer.js speaks of, if the program needs any, the text in the program, and the heap.
  // VIEWS: the headers of the lists that `$room` gives. There are never two such loops under way at once.
  const VIEWS = 64, LOG0 = VIEWS + 16 * V.AHEAD.lists, LOG_END = LOG0 + 16 * 65536, HEAP0 = LOG_END;
  // In the unused part: where the log starts and ends (it moves when it grows), and where the innermost
  // failure context that writes memory began in it.
  const LOG_AT = 16, LOG_TO = 20, LOG_MARK = 24, LOG_MAX = 2 ** 27;
  // G_KEEP: the oldest place an address was stored in since the innermost loop round began that gives memory back.
  const HELD = 28, HELD_LEN = 32;   // a stretch of memory the innermost context has recorded in full: writes there need no log
  // A whole array is recorded as a block: an entry of kind BLOCK (address, kind, bytes), the bytes, rounded up to 16,
  // and the same entry again, so that it can be read from either end. LOG_NEED: how much room a block wants.
  const LOG_NEED = 36, BLOCK = 3;
  // G_NEW: where the heap ended when the innermost failure context that writes memory began (0 outside one).
  // A call only ever adds memory, so whatever lies past it is new: undoing needn't put it back.
  // A list's header is { length, room, where its elements are, NOTED }. When all of a list is remembered, NOTED is how many times that has
  // happened to any list by then (G_CLOCK), and otherwise less than 0: how many notes there are about it. G_SINCE: G_CLOCK + 1 as it was when
  // the innermost failure context began. So a list with NOTED >= G_SINCE has been remembered since then, and what's written to it needs no note.
  const G_HEAP = 0, G_D = 1, G_LOG = 2, G_FAIL = 3, G_NEW = 4, G_KEEP = 5, G_SINCE = 6, G_CLOCK = 7, FIXED_GLOBALS = 8;   // then one for each loop that looks for a place in a list
  const NOTED = 12, NOTES_LEAST = 8, NOTES_WORTH = 5, NOTES_MOST = 2 ** 26, WHOLE_MOST = 2 ** 25;      // so many notes about a list, and one for every 2^NOTES_WORTH bytes in it: then it's remembered whole

  // A call in emitted code, and a block of type k (TYPE + k), before functions and types have their final numbers: `pack` leaves
  // out those nobody uses.
  const callTo = (fi) => -1 - fi, TYPE = 2 ** 20;

  // ---- binary encoding helpers ----
  const uleb = (n) => { const o = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; o.push(b); } while (n); return o; };
  const sleb = (n) => { const o = []; for (;;) { const b = n & 0x7f; n >>= 7; if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) { o.push(b); return o; } o.push(b | 0x80); } };
  const sleb64 = (v) => { let n = BigInt(v); const o = []; for (;;) { const b = Number(n & 0x7fn); n >>= 7n; if ((n === 0n && !(b & 0x40)) || (n === -1n && (b & 0x40))) { o.push(b); return o; } o.push(b | 0x80); } };
  const tooBig = (e) => e.kind === 'Num' && !e.isFloat && !Number.isSafeInteger(e.value);   // an int literal that rounds in JavaScript's numbers
  const f64 = (x) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, x, true); return [...b]; };
  const str = (s) => { const b = [...new TextEncoder().encode(s)]; return [...uleb(b.length), ...b]; };
  const vec = (items) => [...uleb(items.length), ...items.flat()];
  const section = (id, body) => [id, ...uleb(body.length), ...body];

  // The function a call goes to: a plain name, or `module.fn` (a module function).
  const crec = (c) => c.kind === 'Ident' ? c.rec : c.kind === 'Field' && c.modRec ? c.modRec : null;

  class Skip extends Error { constructor(msg, n) { super(msg); this.line = n && n.line; } }

  // ---- types ----
  const SCALAR = { int: I64, float: F64, bool: I32 };
  const sc = (t) => !!t && SCALAR[t.k] !== undefined;
  // a string, or a map whose values are numbers, bools or strings: a JavaScript value inside WebAssembly
  const isRef = (t) => !!t && (t.k === 'str' || (t.k === 'map' && !!t.of && (sc(t.of) || t.of.k === 'str')));
  const LEAF = { ...SCALAR, arr: I32, str: I32, box: I32, bytes: I32 };   // what a struct flattens to: an array in one is a pointer, and so is an enum that holds itself
  const ADDRESS = new Set(['arr', 'str', 'box', 'bytes']), isBytes = (t) => !!t && t.k === 'bytes';
  const wt = (t) => t && SCALAR[t.k] !== undefined ? SCALAR[t.k] : null;
  const vt = (t) => !t ? null : (t.k === 'int' || t.k === 'float') ? F64 : t.k === 'bool' ? I32 : null; // kept for callers

  // text: strings lie in memory (as addresses), so lists and structs can hold them; otherwise they're JavaScript's.
  function makeTypes(prog, text) {
    // structs live in one namespace: this file's and its modules' (the checker collects them all)
    const decls = prog.structs ? new Map(prog.structs) : new Map(prog.body.filter(s => s.kind === 'Struct').map(s => [s.name, s]));
    const edecls = prog.enums ? new Map(prog.enums) : new Map();
    const cache = new Map(), isText = (t) => !!text && !!t && t.k === 'str';
    // An enum that can hold itself (a tree, a linked list) has no fixed size. Each value of one lies in memory by itself, and never changes
    // there; what's kept is its address, or the number of its case if that has no fields: smaller than any address. Only where text lies in
    // memory too: elsewhere nobody gives memory back that's no longer needed.
    const boxed = new Set(), boxes = new Map();
    const isMap = (t) => !!text && !!t && t.k === 'map' && !!t.of && (sc(t.of) || t.of.k === 'str');   // only for a variable of the function that makes it
    // A struct's fields flattened to scalars: [{path: ['p', 'x'], k: 'float'}, ...]
    // An enum: its case number ('#'), then every case's fields one after another ('#1' = case 1).
    const fieldLeaves = (f, out, seen, pre) => {
      if (sc(f.type) || isText(f.type) || isBytes(f.type)) { out.push({ path: [...pre, f.name], k: f.type.k }); return true; }
      if (f.type && f.type.k === 'arr' && holds(f.type.of, seen)) { out.push({ path: [...pre, f.name], k: 'arr', t: f.type }); return true; }
      if (f.type && (f.type.k === 'struct' || f.type.k === 'enum')) {
        const sub = leaves(f.type.name, seen);
        if (!sub) return false;
        sub.forEach(l => out.push({ path: [...pre, f.name, ...l.path], k: l.k, t: l.t }));
        return true;
      }
      return false;
    };
    const holds = (t, seen) => !!t && (sc(t) || isText(t) || isBytes(t) || (t.k === 'arr' ? holds(t.of, seen) : (t.k === 'struct' || t.k === 'enum') && !!leaves(t.name, seen)));   // can an array hold these?
    const leaves = (name, seen = new Set()) => {
      if (cache.has(name)) return cache.get(name);
      if (boxed.has(name)) return [{ path: [], k: 'box', t: { k: 'enum', name } }];
      const d = decls.get(name), en = edecls.get(name);
      let out = null;
      if ((d || en) && !seen.has(name)) {
        seen.add(name); out = [];
        if (d) { for (const f of d.fields) if (!fieldLeaves(f, out, seen, [])) { out = null; break; } }
        else {
          out.push({ path: ['#'], k: 'int' });
          en.variants.forEach((v, vi) => { if (out) for (const f of v.fields) if (!fieldLeaves(f, out, seen, ['#' + vi])) { out = null; break; } });
        }
        seen.delete(name);
      }
      cache.set(name, out);
      return out;
    };
    if (text) {
      const parts = (n) => (decls.has(n) ? decls.get(n).fields : edecls.has(n) ? edecls.get(n).variants.flatMap((v) => v.fields) : []).map((f) => f.type);
      for (const name of edecls.keys()) {
        const seen = new Set(), todo = [name];
        while (todo.length) for (let t of parts(todo.pop())) { while (t && t.k === 'arr') t = t.of; if (t && (t.k === 'struct' || t.k === 'enum') && !seen.has(t.name)) { seen.add(t.name); todo.push(t.name); } }
        if (seen.has(name)) boxed.add(name);
      }
      // one with something in it that has no place in memory isn't one either, and neither is what holds that
      for (let again = boxed.size > 0; again;) { again = false; for (const name of boxed) if (!parts(name).every((t) => fieldLeaves({ name: '', type: t }, [], new Set(), []))) { boxed.delete(name); again = true; } cache.clear(); }
    }
    // Where a case's fields lie in such a piece of memory: the number of the case (if more than one has fields), what takes 4 bytes, what takes 8.
    // What comes first is a small number, a bool or an address, all less than 65536 or even: anything else would look like a piece that has moved
    // (see tidy.js). There always is such a first thing: if only one case has fields, that's where the enum holds itself.
    const isBoxed = (t) => !!t && t.k === 'enum' && boxed.has(t.name);
    const boxCase = (name, vi) => {
      const key = name + '#' + vi; if (boxes.has(key)) return boxes.get(key);
      const vs = edecls.get(name).variants, fields = vs[vi].fields.map((f) => ({ f, leaves: flat(f.type).map((l) => ({ ...l })) })), all = fields.flatMap((f) => f.leaves), wide = (l) => l.k === 'int' || l.k === 'float';
      let at = vs.filter((v) => v.fields.length).length > 1 ? 4 : 0;
      for (const l of all) if (!wide(l)) { l.off = at; at += 4; }
      at = at + 7 & -8; for (const l of all) if (wide(l)) { l.off = at; at += 8; }
      const c = { fields, all, size: at }; boxes.set(key, c); return c;
    };
    const named = (t) => !!t && (t.k === 'struct' || t.k === 'enum') && !!leaves(t.name);
    const flat = (t) => sc(t) || isText(t) || isBytes(t) ? [{ path: [], k: t.k }] : named(t) ? leaves(t.name) : isArr(t) ? [{ path: [], k: 'arr', t }] : null;
    const holdsArr = (t) => (flat(t) || []).some(l => l.k === 'arr' || l.k === 'bytes');
    const holdsAddr = (t) => isMap(t) || (flat(t) || []).some(l => ADDRESS.has(l.k)), listInside = (t, seen = new Set()) => !!t && (t.k === 'arr' || isBytes(t) || (!!edecls.get(t.name) || !!decls.get(t.name)) && !seen.has(t.name) && (seen.add(t.name), (t.k === 'enum' ? edecls.get(t.name).variants.flatMap((v) => v.fields) : decls.get(t.name).fields).some((f) => listInside(f.type, seen)))), holdsBox = (t, seen = new Set()) => !!t && (t.k === 'arr' ? holdsBox(t.of, seen) : isBoxed(t) || ((t.k === 'struct' || t.k === 'enum') && !seen.has(t.name) && (seen.add(t.name), (leaves(t.name) || []).some((l) => l.k === 'box' || (l.k === 'arr' && holdsBox(l.t.of, seen))))));
    const holdsBytes = (t, seen = new Set()) => !!t && (isBytes(t) || (t.k === 'arr' ? holdsBytes(t.of, seen) : (t.k === 'struct' || t.k === 'enum') && !seen.has(t.name) && (seen.add(t.name), (t.k === 'enum' ? (edecls.get(t.name) || { variants: [] }).variants.flatMap((v) => v.fields) : (decls.get(t.name) || { fields: [] }).fields).some((f) => holdsBytes(f.type, seen)))));
    const deep = (t) => isArr(t) ? holdsAddr(t.of) : isText(t) || isBytes(t) || holdsArr(t) || (named(t) && holdsAddr(t));   // are there arrays below the top, or text?
    const isStruct = (t) => !!t && t.k === 'struct' && !!leaves(t.name);
    const isEnum = (t) => !!t && t.k === 'enum' && !!leaves(t.name);
    const isArr = (t) => !!t && t.k === 'arr' && !!t.of && (sc(t.of) || isText(t.of) || isBytes(t.of) || named(t.of) || isArr(t.of));
    const ok = (t) => sc(t) || named(t) || isArr(t) || isBytes(t) || (text ? isText(t) : isRef(t));
    const tys = (t) => !t || t.k === 'void' ? [] : sc(t) ? [wt(t)] : isRef(t) ? [text ? I32 : EXT] : named(t) ? leaves(t.name).map(l => LEAF[l.k]) : isArr(t) || isBytes(t) ? [I32] : null;
    // Does a value of this type hold an enum somewhere (so JavaScript can't read its leaves by path)?
    const hasEnum = (t, seen = new Set()) => !!t && (t.k === 'enum' || (t.k === 'struct' && !seen.has(t.name) && decls.has(t.name) && (seen.add(t.name), decls.get(t.name).fields.some(f => hasEnum(f.type, seen)))));
    // Where case vi's fields start among the enum's leaves, and how many leaves each field has.
    const caseRange = (name, vi) => {
      const en = edecls.get(name); let at = 1;
      for (let i = 0; i < vi; i++) for (const f of en.variants[i].fields) at += flat(f.type).length;
      return { start: at, fields: en.variants[vi].fields.map(f => ({ f, n: flat(f.type).length })) };
    };
    // A field's leaves inside its struct: [start, end) and the field's type.
    const fieldRange = (t, name) => {
      const ls = leaves(t.name), d = decls.get(t.name);
      const start = ls.findIndex(l => l.path[0] === name);
      const f = d.fields.find(f => f.name === name);
      return [start, start + flat(f.type).length, f.type];
    };
    // An inout struct is copied in and out here, but is the very same struct on JavaScript. That shows
    // when it can be reached another way too. within: every place a struct of type s can be inside t
    // (or t itself), without going through an array. sharers: the array element types reachable from t
    // that can hold an s.
    const within = (t, s, path = '') => t.k !== 'struct' ? [] : t.name === s.name ? [path] : decls.get(t.name).fields.flatMap(f => within(f.type, s, `${path}.${f.name}`));
    const sharers = (t, s, seen = new Set()) => !t ? [] : t.k === 'arr' ? [...(within(t.of, s).length ? [t.of] : []), ...sharers(t.of, s, seen)]
      : (t.k !== 'struct' && t.k !== 'enum') || seen.has(t.name) ? [] : (seen.add(t.name), t.k === 'struct' ? decls.get(t.name).fields.flatMap(f => sharers(f.type, s, seen)) : edecls.get(t.name).variants.flatMap(v => v.fields.flatMap(f => sharers(f.type, s, seen))));
    const anyBytes = (f) => holdsBytes(f.sig.ret) || f.params.some((p) => holdsBytes(p.type));
    return { text: !!text, isText, isMap, isBoxed, holdsBox, holdsBytes, anyBytes, listInside, boxCase, holdsAddr, within, sharers, holdsArr, deep, leaves, flat, isStruct, isEnum, named, isArr, ok, tys, fieldRange, decls, edecls, hasEnum, caseRange };
  }

  V.holdsItself = 'it takes or gives back an enum that can hold itself, which only functions inside WebAssembly can hand to each other';
  function genWasm(prog, opts = {}) {
    // Two ways to keep strings: in memory (M), or as JavaScript values (J). A function that hands maps in or
    // out needs J; lists and structs with strings in them need M. Functions without strings are the same in both.
    const M = opts.text === false ? null : makeTypes(prog, true), J = makeTypes(prog, false), inMemory = new Set(), TOf = (f) => inMemory.has(f) ? M : J;
    if (M) { M.layouts = J.layouts = new Map(); M.deepKeys = J.deepKeys = new Map(); }
    // This file's functions, then the module functions it can reach (imports of imports too).
    const fns = prog.body.filter(s => s.kind === 'Fn');
    const mods = new Set();
    (function imports(body) {
      for (const s of body) if (s.kind === 'Import' && s.module && !mods.has(s.module)) {
        mods.add(s.module); imports(s.module.body);
        for (const x of s.module.body) if (x.kind === 'Fn' && x.rec && x.rec.reachable) fns.push(x);
      }
    })(prog.body);
    // Top-level `let NAME = <number or bool>`: a constant, so compiled code can use it.
    let changed = null; for (const body of [prog.body, ...[...mods].map(m => m.body)]) for (const s of body) {
      if (s.kind !== 'Let' || s.mut || !s.rec || !sc(s.rec.type)) continue;
      const neg = s.value && s.value.kind === 'Unary' && s.value.op === '-', v = neg ? s.value.e : s.value;
      if (v && (v.kind === 'Num' || (v.kind === 'Bool' && !neg)) && !tooBig(v) && !(changed ||= assigned(prog, mods)).has(s.rec)) s.rec.wasmConst = { value: neg ? -v.value : v.value };
    }
    const skipped = [];
    // 1. Which functions fit the subset on their own, and whom they call.
    const cand = new Map(), info = new Map(), ways = new Map(), stringy = (t) => !!t && (t.k === 'str' || t.k === 'map');
    const handsText = (f) => [f.sig.ret, ...f.params.map(p => p.type)].some(t => stringy(t) || (M && M.ok(t) && !J.ok(t)));
    const tryWay = (f, T) => {
        if (f.sig.effects.includes('suspends')) throw new Skip('it waits (<suspends>)', f);
        f.params.forEach(p => {
          if (!T.ok(p.type)) throw new Skip(`parameter '${p.name}' isn't a number, bool, struct of those or array of those`, f);
          if (p.inout && !T.isStruct(p.type)) throw new Skip(`inout parameter '${p.name}' isn't a struct`, f);
        });
        const rt = f.sig.ret;
        if (!(rt && (rt.k === 'void' || T.ok(rt)))) throw new Skip("it doesn't return a number, bool, struct, array or nothing", f);
        const calls = new Set(), facts = { mutates: false, maps: false, loops: 0, callLoops: [], refs: false, loopRef: 0, loopNum: 0, swaps: new Set(), held: [], makes: false, makesIn: false };      // makes: lists, makesIn: in a loop
        scan(f, T, calls, facts);
        return { calls, facts };
    };
    for (const f of fns) {
      const w = { M: null, J: null }, no = {};
      for (const [k, T] of [['M', M], ['J', J]]) if (T) try { w[k] = tryWay(f, T); } catch (e) { if (!(e instanceof Skip)) throw e; no[k] = e; }
      if (!w.M && !w.J) { const e = (!stringy(f.sig.ret) && !f.params.some(p => p.type && p.type.k === 'map') && no.M) || no.J; skipped.push({ name: f.name, line: e.line, reason: e.message }); continue; }
      ways.set(f, w); const plain = w.J && !w.J.facts.refs && !handsText(f) && ![...w.J.calls].some(handsText);
      if (w.M && !plain) inMemory.add(f);
    }
    // A function and one it passes strings to must keep them the same way.
    for (let changed = true; changed;) {
      changed = false;
      for (const [f, w] of ways) for (const g of w[inMemory.has(f) ? 'M' : 'J'].calls) {
        if (!ways.has(g) || !handsText(g) || inMemory.has(f) === inMemory.has(g)) continue;
        const x = inMemory.has(f) ? f : g; changed = true;
        if (ways.get(x).J) { inMemory.delete(x); if (x === f) break; continue; }
        ways.delete(f); skipped.push({ name: f.name, line: f.line, reason: `it passes strings to '${g.name}', which keeps them another way` }); break;
      }
    }
    // One without any text that makes lists in a loop, or calls one there that does: for its rounds to give back what they took, it has to be one of them too
    const anyText = inMemory.size > 0, makes = new Set([...ways].filter(([, w]) => (w.J || w.M).facts.makes).map(([f]) => f));
    for (let changed = true; changed;) { changed = false; for (const [f, w] of ways) if (!makes.has(f) && [...(w.J || w.M).calls].some((g) => makes.has(g))) { makes.add(f); changed = true; } }
    for (const [f, w] of ways) if (w.M && w.J && !w.J.facts.refs && !handsText(f) && (w.J.facts.makesIn || w.J.facts.callLoops.some(([g, k]) => k > 0 && makes.has(g)))) inMemory.add(f);
    for (const [f, w] of ways) { const x = w[inMemory.has(f) ? 'M' : 'J']; cand.set(f, x.calls); info.set(f, x.facts); }
    // Which structs each one replaces, directly or through calls. A `for &x in ps` whose element is
    // replaced meanwhile would find the new one there, not the one it holds: that stays on JavaScript.
    for (let changed = true; changed;) {
      changed = false;
      for (const [f, calls] of cand) for (const g of calls) if (cand.has(g)) for (const n of info.get(g).swaps) if (!info.get(f).swaps.has(n)) { info.get(f).swaps.add(n); changed = true; }
    }
    for (const [f] of [...cand]) for (const h of info.get(f).held) if (h.swaps.has(h.name) || h.calls.some(g => cand.has(g) && info.get(g).swaps.has(h.name))) {
      if (cand.delete(f)) skipped.push({ name: f.name, line: h.line, reason: "it replaces elements of an array while a 'for &' loop holds one" });
    }
    // 2. Drop functions that call one that stays on JavaScript, until nothing changes.
    for (let changed = true; changed;) {
      changed = false;
      for (const [f, calls] of cand) for (const g of calls) if (!cand.has(g)) {
        cand.delete(f); skipped.push({ name: f.name, line: f.line, reason: `it calls '${g.name}', which stays on JavaScript` }); changed = true; break;
      }
    }
    const list = [...cand.keys()];
    if (!list.length) return { bytes: null, fns: [], memory: [], skipped };
    // Who changes array memory, directly or through calls; how deeply each one loops.
    for (let changed = true; changed;) {
      changed = false;
      for (const f of list) if (!info.get(f).mutates && [...cand.get(f)].some(g => info.get(g).mutates)) { info.get(f).mutates = true; changed = true; }
      for (const f of list) if (!info.get(f).maps && [...cand.get(f)].some(g => info.get(g).maps)) { info.get(f).maps = true; changed = true; }
    }
    // Soft functions: those that can fail where compiled code handles it, and all that fail through them.
    const soft = new Set(), soften = (f) => {
      if (soft.has(f)) return;
      soft.add(f); info.get(f).callLoops.forEach(([g, , inCtx]) => { if (!inCtx && canFail(g)) soften(g); });
    };
    for (const f of list) info.get(f).callLoops.forEach(([g, , inCtx]) => { if (inCtx && canFail(g)) soften(g); });
    const depth = new Map();
    const loopDepth = (f, stack = new Set()) => {
      if (depth.has(f)) return depth.get(f);
      if (stack.has(f)) return 2;
      stack.add(f);
      const i = info.get(f);
      let d = i.loops;
      for (const [g, k] of i.callLoops) if (cand.has(g)) d = Math.max(d, k + loopDepth(g, stack));
      stack.delete(f); depth.set(f, d); return d;
    };
    list.forEach((f, i) => {
      // One that takes or gives back an enum that holds itself is only called by others here: JavaScript can't hand such a value over.
      f.wasmName = [f.sig.ret, ...f.params.map(p => p.type)].some(t => TOf(f).holdsBox(t)) ? null : `w${i}`;
      // Array arguments are copied in (and back out) on each call from JavaScript. A function that
      // loops makes up for that several times over (a single pass over 10,000 structs runs about 3x
      // faster, copies included); one that only touches an element or two doesn't, so it stays on JS.
      // A loop that mostly works on strings or maps runs faster on JavaScript's JIT, so JavaScript
      // calls the JS version; calls from other compiled functions still stay inside WebAssembly.
      const fi = info.get(f), textLoops = fi.loopRef > 0 && fi.loopNum < 2 * fi.loopRef;
      f.wasmEntry = (loopDepth(f) >= 1 && !textLoops) || !!opts.always;
      f.wasmAlways = !!opts.always; f.wasmTypes = TOf(f);
      f.wasmInfo = { mutates: info.get(f).mutates, maps: info.get(f).maps, soft: soft.has(f), swaps: info.get(f).swaps.size > 0 };
    });

    if (!list.some((f) => f.wasmName)) return { bytes: null, fns: [], memory: [], skipped: [...skipped, ...list.map((f) => ({ name: f.name, line: f.line, reason: V.holdsItself }))] };      // (nobody could call them)

    // 3. Encode.
    const types = [], takes = [], typeKey = new Map(), resultsOf = new Map();      // takes: the types of the parameters
    const typeOf = (params, results) => {
      const k = params.join(',') + '->' + results.join(',');
      if (!typeKey.has(k)) { resultsOf.set(types.length, results); typeKey.set(k, types.length); takes.push(params); types.push([0x60, ...vec(params.map(p => [p])), ...vec(results.map(r => [r]))]); }
      return typeKey.get(k);
    };
    // A struct is handed over field by field, and mostly the function looks at only a few of them: so only those go along. For each parameter: null (all of
    // it goes along), or a list that says of each number in it whether it's needed. Functions hand on what they were given, so this goes round until
    // nothing's new.
    const needed = new Map(list.map((f) => [f, f.params.map((p) => (opts.handAll || p.inout || p.byRef || !TOf(f).isStruct(p.type) ? null : TOf(f).tys(p.type).map(() => false)))]));
    const hands = [];      // [what a function was given, from which number of it on, what the one needs that it hands this on to]
    for (const f of list) {
      const T = TOf(f), mine = new Map(), given = needed.get(f); f.params.forEach((p, i) => { if (given[i]) mine.set(p.rec, given[i]); }); if (!mine.size) continue;
      const at = (e) => {      // a parameter, or a field of one: which of its numbers are that?
        if (e.kind === 'Ident') { const l = e.rec && mine.get(e.rec); return l ? { l, a: 0, b: l.length } : null; }
        if (e.kind !== 'Field' || e.modRec) return null; const o = at(e.obj); if (!o) return null; const [a, b] = T.fieldRange(e.obj.ty, e.name); return { l: o.l, a: o.a + a, b: o.a + b };
      };
      const walk = (n) => {
        if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; }
        const here = at(n); if (here) { here.l.fill(true, here.a, here.b); return; }
        const g = n.kind === 'Call' && !n.callee.builtin && (crec(n.callee) || {}).fn;
        if (g && needed.has(g)) { n.args.forEach((a, i) => { const x = at(a), only = x && needed.get(g)[i]; if (!x) walk(a); else if (only) hands.push([x.l, x.a, only]); else x.l.fill(true, x.a, x.b); }); return; }
        for (const k in n) if (!NOT_CODE.has(k)) walk(n[k]);
      };
      walk(f.requires); walk(f.ensures); walk(f.body);
    }
    for (let more = true; more;) { more = false; for (const [l, a, only] of hands) for (let i = 0; i < only.length; i++) if (only[i] && !l[a + i]) l[a + i] = more = true; }
    const needs = (f, i) => { const l = needed.get(f)[i]; return l && l.includes(false) ? l : null; };
    const sigOf = (f, all) => ({
      params: f.params.flatMap((p, i) => { const only = all ? null : needs(f, i), ts = TOf(f).tys(p.type); return only ? ts.filter((_, k) => only[k]) : ts; }),
      results: [...TOf(f).tys(f.sig.ret), ...f.params.filter(p => p.inout).flatMap(p => TOf(f).tys(p.type))],
    });
    const abi = (t) => t === I64 ? F64 : t;
    const n = list.length, base = IMPORTS.length;
    const index = new Map(list.map((f, i) => [f, base + i]));
    const H = {}; // helper functions, after the shims
    const HELPERS = ['alloc', 'room', 'least', 'tidyfrom', 'tidynext', 'tidymove', 'tidydone', 'grow', 'widen', 'ahead', 'added', 'newarr', 'newzero', 'refill', 'log64', 'log32', 'unwind', 'enter', 'chk', 'log8', 'note64', 'note8', 'notes8', 'logall', 'hold', 'top', 'guard', 'sortfit', 'sortback', 'sortrange', 'sorted', 'sortcount', 'sortdeal', 'sortnext', 'sortless', 'sortout', 'sortstarts', 'sortshare', 'sortints', 'sine', 'cosine', ...Object.keys(V.wasmText.TYPES)];
    HELPERS.forEach((h, i) => { H[h] = base + 2 * n + i; });
    const strs = new Map();
    const TEXT0 = HEAP0 + 8 * V.AHEAD.few * V.apart, texts = new Map(); let textEnd = TEXT0;   // the text in the program -> where it lies
    const textAt = (s) => { if (!texts.has(s)) { texts.set(s, { at: textEnd, bytes: V.wasmText.constant(s) }); textEnd += texts.get(s).bytes.length; } return texts.get(s).at; };
    // Numbers that loops need in both halves of a register lie there too, by their 64 bits. (Written in the code, V8 makes them anew in every round that may leave the loop before it
    // comes to them, in three steps each. A sine alone has 26)
    // Files that the program carries (`embed_bytes`) lie there as well, just as they are; what the function gives back is a copy.
    const files = new Map(), fileAt = (name, bytes) => { if (!files.has(name)) { files.set(name, textEnd); texts.set({}, { at: textEnd, bytes: [...bytes, ...Array(-bytes.length & 15).fill(0)] }); textEnd += bytes.length + 15 & ~15; } return files.get(name); };
    const numAt = (bits) => { if (!texts.has(bits)) { texts.set(bits, { at: textEnd, bytes: [...new Uint8Array(new BigInt64Array([bits]).buffer)] }); textEnd += 8; } return texts.get(bits).at; };
    // what's known about a function's code: places that are always there (places.js), and what a failure has to put back (undo.js)
    const known = new Map(), about = (g) => { if (!known.has(g)) known.set(g, { sure: (e) => V.places(prog, g).sure.has(e), maps: TOf(g).text }); return known.get(g); };
    const env = { TOf, about, back: V.takenBack(prog), deeds: V.callDeeds(about), R: V.ranges(prog), simd: opts.simd !== false && hasSimd(), anyText: inMemory.size > 0, textAt, numAt, fileAt, index, H, typeOf, sigOf, needs, strs, outlined: [], scans: 0, prog, outlinedBase: base + 2 * n + HELPERS.length };
    const helperTypes = {
      alloc: [[I32], [I32]], room: [[], []], least: [[I32], []], tidyfrom: [[I32], [I32]], tidynext: [[I32], [I32]], tidymove: [[I32, I32], [I32]], tidydone: [[], []], grow: [[I32, I32], [I32]], widen: [[I32, I32], []], ahead: [[I32, I32, I32, I32], [I32]], added: [[I32, I32, I32, I32], []], newarr: [[I32, I32], [I32]], newzero: [[I32, I32], [I32]], refill: [[I32, I32, I32], []], log64: [[I32], []], log32: [[I32], []],
      unwind: [[I32], []], enter: [[I32], []], chk: [[I32, I32], [I32]], log8: [[I32], []], note64: [[I32, I32, I32], []], note8: [[I32, I32, I32], []], notes8: [[I32, I32, I32], []], logall: [[I32, I32], []], hold: [[I32, I32], [I32]], top: [[], [I32]], guard: [[], []],
      sine: [[F64], [F64]], cosine: [[F64], [F64]], ...V.wasmText.TYPES,
      sortfit: [[I32, I32, I32, I64, I32], [I32]], sortback: [[I32, I32, I64], []], sortrange: [[I32, I32, I32], []], sorted: [[I32, I32], [I32]], sortcount: [[I32, I32, I32, I32, I32, I32], []], sortdeal: [[I32, I32, I32, I32, I32], []],
      sortnext: [[I32, I32, I32, I32, I32, I32, I32], []], sortless: [[I32, I32, I32, I32], []], sortout: [[I32, I32, I32, I32, I32, I64], []], sortstarts: [[I32, I32, I32, I32], []], sortshare: [[I32, I32, I32, I32, I32, I64, I32], []], sortints: [[I32, I32], [I32]],
    };
    // One that calls itself, and only fails where a place isn't in a list that it was handed: a test, and then a copy that can't fail (V.planFirm)
    const whole = (f) => {
      const o = { noChunk: !!opts.noChunk, noSimd: opts.simd === false }, { sure } = about(f), cant = (e) => ({ ...env.deeds(e), fails: false, dirty: false });
      const plan = V.planFirm(f, { sure, within: V.places(prog, f).within, placed: V.places(prog, f).placed, risks: (there, calls) => V.risks(f.body, { ...about(f), sure: (e) => sure(e) || there(e), calls: (e) => (calls.has(e) ? cant(e) : env.deeds(e)) }) });
      if (!plan) return body(f, env, o);
      const s = sigOf(f), copy = { ...plan, index: env.outlinedBase + env.outlined.length, type: typeOf(s.params, sent(s.results)) }; env.outlined.push(copy); env.firms = (env.firms || 0) + 1;
      copy.bytes = body(f, env, { ...o, firm: copy }); return body(f, env, { ...o, ask: copy });
    };
    const fbodies = [...list.map(whole), ...list.map(f => shim(f, env)), ...HELPERS.map(h => helper(h, env))];
    const sigs = [
      ...list.map(f => { const s = sigOf(f); return typeOf(s.params, sent(s.results)); }),
      ...list.map(f => { const s = sigOf(f, true); return typeOf(s.params.map(abi), s.results.map(abi)); }),
      ...HELPERS.map(h => typeOf(...helperTypes[h])),
      ...env.outlined.map(o => o.type),
    ];
    const bodies = [...fbodies, ...env.outlined.map(o => o.bytes)], slim = new Map(), thin = (fi) => { if (!slim.has(fi)) slim.set(fi, V.noSlim ? bodies[fi - base] : V.slim(bodies[fi - base], takes[sigs[fi - base]])); return slim.get(fi); };   // as V.slim makes them
    sigs.forEach((k, i) => { const r = resultsOf.get(k); if ((i < n || i >= 2 * n) && sent(r).some((t, j) => t !== r[j])) throw new Error('internal: a function gives back 32 bits over the stack'); });
    const heap0 = textEnd + 15 & ~15, data = [...texts.values()].flatMap(t => t.bytes);
    const globals = [[I32, 1, 0x41, ...sleb(heap0), 0x0b], [I32, 1, 0x41, 0, 0x0b], [I32, 1, 0x41, ...sleb(LOG0), 0x0b], [I32, 1, 0x41, 0, 0x0b], [I32, 1, 0x41, 0, 0x0b], [I32, 1, 0x41, 0, 0x0b], [I32, 1, 0x41, 1, 0x0b], [I32, 1, 0x41, 0, 0x0b], ...Array(env.scans).fill([I32, 1, 0x41, ...sleb(V.SCAN_MIXED), 0x0b])];
    const pages = Math.ceil((heap0 + 65536) / 65536);
    // The module with these functions exported ([name, number]), and with them only what they call and the types they have.
    const pack = (names) => {
      const used = new Set(), todo = names.map(([, fi]) => fi);
      while (todo.length) { const fi = todo.pop(); if (used.has(fi)) continue; used.add(fi); if (fi >= base) for (const b of thin(fi)) if (b < 0) todo.push(-1 - b); }
      const order = [...used].sort((a, b) => a - b), at = new Map(order.map((fi, i) => [fi, i]));
      const ins = order.filter(fi => fi < base), own = order.filter(fi => fi >= base);
      const num = (fi) => uleb(at.get(fi)), typeFor = (fi) => typeOf(IMPORTS[fi][1], IMPORTS[fi][2] ? [IMPORTS[fi][2]] : []);
      const has = new Map(), type = (k) => { if (!has.has(k)) has.set(k, has.size); return has.get(k); };
      const imports = ins.map(fi => [...str('m'), ...str(IMPORTS[fi][0]), 0x00, ...uleb(type(typeFor(fi)))]), kinds = own.map(fi => uleb(type(sigs[fi - base])));
      const code = own.map(fi => { const o = []; for (const b of thin(fi)) if (b < 0) o.push(0x10, ...num(-1 - b)); else if (b >= TYPE) o.push(...sleb(type(b - TYPE))); else o.push(b); return [...uleb(o.length), ...o]; });
      const bytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
        ...section(1, vec([...has.keys()].map((k) => types[k]))), ...section(2, vec(imports)), ...section(3, vec(kinds)),
        ...section(5, vec([[0x00, ...uleb(pages)]])), ...section(6, vec(globals)),
        ...section(7, vec([[...str('mem'), 0x02, 0], ...names.map(([nm, fi]) => [...str(nm), 0x00, ...num(fi)])])), ...section(10, vec(code)),
        ...(data.length ? section(11, vec([[0x00, 0x41, ...sleb(TEXT0), 0x0b, ...uleb(data.length), ...data]])) : [])]);
      return { bytes, imports: ins.map(fi => IMPORTS[fi][0]) };
    };
    const glue = ['enter', 'chk', 'alloc', 'top', 'guard', 'unwind', ...(anyText ? ['tnew', 'tflat'] : [])].map(h => [h, H[h]]), shims = list.map((f, i) => [f.wasmName, base + n + i]).filter(([nm]) => nm);
    const { bytes, imports } = pack([...shims, ...glue]);
    if (typeof WebAssembly !== 'undefined' && !WebAssembly.validate(bytes)) {
      let why = 'invalid module'; try { new WebAssembly.Module(bytes); } catch (e) { why = e.message; }
      throw new Error('internal: the WebAssembly module did not validate: ' + why);
    }
    return { bytes, imports, skipped, fns: list.map(f => f.name),
      only: (names) => pack([...shims, ...glue].filter(([nm]) => names.has(nm))),   // a smaller one: these exports and no others
      swaps: new Set(list.flatMap(f => [...info.get(f).swaps])), typesOf: TOf, types: J, strs: [...strs.keys()], base: heap0 === HEAP0 ? 0 : heap0, text: anyText ? inMemory.size : 0, memory: list.filter((f) => inMemory.has(f)).map((f) => f.name), growing: [...(env.growing || [])], hands: Object.fromEntries(list.map((f) => [f.name, f.params.map((p, i) => { const all = TOf(f).tys(p.type).length, only = needs(f, i); return only ? `${only.filter(Boolean).length} of ${all}` : all; })])), pairs: env.pairs || 0, rows: env.rows || 0, abreast: env.abreast || [], wide: env.wide || 0, stretches: env.stretches || 0, fast: env.fast || 0, turns: env.turns ? env.turns.size : 0, firms: env.firms || 0, words: list.reduce((n, f) => n + wordVars(f, env.R).size, 0), nests: env.nests || 0, small: env.small ? env.small.size : 0 };
  }

  // Which names are ever assigned to? (A `let` can't be, but check anyway: a constant must stay one.)
  function assigned(prog, mods) {
    const found = new Set(), AROUND = new Set(['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'checked', 'wasm', 'wasmTy']);
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === 'Assign' && n.target && n.target.kind === 'Ident') found.add(n.target.rec);
      for (const k in n) if (!AROUND.has(k)) walk(n[k]);
    };
    walk(prog.body); for (const m of mods) walk(m.body);
    return found;
  }

  // Contracts that weren't proven are checked as the code runs. A clause that doesn't hold (or reads
  // outside an array, or needs an int beyond the exact range) reruns the call on JavaScript, which
  // reports it, so a clause only has to be true here when it's true there.
  const live = (cs) => (cs || []).filter(c => !c.proven);
  const NOT_CODE = new Set(['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'resultRec']);
  // old(e), or len(old(xs)), which is old(len(xs)): the expression to work out at the start, or null
  const oldExpr = (e) => e.kind === 'Old' ? e.expr : e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Old' ? { ...e, args: [e.args[0].expr] } : null;
  const olds = (n, out = []) => {
    if (!n || typeof n !== 'object') return out;
    if (Array.isArray(n)) { n.forEach(x => olds(x, out)); return out; }
    if (n.kind && oldExpr(n)) { out.push(n); return out; }
    for (const k in n) if (!NOT_CODE.has(k)) olds(n[k], out);
    return out;
  };

  const canFail = (f) => f.sig.effects.includes('fails');

  // ---- 1. check that a function body stays inside the subset ----
  function scan(f, T, calls, facts) {
    const mine = (rec) => rec && rec.fnId === f.fnId && !rec.global, local = (rec) => mine(rec) && T.ok(rec.type);
    // a map in memory: a variable that only this function ever sees
    const mapVar = (e) => T.text && e.kind === 'Ident' && T.isMap(e.rec && e.rec.type) && mine(e.rec) && !f.params.some(p => p.rec === e.rec);
    const isDict = (v) => v && v.kind === 'Call' && v.callee.builtin && v.callee.name === 'dict';
    const textLeaves = (e) => (T.flat(e.ty) || []).some(l => l.k === 'str');
    let inCtx = 0, loop = 0;   // inside a failure context; loop nesting
    const ctx = (fn) => { inCtx++; try { fn(); } finally { inCtx--; } };
    const loops = (fn) => { loop++; facts.loops = Math.max(facts.loops, loop); try { fn(); } finally { loop--; } };
    // Putting a new struct where one was: on JavaScript, whoever holds the old one by reference keeps the
    // old one, but copying memory back changes it in place. So such functions run on JavaScript while a
    // reference to a struct of that type may be held there ($wa.held; see jsgen.js).
    const holding = [];   // the `for &x` loops around this point
    const swaps = (t) => {
      if (!t || t.k !== 'struct' || !T.decls.has(t.name)) return;
      facts.swaps.add(t.name); holding.forEach(h => h.swaps.add(t.name)); inner(t);
    };
    const inner = (t) => { if (t && t.k === 'struct' && T.decls.has(t.name)) T.decls.get(t.name).fields.forEach(x => swaps(x.type)); };
    const need = (t, what, n) => { if (!T.ok(t)) throw new Skip(`${what} isn't a number, bool, string, map, struct or array of those`, n); };
    const place = (e) => {   // something that can be written: a local, a field of one, an element
      if (e.kind === 'Ident') { if (!local(e.rec)) throw new Skip(`'${e.name}' isn't a local of this function`, e); return; }
      if (e.kind === 'Field') { if (e.modRec || !T.isStruct(e.obj.ty)) throw new Skip(`field '${e.name}' of something that isn't a struct`, e); place(e.obj); return; }
      if (e.kind === 'Index') { if (mapVar(e.obj)) { ex(e.idx); return; } if (e.obj.ty && e.obj.ty.k === 'map') { if (!isRef(e.obj.ty)) throw new Skip('a map of values that aren\'t numbers, bools or strings', e); facts.maps = true; } ex(e); return; }
      throw new Skip('a change to something that isn\'t a variable, field or element', e);
    };
    // an element of a list, or of bytes, that only this function can see: nobody else misses what was in it
    const alone = V.ownLists(f), itsOwn = (e) => { while (e.kind === 'Field') e = e.obj; return e.kind === 'Index' && e.obj.kind === 'Ident' && alone.has(e.obj.rec); }, changes = (l) => { if (!(l.kind === 'Ident' && alone.has(l.rec))) facts.mutates = true; };
    const rootIsMem = (e) => (e.kind === 'Index' && !(e.obj.ty && e.obj.ty.k === 'map')) || (e.kind === 'Ident' && e.rec.byRef) || (e.kind === 'Field' && rootIsMem(e.obj));
    // Work on strings and maps crosses into JavaScript for every step; arithmetic doesn't. The counts
    // inside loops decide whether a call from JavaScript should enter WebAssembly at all.
    const quants = new Set();   // names bound by the forall/exists being scanned
    const spec = (cs) => live(cs).forEach(c => ex(c.expr));
    const inJS = (e) => e.kind === 'Call' ? e.callee.name === 'str' && e.args[0].ty.k === 'float' : e.kind === 'Bin' && e.op === '+' && (e.l.ty.k === 'float' || e.r.ty.k === 'float');
    const made = () => { facts.makes = true; if (loop) facts.makesIn = true; };
    const refOp = () => { facts.refs = true; if (loop) facts.loopRef++; };
    // A built-in function that makes bytes, or looks into them: true if it's one that can be compiled
    const bytesFit = (e) => {
      const n = e.callee.name, a = e.args, first = a[0] && a[0].ty, int = (x) => { if (!x.ty || x.ty.k !== 'int') throw new Skip(`${n}() with a number that isn't an int`, x); };
      if (n === 'new_bytes') { int(a[0]); made(); }
      else if (n === 'embed_bytes') made();
      else if (n === 'bytes_from') { typed(a[0], { k: 'arr', of: { k: 'int' } }); const t = a[0].wasmTy || first; if (!T.isArr(t) || t.of.k !== 'int') throw new Skip('bytes_from() of something that isn\'t a list of ints', e); made(); }
      else if (n === 'f32_bytes' || n === 'f64_bytes') { if (!sc(first) || first.k === 'bool') throw new Skip(`${n}() of something that isn't a number`, e); made(); }
      else if (n === 'bytes_of') { if (!T.text || !T.isText(first)) throw new Skip('bytes_of() where strings stay on JavaScript', e); made(); }
      else if (!isBytes(first)) return false;
      else if (n === 'text') { if (!T.text) throw new Skip('text() where strings stay on JavaScript', e); }
      else if (V.FROM_BYTES.has(n)) int(a[1]);
      else if (n === 'copy_bytes') { if (!isBytes(a[2].ty)) throw new Skip('copy_bytes() from something that isn\'t bytes', e); int(a[1]); int(a[3]); int(a[4]); changes(a[0]); }
      else if (V.INTO_BYTES.has(n)) { int(a[1]); if (n === 'write_i32') int(a[2]); else if (!sc(a[2].ty) || a[2].ty.k === 'bool') throw new Skip(`${n}() of something that isn't a number`, e); changes(a[0]); }
      else if (n === 'slice') { int(a[1]); int(a[2]); made(); }
      else if (n === 'concat') { if (!isBytes(a[1].ty)) throw new Skip('concat() of bytes and something else', e); made(); }
      else if (n !== 'len') return false;
      a.forEach(ex); return true;
    };
    const ex = (e) => {
      const was = oldExpr(e);
      if (was) {   // worked out once, when the function starts
        if (!T.flat(e.ty) || T.holdsArr(e.ty)) throw new Skip('old() of something that isn\'t a number, bool or struct of those', e);
        if (usesAny(was, new Set([...quants, f.resultRec].filter(Boolean)))) throw new Skip("old() of something that isn't known when the function starts", e);
        ex(was); return;
      }
      if (loop && (e.kind === 'Bin' || e.kind === 'Unary' || e.kind === 'Field') && sc(e.ty)) facts.loopNum++;
      if ((e.kind === 'Str') || ((e.kind === 'Index' || e.kind === 'Bin') && ((e.obj && isRef(e.obj.ty)) || (e.l && (isRef(e.l.ty) || isRef(e.r.ty))))) || (e.kind === 'Call' && e.callee.builtin && (SCALLS[e.callee.name] || e.args.some(a => isRef(a.ty))))) { if (!T.text) refOp(); else if (loop && !inJS(e)) facts.loopNum++; else if (loop) facts.loopRef++; }
      switch (e.kind) {
        case 'Num': if (tooBig(e)) throw new Skip(`${e.raw || e.value} is too large to be exact in WebAssembly`, e); return;
        case 'Bool': case 'Str': return;
        case 'Ident':
          if (e.constPI || (e.rec && e.rec.wasmConst)) return;
          if (!local(e.rec)) throw new Skip(`'${e.name}' isn't a local of this function`, e); return;
        case 'Unary': if (!sc(e.ty)) throw new Skip(`'${e.op}' on a value that isn't a number or bool`, e); ex(e.e); return;
        case 'Bin':
          if ((e.op === '==' || e.op === '!=') && T.named(e.l.ty) && T.named(e.r.ty) && e.l.ty.name === e.r.ty.name) {
            if (T.holdsArr(e.l.ty) || T.listInside(e.l.ty)) throw new Skip(`'${e.op}' on ${e.l.ty.k}s that hold arrays`, e);
            ex(e.l); ex(e.r); return; }
          if (e.l.ty && e.r.ty && (e.l.ty.k === 'str' || e.r.ty.k === 'str')) {
            const other = (t) => t.k === 'str' || sc(t);
            if (e.op === '+' && other(e.l.ty) && other(e.r.ty)) { ex(e.l); ex(e.r); return; }
            if (['==', '!=', '<', '<=', '>', '>='].includes(e.op) && e.l.ty.k === 'str' && e.r.ty.k === 'str') { ex(e.l); ex(e.r); return; }
            throw new Skip(`'${e.op}' on a string and something else`, e);
          }
          if (['==', '!='].includes(e.op) && (e.l.ty.k === 'bool') !== (e.r.ty.k === 'bool')) throw new Skip(`'${e.op}' on a bool and a number`, e);
          if (e.dyndiv || !sc(e.l.ty) || !sc(e.r.ty)) throw new Skip(`'${e.op}' on values that aren't typed numbers or bools`, e);
          ex(e.l); ex(e.r); return;
        case 'Field':
          if (e.modRec) throw new Skip(`'${e.name}' from a module`, e);
          if (!T.isStruct(e.obj.ty)) throw new Skip(`field '${e.name}' of something that isn't a struct of numbers`, e);
          ex(e.obj); return;
        case 'Index':
          if (e.obj.ty && e.obj.ty.k === 'str' && e.idx.ty && e.idx.ty.k === 'int') { ex(e.obj); ex(e.idx); return; }
          if (mapVar(e.obj) && e.idx.ty && e.idx.ty.k === 'str') { ex(e.idx); return; }
          if (!T.text && isRef(e.obj.ty) && e.obj.ty.k === 'map' && e.idx.ty && e.idx.ty.k === 'str') { ex(e.obj); ex(e.idx); return; }
          if (!T.isArr(e.obj.ty) && !isBytes(e.obj.ty)) throw new Skip("indexing something that isn't an array of numbers, bools or structs", e);
          if (!e.idx.ty || e.idx.ty.k !== 'int') throw new Skip('an index that isn\'t an int', e);
          ex(e.obj); ex(e.idx); return;
        case 'StructLit':
          if (!T.isStruct(e.ty)) throw new Skip(`struct ${e.name} has fields that aren't numbers, bools or structs`, e);
          e.fields.forEach(fl => { typed(fl.value, T.decls.get(e.name).fields.find(x => x.name === fl.name).type); ex(fl.value); }); return;
        case 'Comptime': throw new Skip('comptime code', e);
        case 'EnumLit':
          if (!T.isEnum(e.ty)) throw new Skip(`enum ${e.en} has fields that aren't numbers, bools, structs or enums`, e);
          e.args.forEach((a, i) => { typed(a, T.edecls.get(e.en).variants[e.idx].fields[i].type); ex(a); }); return;
        case 'Match':
          if (!T.isEnum(e.subj.ty)) throw new Skip('a match on something that isn\'t an enum of numbers, bools or structs', e);
          if (e.ty && e.ty.k !== 'void' && !T.ok(e.ty)) throw new Skip("a 'match' whose value isn't a number, bool, struct or array", e);
          ex(e.subj);
          e.arms.forEach(a => { if (a.body.kind === 'Block') blk(a.body); else ex(a.body); });
          return;
        case 'Array':
          if (!T.isArr(e.wasmTy || e.ty)) throw new Skip('an array literal whose type is not known', e);
          e.items.forEach(x => typed(x, (e.wasmTy || e.ty).of));
          made(); e.items.forEach(ex); return;
        case 'Call': {
          const c = e.callee;
          if (c.kind !== 'Ident' && !(c.kind === 'Field' && c.modRec)) throw new Skip('a call through a value', e);
          if (c.builtin) {
            const a = e.args;
            if (bytesFit(e)) return;
            if (c.name === 'len') { if (mapVar(a[0])) return; if (!T.isArr(a[0].ty) && !(T.text ? T.isText(a[0].ty) : isRef(a[0].ty))) throw new Skip('len() of something that isn\'t an array, string or map', e); ex(a[0]); return; }
            if (c.name === 'str' && a[0] && (sc(a[0].ty) || (a[0].ty && a[0].ty.k === 'str'))) { ex(a[0]); return; }
            if (c.name === 'slice' && a[0] && a[0].ty && a[0].ty.k === 'str') { a.forEach(x => { if (x !== a[0] && (T.text ? !x.ty || x.ty.k !== 'int' : !sc(x.ty))) throw new Skip('slice() bounds that aren\'t numbers', x); ex(x); }); return; }
            if (c.name === 'concat' && a.every(x => x.ty && x.ty.k === 'str')) { a.forEach(ex); return; }
            if (T.text && TCALLS[c.name]) {
              const [kinds, res] = TCALLS[c.name];
              if (c.name === 'dict') throw new Skip('a map that isn\'t made for a variable', e);   // (one that is, `Let` below takes)
              a.forEach((x, i) => {
                const k = kinds[i], t = x.ty;
                if (k === 'm' && mapVar(x)) return;
                if (!(k === 's' ? T.isText(t) : k === 'n' ? sc(t) && t.k !== 'bool' : k === 'i' ? t && t.k === 'int' : k === 'a' ? T.isArr(t) && T.isText(t.of) : false)) throw new Skip(`${c.name}() of a value that isn't the kind it takes here`, x);
                ex(x);
              });
              if (c.name === 'values' && a[0].ty.of.k === 'bool') throw new Skip('values() of a map of bools', e);
              if (res === 'a' && !T.isArr(e.wasmTy || e.ty)) throw new Skip(`${c.name}() whose type is not known`, e);
              return;
            }
            if (!T.text && SCALLS[c.name]) {
              const [kinds] = SCALLS[c.name];
              a.forEach((x, i) => {
                const k = kinds[i], t = x.ty;
                const okk = k === 's' ? t && t.k === 'str' : k === 'n' ? sc(t) && t.k !== 'bool' : k === 'm' ? isRef(t) && t.k === 'map' : false;
                if (!okk) throw new Skip(`${c.name}() of a value that isn't the kind it takes here`, x);
                ex(x);
              });
              if (c.name === 'remove') facts.maps = true;
              return;
            }
            if (c.name === '$room' || c.name === '$longer' || c.name === '$same') { if (!T.isArr(a[0].ty)) throw new Skip('a list of another kind', e); if (c.name !== '$same') changes(a[0]); a.forEach(ex); return; }
            if (c.name === 'push' || c.name === 'pop') {
              if (!T.isArr(a[0].ty)) throw new Skip(`${c.name}() on something that isn't an array of numbers or structs`, e);
              changes(a[0]); if (c.name === 'pop') swaps(a[0].ty.of); if (a[1]) typed(a[1], a[0].ty.of); a.forEach(ex); return;
            }
            if (c.name === 'sort') {
              if (!T.isArr(a[0].ty) || !(sc(a[0].ty.of) || T.isText(a[0].ty.of))) throw new Skip("sort() of something that isn't an array of numbers or bools", e);
              changes(a[0]); loops(() => ex(a[0])); return;
            }
            if (c.name === 'array') {
              if (!T.isArr(e.ty) || !a[0].ty || a[0].ty.k !== 'int') throw new Skip('array() of values that aren\'t numbers, bools or structs', e);
              made(); a.forEach(ex); return;
            }
            if (!CALLS.has(c.name)) throw new Skip(`${c.name}() isn't compiled yet`, e);
            a.forEach(x => { if (!sc(x.ty)) throw new Skip(`${c.name}() of a value that isn't a number`, x); ex(x); }); return;
          }
          const cr = crec(c);
          if (!cr || cr.kind !== 'fn' || !cr.fn || cr.fn.kind !== 'Fn') throw new Skip(`'${c.name}' is foreign or a value`, e);
          const g = cr.fn;
          calls.add(g); holding.forEach(h => h.calls.push(g)); facts.callLoops.push([g, loop, inCtx > 0]);
          e.args.forEach((a, i) => {
            if (a.kind === 'Ref') { place(a.e); if (rootIsMem(a.e) && !itsOwn(a.e)) facts.mutates = true; }
            else { typed(a, g.params[i].type); ex(a); }
          });
          // the same struct reached two ways would be two copies
          e.args.forEach((a, i) => {
            if (a.kind !== 'Ref') return;
            const s = g.params[i].type;
            if (rootIsMem(a.e)) { if (g.params.some((q, j) => j !== i && T.sharers(q.type, s).length)) throw new Skip(`'${c.name}' takes an array element by reference, and could reach it through an array as well`, e); return; }
            const path = (x) => x.kind === 'Field' ? [...path(x.obj), x.name] : [x.rec], mine = path(a.e);
            e.args.forEach((b, j) => { if (j < i && b.kind === 'Ref' && !rootIsMem(b.e)) { const other = path(b.e); if (mine.every((x, k) => k >= other.length || x === other[k])) throw new Skip(`'${c.name}' takes the same struct by reference twice`, e); } });
          });
          return;
        }
        case 'If':
          if (e.ty && e.ty.k !== 'void' && e.else && !T.ok(e.ty)) throw new Skip("an 'if' whose value isn't a number, bool, struct or array", e);
          if (e.bind) need(e.cond.ty, "'if let' value", e);
          if (e.bind || e.condFails) ctx(() => ex(e.cond)); else ex(e.cond);
          blk(e.then); if (e.else) blk(e.else); return;
        case 'Try':
          if (e.ty && e.ty.k !== 'void' && !T.ok(e.ty)) throw new Skip("a 'try' whose value isn't a number, bool, struct or array", e);
          ctx(() => blk(e.body)); blk(e.else); return;
        case 'Or': need(e.ty, "an 'or' value", e); typed(e.r, e.ty); ctx(() => ex(e.l)); ex(e.r); return;
        case 'Block': blk(e); return;
        case 'Quant': ex(e.lo); ex(e.hi); quants.add(e.rec); loops(() => ex(e.body)); quants.delete(e.rec); return;
      }
      throw new Skip(`${e.kind === 'Lambda' ? 'a function value' : e.kind === 'Unsafe' ? "'unsafe'" : e.kind} isn't compiled yet`, e);
    };
    const ex2 = (e) => { if (!mapVar(e)) ex(e); };
    const st = (s) => {
      switch (s.kind) {
        case 'Let': if (T.isMap(s.rec.type) && isDict(s.value) && mine(s.rec)) { s.value.wasmTy = s.rec.type; return; } need(s.rec.type, `'${s.name}'`, s); typed(s.value, s.rec.type); ex(s.value); return;
        case 'Assign': {
          const t = s.target;
          if (mapVar(t) && s.op === '=' && isDict(s.value)) { s.value.wasmTy = t.rec.type; return; }
          if (t.kind === 'Ident' && !local(t.rec)) throw new Skip('it changes something outside the function', s);
          place(t); need(t.ty || t.rec.type, 'the changed value', s);
          if (!T.text && t.kind === 'Index' && isRef(t.obj.ty)) refOp(); else if (loop && sc(t.ty || t.rec.type)) facts.loopNum++;
          if (s.op !== '=' && !sc(t.ty || t.rec.type) && !(s.op === '+=' && T.isText(t.ty || t.rec.type))) throw new Skip(`'${s.op}' on something that isn't a number`, s);
          if (rootIsMem(t) && !itsOwn(t)) facts.mutates = true;
          if (t.kind !== 'Ident') swaps(t.ty || t.rec.type); else if (t.rec.inout || t.rec.byRef) inner(t.rec.type);   // (`p = v` fills in the struct p already is)
          typed(s.value, t.ty || t.rec.type); ex(s.value); return;
        }
        case 'Return': if (s.value) { typed(s.value, f.sig.ret); ex(s.value); } return;
        case 'Fail': case 'Break': case 'Continue': return;
        case 'Assert': spec([s.clause]); return;
        case 'While':
          if (live(s.decreases).some(c => !c.expr.ty || c.expr.ty.k !== 'int')) throw new Skip("a decreases clause that isn't an int", s);
          loops(() => { spec(s.invariants); ex(s.cond); spec(s.decreases); blk(s.body); }); return;
        case 'For':
          if (s.iter.kind === 'Range') { ex(s.iter.lo); ex(s.iter.hi); loops(() => { spec(s.invariants); blk(s.body); }); return; }
          if (!s.byRef && (mapVar(s.iter) || T.isText(s.iter.ty))) { ex2(s.iter); loops(() => { spec(s.invariants); blk(s.body); }); return; }
          if (!T.isArr(s.iter.ty) && !(isBytes(s.iter.ty) && !s.byRef)) throw new Skip("'for' over something other than a range or an array of numbers or structs", s);
          ex(s.iter);
          if (s.byRef && T.isStruct(s.rec.type)) { const h = { name: s.rec.type.name, line: s.line, swaps: new Set(), calls: [] }; facts.held.push(h); holding.push(h); }
          loops(() => { spec(s.invariants); blk(s.body); });
          if (s.byRef && T.isStruct(s.rec.type)) holding.pop();
          return;
        case 'ExprStmt': ex(s.expr); return;
      }
      throw new Skip(`${s.kind === 'Fn' ? 'a nested function' : s.kind} isn't compiled yet`, s);
    };
    // `var xs: [int] = []`: an empty literal takes the type that's wanted where it stands
    const typed = (v, t) => {
      if (!v) return;
      switch (v.kind) {
        case 'Array': if (T.isArr(t)) { if (!T.isArr(v.ty)) v.wasmTy = t; v.items.forEach(x => typed(x, t.of)); } return;
        case 'Call': if (v.callee.builtin && v.callee.name === 'dict' && isRef(t) && t.k === 'map') v.wasmTy = t; return;   // var m: map[int] = dict()
        case 'Block': { const l = v.stmts[v.stmts.length - 1]; if (l && l.kind === 'ExprStmt') typed(l.expr, t); return; }
        case 'If': typed(v.then, t); typed(v.else, t); return;
        case 'Try': typed(v.body, t); typed(v.else, t); return;
        case 'Match': v.arms.forEach(a => typed(a.body, t)); return;
      }
    };
    const blk = (b) => b.stmts.forEach(st);
    spec(f.requires); spec(f.ensures);
    typed(f.body, f.sig.ret); blk(f.body);
  }
  // Is this variable given another value in there?
  const sets = (n, rec) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some((x) => sets(x, rec))
    : (n.kind === 'Assign' && n.target.kind === 'Ident' && n.target.rec === rec) || Object.keys(n).some((k) => !NOT_CODE.has(k) && sets(n[k], rec)));
  const usesAny = (n, recs) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(x => usesAny(x, recs))
    : (n.kind === 'Ident' && recs.has(n.rec)) || Object.keys(n).some(k => !NOT_CODE.has(k) && usesAny(n[k], recs)));

  // Can calls to g be replaced by its body? Only for a short one with no loops, contracts to check, inout
  // parameters or failures it handles itself.
  const SMALL = 48, NOT_SMALL = new Set(['While', 'For', 'Try', 'Or', 'Old', 'Quant', 'Match', 'Assert', 'Ref', 'Str']);
  function smallFn(g) {
    if (g.wasmSmall !== undefined) return g.wasmSmall;
    let n = 0;
    const ok = (x) => {
      if (!x || typeof x !== 'object') return true;
      if (Array.isArray(x)) return x.every(ok);
      if (x.kind && (NOT_SMALL.has(x.kind) || x.bind || x.condFails || ++n > SMALL)) return false;
      for (const k in x) if (!NOT_CODE.has(k) && !ok(x[k])) return false;
      return true;
    };
    const fits = !live(g.requires).length && !live(g.ensures).length && !g.params.some(p => p.inout || p.byRef) && ok(g.body);
    Object.defineProperty(g, 'wasmSmall', { value: fits && n, enumerable: false });   // how small: the number of nodes
    return g.wasmSmall;
  }

  // ---- 2. code generation for one function ----
  // V8 runs new WebAssembly in its baseline compiler and moves a function to the optimizing one only
  // for its next call: a call that's already running never speeds up. So a long loop that's still
  // going after INLINE_ROUNDS back-edges continues in a function of its own (an "outlined" copy of
  // the loop), called once per CHUNK_ROUNDS back-edges; from its second or third call on, V8 runs it
  // optimized. The copy takes and returns every local of the function, so it is the same code.
  // A loop with much in it isn't written twice: it's only that function, called from its first round on.
  const LARGE = 100, LARGE_ROUNDS = 1 << 12;      // how many pieces a large loop has at least, and how many of its rounds one call does
  const INLINE_ROUNDS = 1 << 14, CHUNK_ROUNDS = 1 << 16, MAX_SHARED_LOCALS = 900, WARM_BYTES = 6e6;   // WARM_BYTES: V8 waits for 13 million bytes of machine code, about two or more for each of WebAssembly's
  const ST_DONE = 0, ST_YIELD = 1, ST_BAIL = 2, ST_RET = 3, ST_SOFT = 4, ST_FAIL = 5;   // outlined loop exits; ST_SOFT: the function fails; ST_FAIL + k: fail label k
  function body(f, env, bopts = {}) {
    const outlinedAt = env.outlined.length;
    try { return bodyOnce(f, env, bopts); }
    catch (e) {
      if (!(e instanceof TooManyLocals)) throw e;
      env.outlined.length = outlinedAt;   // too many locals to pass around: compile without small functions put in place, then without unchecked copies of loops, then without outlining
      return body(f, env, !bopts.noInline ? { ...bopts, noInline: true } : bopts.noFast ? { ...bopts, noChunk: true } : { ...bopts, noFast: true });
    }
  }
  class TooManyLocals extends Error {}
  // What functions give back: V8 has registers for two numbers that aren't floats, and the others go over the stack. Its optimizing compiler reads all 64 bits
  // of such a place, also where there are only 32 to read, and hands them on like that; its quick compiler takes for granted that the upper half of 32 bits is
  // empty. So where the two call each other, an address could suddenly have rubbish in it. On the stack, whole numbers are always 64 bits here.
  const sent = (ts) => { let n = 0; return ts.map((t) => (t === F64 || t === V128 || n++ < 2 || t !== I32 ? t : I64)); };
  // What a function doesn't need of a struct that it's handed has this in place of a local. Should something ask for it after all, then `needed` didn't see
  // that coming, and everything goes along everywhere.
  const GONE = -1;
  class Gone extends Error { constructor() { super('internal: a function needs more of a parameter than it says'); } }
  // Variables for whole numbers that always fit in 32 bits, and that the program mostly uses where 32 bits are enough: in bit operations, as an index,
  // compared with others like them. Those are kept in 32 bits, and made wider each time something needs all 64.
  const words = new WeakMap(), WORD = 2 ** 31, word = (r) => r[0] >= -WORD && r[1] < WORD, BIT_OPS = ['&', '|', '^', '<<', '>>'], EQUAL = ['==', '!='], ORDER = ['<', '>', '<=', '>='];
  function wordVars(f, R) {
    if (words.has(f)) return words.get(f);
    const gain = new Map(), out = new Set(), int = (e) => !!e && !!e.ty && e.ty.k === 'int', small = (e) => int(e) && word(R.of(e)); words.set(f, out);
    const each = (n, go) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) each(x, go); return; } if (n.kind) go(n); for (const k in n) if (!NOT_CODE.has(k)) each(n[k], go); };
    each(f.body, (n) => { const r = (n.kind === 'Let' || (n.kind === 'For' && isBytes(n.iter.ty))) && n.rec; if (r && r.type && r.type.k === 'int' && !r.global && !r.wasmConst && R.all.has(r) && word(R.all.get(r))) gain.set(r, 0); });
    if (!gain.size) return out;
    const note = (rec, by) => { if (gain.has(rec)) gain.set(rec, gain.get(rec) + by); };
    // w: how often this runs, more or less. low: are 32 bits enough here? Gives back whether e comes out as 32 bits
    const use = (e, w, low) => {
      if (!e || typeof e !== 'object') return false; if (Array.isArray(e)) { e.forEach((x) => use(x, w, false)); return false; }
      switch (e.kind) {
        case 'Ident': if (e.rec) note(e.rec, low ? w : -w); return gain.has(e.rec);
        case 'Num': return true;
        case 'Bin': {
          const two = (l) => { const a = use(e.l, w, l), b = use(e.r, w, l); return l && (a || b); };
          if (BIT_OPS.includes(e.op)) { two(true); return true; }
          if (!int(e.l) || !int(e.r)) return two(false);
          if (['+', '-', '*'].includes(e.op)) return two(low || small(e));
          if (EQUAL.includes(e.op) || ORDER.includes(e.op)) { two(small(e.l) && small(e.r)); return false; }
          return two(false);
        }
        case 'Index': use(e.obj, w, false); use(e.idx, w, small(e.idx)); return isBytes(e.obj.ty);
        case 'Call': if (e.callee.builtin && WRAP[e.callee.name]) { use(e.args[0], w, true); use(e.args[1], w, true); return true; } break;
        case 'Or': { const a = use(e.l, w, low), b = use(e.r, w, low); return a && b; }
        case 'Block': return e.stmts.reduce((was, s, i) => (s.kind === 'ExprStmt' && i === e.stmts.length - 1 ? use(s.expr, w, low) : use(s, w, false)), false);
        case 'If': { use(e.cond, w, false); const a = use(e.then, w, low), b = use(e.else, w, low); return a && b; }
        case 'While': use(e.cond, 8 * w, false); use(e.body, 8 * w, false); return false;
        case 'For': if (e.iter.kind === 'Range') { use(e.iter.lo, w, false); use(e.iter.hi, w, false); } else use(e.iter, w, false); use(e.body, 8 * w, false); return false;
        case 'Let': if (use(e.value, w, gain.has(e.rec))) note(e.rec, w); return false;
        case 'Assign': {
          const t = e.target, mine = t.kind === 'Ident' && gain.has(t.rec); if (t.kind !== 'Ident') use(t, w, false); if (use(e.value, w, mine) && mine) note(t.rec, w); return false;
        }
      }
      for (const k in e) if (!NOT_CODE.has(k)) use(e[k], w, false); return false;
    };
    use(f.body, 1, false); for (const [r, g] of gain) if (g > 0) out.add(r); return out;
  }
  // The variables whose bytes a function looks into: variable -> which of its fields, by path ('' for itself)
  const looks = new WeakMap(), looked = new WeakSet();
  function looksInto(f) {
    if (looked.has(f)) return; looked.add(f);
    const root = (e, path = []) => e.kind === 'Ident' ? e.rec && [e.rec, path.join('.')] : e.kind === 'Field' && !e.modRec ? root(e.obj, [e.name, ...path]) : null;
    const mark = (rec, path) => { if (!looks.has(rec)) looks.set(rec, new Set()); looks.get(rec).add(path); }, note = (e) => { const at = isBytes(e.ty) && root(e); if (at) mark(at[0], at[1]); };
    const walk = (n) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === 'Index') note(n.obj);
      if (n.kind === 'Call' && n.callee.builtin && (n.callee.name === 'len' || V.FROM_BYTES.has(n.callee.name) || V.INTO_BYTES.has(n.callee.name))) { note(n.args[0]); if (n.callee.name === 'copy_bytes') note(n.args[2]); }
      const r = n.kind === 'Call' && !n.callee.builtin && crec(n.callee), g = r && r.fn;
      if (g && g !== f && g.body && smallFn(g)) {      // it may stand here in place of its call, and then its parameters are the caller's own variables (see inPlace)
        looksInto(g); n.args.forEach((a, i) => { const at = a.kind !== 'Ref' && root(a), of = g.params[i] && looks.get(g.params[i].rec); if (at && of) for (const q of [...of]) mark(at[0], [at[1], q].filter(Boolean).join('.')); });
      }
      for (const k in n) if (!NOT_CODE.has(k)) walk(n[k]);
    };
    walk(f.requires); walk(f.ensures); walk(f.body);
  }
  function bodyOnce(f, env, bopts) {
    const { index, H, typeOf, sigOf, needs } = env, T = env.TOf(f);
    V.planPacked(f);
    let code = []; const locals = [];
    let nlocal = 0;
    const newLocal = (t) => { locals.push(t); return nlocal++; };
    // rec -> {locals: [i, ...]} for values in locals, or {addr: i} for a 'for &x' element in memory
    const slot = new Map();
    f.params.forEach((p, i) => { const only = needs(f, i); slot.set(p.rec, { locals: T.tys(p.type).map((_, k) => (!only || only[k] ? nlocal++ : GONE)) }); });
    const paramLocals = nlocal;
    // A packed list (planPacked in lanes.js): 64 flags to each element of what is otherwise a list of ints, and how many
    // flags there are in a local of its own. Nothing about it ever has to be undone.
    const packed = (e) => e.kind === 'Ident' && !!e.rec && !!e.rec.packed;
    const flagLen = (rec) => { const sl = recSlot(rec); if (sl.flags === undefined) sl.flags = newLocal(I64); return sl.flags; };
    const recSlot = (rec) => { if (!slot.has(rec)) slot.set(rec, { locals: isWord(rec) ? [newWord()] : viewed(rec, T.tys(rec.type).map(t => newLocal(t))) }); return slot.get(rec); };
    // The locals that hold a whole number in 32 bits (wordVars). `get`, `set` and `tee` work with 64 bits for these too, and `low32` takes that back where
    // only the low half is wanted: 0xac is what makes 64 bits of 32, and no other instruction with a whole number for its answer ends in that byte.
    const thin = new Set(), newWord = () => { const l = newLocal(I32); thin.add(l); return l; }, isWord = (rec) => wordVars(f, env.R).has(rec) || placed.some((p) => wordVars(p.fn, env.R).has(rec));
    const low32 = () => { if (code[code.length - 1] === 0xac) code.pop(); else op(0xa7); };
    const op = (...b) => code.push(...b);
    let fails = [], outl = null;
    const local = (o) => (i) => { if (i === GONE) throw new Gone(); if (outl) code.push({ o, i }); else op(o, ...uleb(i)); };   // an outlined loop numbers its own
    // Bytes: a variable has the address of { length, whose they are, where they begin, NOTED }. A slice is a window on somebody else's; the
    // others are their own, and lie right behind this. None of it ever changes but NOTED. So where the program looks into the bytes of a
    // variable, or of a field of one, two more locals say where they begin and how many there are: whatever gives it a value fills them too.
    const views = new Map();            // a local with the address of bytes -> { data, len }: those two
    const get1 = local(0x20), put1 = local(0x21), tee1 = local(0x22), get = (i) => { get1(i); if (thin.has(i)) op(0xac); }, put = (i) => { if (thin.has(i)) low32(); put1(i); }, keepTop = (i) => { if (thin.has(i)) low32(); tee1(i); if (thin.has(i)) op(0xac); };
    const refill = (i) => { const v = views.get(i); if (v) { get(i); op(0x28, 2, 8); put(v.data); get(i); op(0x35, 2, 0); put(v.len); } };
    const set = (i) => { put(i); refill(i); }, tee = (i) => { keepTop(i); refill(i); };
    const viewed = (rec, ls) => { const w = looks.get(rec); if (w) T.flat(rec.type).forEach((l, i) => { if (l.k === 'bytes' && ls[i] !== GONE && w.has(l.path.join('.'))) views.set(ls[i], { data: newLocal(I32), len: newLocal(I64) }); }); return ls; };
    looksInto(f); f.params.forEach((p) => viewed(p.rec, slot.get(p.rec).locals));
    const gget = (g) => op(0x23, ...uleb(g)), gset = (g) => op(0x24, ...uleb(g));
    const call = (fi) => op(callTo(fi));
    let labels = [];
    const depthTo = (kind) => { for (let i = labels.length - 1, d = 0; i >= 0; i--, d++) if (labels[i] === kind) return d; throw new Error('wasm: no label'); };
    const end = () => { op(0x0b); labels.pop(); };
    const bt = (ts) => ts.length === 0 ? [EMPTY] : ts.length === 1 ? [ts[0]] : [TYPE + typeOf([], ts)];
    const block = (ts, label) => { op(0x02, ...bt(ts)); labels.push(label); };
    const failNow = () => {
      for (const c of loopCtx.slice(fails.length ? failAt.get(fails[fails.length - 1]) || 0 : 0)) if (c[2] !== undefined) { get(c[2]); call(H.least); }   // out of these loops, in the middle of a round
      if (fails.length) op(0x0c, ...uleb(depthTo(fails[fails.length - 1])));
      else if (!f.wasmInfo.soft) { call(IMP.fail); op(0x00); }   // it never comes back: said so, or V8 keeps every register ready for that
      else if (outl) { op(0x41, ST_SOFT); set(outl.S); op(0x0c, ...uleb(depthTo(outl.exit))); }   // the call site does the rest
      else {
        op(0x41, 1); gset(G_FAIL);
        sent(sigOf(f).results).forEach(t => op(...(t === I64 ? [0x42, 0] : t === F64 ? [0x44, ...f64(0)] : t === EXT ? [0xd0, EXT] : [0x41, 0])));
        op(0x0f);
      }
    };
    const bailIf = () => op(0x0d, ...uleb(depthTo('bail')));   // i32 on the stack: nonzero -> rerun on JavaScript
    const checkSafe = (c) => {
      const r = newLocal(I64); tee(r);
      if (c != null && c >= 0) { get(r); op(0x42, ...sleb64(SAFE), 0x55); }          // only the top can be crossed
      else if (c != null) { get(r); op(0x42, ...sleb64(-SAFE), 0x53); }
      else op(0x42, ...sleb64(SAFE), 0x7c, 0x42, ...sleb64(2 * SAFE), 0x56);
      bailIf(); if (c == null) get(r);
    };
    const toSafeInt = () => { const t = newLocal(F64); tee(t); op(0x99, 0x44, ...f64(SAFE), 0x65, 0x45); bailIf(); get(t); op(0xb0); };
    const temps = (ts) => ts.map(t => newLocal(t));
    const popTo = (ls) => { for (let i = ls.length - 1; i >= 0; i--) set(ls[i]); };
    const pushFrom = (ls) => ls.forEach(get);

    const whose = () => (placed.length ? placed[placed.length - 1].fn : f);      // the function whose code is being written out: f, or one that's put in place of its call
    // firm: this is the copy of the function that can't fail. Which of its calls go to that copy too: those can't fail either
    const firm = bopts.firm || null, firmly = (e) => !!firm && firm.calls.has(e), deeds = (e) => (firmly(e) ? { ...env.deeds(e), fails: false, dirty: false } : env.deeds(e));
    const vouched = new Set(firm ? firm.known.map((k) => k.n) : []);          // the places in there that were tested before; and while writing the copy of a try that needs no undo log, those that were tested before that
    const surely = (e) => env.about(whose()).sure(e);                             // this index, division or pop can't fail
    // What a failure in `node` has to put back: `owner` is the `try`, `or` or `if` that takes over then
    function risks(owner, node, sure = nest && ((e) => nest.ok.has(e))) {
      const g = whose(), own = V.ownLists(g), lost = V.lostLists(g).get(owner);
      return V.risks(node, { ...env.about(g), sure: (e) => surely(e) || vouched.has(e) || !!(sure && sure(e)), calls: deeds, lost: (r) => !!lost && own.has(r) && lost.has(own.get(r)) });
    }
    // Writes to a list that only this function can see, and that no open `try` of its own has to put back, need no log.
    // Nor does anything need one in a function that's never called where a failure could put it back, except in a context of its own.
    const open = [], never = !env.back.has(f), bare = () => never && open.every((c) => !c.mem), quiet = (rec) => { if (bare()) return true; const g = whose(), at = !!rec && V.ownLists(g).get(rec); return !!at && open.every((c) => c.fn !== g || !c.mem || (!!c.lost && c.lost.has(at))); };
    // A call's type comes from the callee (a recursive call can be typed 'any' before the checker
    // has seen the function's end).
    const tyOf = (e) => e.wasmTy || (e.kind === 'Call' && !e.callee.builtin && crec(e.callee) && crec(e.callee).fn ? crec(e.callee).fn.sig.ret : e.ty);
    // ---- memory: leaves are 8 bytes; int as i64, float as f64, bool as 0.0 / 1.0, a list's address as f64. The elements of a
    // [bool] are the exception: one byte each (leaf kind 'bit') ----
    const BIT = [{ k: 'bit', path: [] }], BYTE = [{ k: 'byte', path: [] }];
    const elemLeaves = (at) => isBytes(at) ? BYTE : at.of.k === 'bool' ? BIT : T.flat(at.of);
    const MA = (off) => [3, ...uleb(off)];
    const loadLeaf = (addr, off, k) => {
      if (k === 'bit') { get(addr); op(0x2d, 0, ...uleb(off)); return; }
      if (k === 'byte') { get(addr); op(0x31, 0, ...uleb(off)); return; }
      if (k === 'int') { get(addr); op(0x29, ...MA(off)); return; }
      get(addr); op(0x2b, ...MA(off));
      if (k === 'bool') op(0x44, ...f64(0), 0x62); else if (ADDRESS.has(k)) op(0xab);
    };
    const keepNote = (addr) => { get(addr); gget(G_KEEP); op(0x49, 0x04, EMPTY); labels.push(null); get(addr); gset(G_KEEP); end(); };
    const storeLeaf = (addr, off, k, val, log, fresh) => {      // val: a local holding the value; fresh: the memory was taken just now
      if (env.anyText && !fresh && ADDRESS.has(k)) keepNote(addr);
      if (log) { get(addr); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); get(addr); if (off) op(0x41, ...sleb(off), 0x6a); call(k === 'bit' || k === 'byte' ? H.log8 : H.log64); end(); }
      if (k === 'bit' || k === 'byte') { get(addr); get(val); op(k === 'bit' ? 0x3a : 0x3c, 0, ...uleb(off)); return; }
      get(addr); get(val);
      if (k === 'int') { op(0x37, ...MA(off)); return; }
      if (k === 'bool' || ADDRESS.has(k)) op(0xb8);
      op(0x39, ...MA(off));
    };
    const arrStride = (t) => isBytes(t) || t.of.k === 'bool' ? 1 : T.flat(t.of).length * 8, times = (stride) => { if (stride !== 1) op(0x41, ...sleb(stride), 0x6c); };
    // An index, in 32 bits if it comes out that way anyway. inside(i, len): is it one of that many? (Without signs: below 0 is far too large.)
    const idx = (e, tested) => { const w = in32(e), l = newLocal(w ? I32 : I64); if (w) low(e); else if (tested) expr(e); else exact(e); put(l); return l; };
    const inside = (i, len) => { get(i); if (localType(i) === I32) { len(); op(0x49); } else { len(); op(0xad, 0x54); } }, at32 = (i) => { get(i); if (localType(i) === I64) op(0xa7); };
    // element address of a[i]: fails when i is out of range
    const elemAddr = (arrLocal, idxLocal, stride, a, sure) => {
      if (!sure) {
        inside(idxLocal, () => { get(arrLocal); op(0x28, 2, 0); });
        op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end();
      }
      get(arrLocal); op(0x28, 2, 8); at32(idxLocal); times(stride); op(0x6a); set(a);
    };
    // Ints held in locals and memory are within 2^53, so a few steps of arithmetic can't leave 64 bits: an
    // index or a comparison can use the exact answer as it is, and longer sums need one check at the end.
    // most(e): how big e can get if no step in it is checked, or SAFE if it has to be. What the program ever gives its
    // variables (V.ranges) can say less than that.
    const FITS = 2 ** 62, intBin = (e, ops) => e.kind === 'Bin' && ops.includes(e.op) && !oldAt.has(e) && T.tys(e.l.ty)[0] === I64 && T.tys(e.r.ty)[0] === I64;
    const step = (o, a, b) => o === '*' ? a * b : a + b, size = (r) => Math.max(-r[0], r[1]);
    function most(e) {
      if (e.kind === 'Num') return Math.abs(e.value);
      if (e.kind === 'Ident' && e.rec && e.rec.wasmConst) return Math.abs(e.rec.wasmConst.value);
      const r = Math.min(SAFE, size(env.R.of(e)));
      if (r < SAFE || !intBin(e, ['+', '-', '*']) || (nest && nest.nsw.has(e))) return r;
      const m = step(e.op, most(e.l), most(e.r)); return m <= FITS ? m : SAFE;
    }
    const unchecked = (e) => intBin(e, ['+', '-', '*']) && !(nest && nest.nsw.has(e)) && step(e.op, most(e.l), most(e.r)) <= FITS;
    function exact(e) {   // an int, exact in 64 bits, but maybe past 2^53
      if (!unchecked(e)) { expr(e); return; }
      exact(e.l); exact(e.r); op({ '+': 0x7c, '-': 0x7d, '*': 0x7e }[e.op]);
    }

    // The low half of a whole number (an i32): all that a bit operation looks at. What only goes into those is worked out in 32 bits too: the
    // low half of a sum hangs on nothing but the low halves of what's in it, however large it gets, as long as the program itself could
    // still work it out (64 bits hold it).
    const BITS = { '&': 0x71, '|': 0x72, '^': 0x73, '<<': 0x74, '>>': 0x75 };
    function low(e) {
      if (e.kind === 'Num' && !e.isFloat) { op(0x41, ...sleb(e.value | 0)); return; }
      if (e.kind === 'Bin' && intBin(e, [e.op])) {
        const r = turned(e), bits = BITS[e.op]; if (r) { low(r.x); low(r.by); op(r.right ? 0x78 : 0x77); (env.turns = env.turns || new Set()).add(e); return; }
        if (e.op === '&' && e.l.kind === 'Bin' && e.l.op === '>>' && !oldAt.has(e.l) && e.l.r.kind === 'Num' && e.r.kind === 'Num' && inWord(e.l.r.value) && e.r.value === 2 ** (32 - e.l.r.value) - 1) { low(e.l.l); low(e.l.r); op(0x76); return; }      // (without its sign)
        if (bits || unchecked(e) || (nest && nest.nsw.has(e))) { low(e.l); low(e.r); op(bits || { '+': 0x6a, '-': 0x6b, '*': 0x6c }[e.op]); return; }
      }
      if (e.kind === 'Call' && e.callee.builtin && WRAP[e.callee.name]) { low(e.args[0]); low(e.args[1]); op({ '+': 0x6a, '-': 0x6b, '*': 0x6c }[WRAP[e.callee.name]]); return; }
      if (e.kind === 'Index' && !oldAt.has(e) && e.$local === undefined && (isBytes(e.obj.ty) || (T.isArr(e.obj.ty) && e.obj.ty.of.k === 'int')) && !packed(e.obj)) {
        const p = place(e); p.base.resolve(); get(p.base.addr); if (p.leaves === BYTE) op(0x2d, 0, 0); else op(0x28, 2, ...uleb(p.off)); return;
      }
      if (e.kind === 'Or' && !oldAt.has(e)) { orElse(e, [I32]); return; }
      expr(e); low32();
    }
    // Does e come out as 32 bits by itself, or is it one that's kept so? And do they hold all of it?
    const cheap = (e) => !oldAt.has(e) && (e.kind === 'Num' ? !e.isFloat : e.$local !== undefined ? thin.has(e.$local) : e.kind === 'Ident' ? !!e.rec && !!slot.get(e.rec) && !!slot.get(e.rec).locals && thin.has(slot.get(e.rec).locals[0])
      : e.kind === 'Bin' ? intBin(e, [e.op]) && (!!BITS[e.op] || (['+', '-', '*'].includes(e.op) && word(env.R.bin(e.op, e.l, e.r)) && cheap(e.l) && cheap(e.r))) : e.kind === 'Index' && isBytes(e.obj.ty));
    const in32 = (...es) => es.every((e) => cheap(e) && word(env.R.of(e))) && es.some((e) => e.kind !== 'Num');
    const inWord = (n) => n > 0 && n < 32;
    // `(x << k) | ((x >> (32 - k)) & ((1 << k) - 1))`: 32 bits turned round, which a processor does at once. Also the other way round, with the
    // parts in any order, or with numbers in place of k. -> { x, by, right } or null
    function turned(e) {
      if (!['|', '^', '+'].includes(e.op)) return null;
      const is = (x, o) => x.kind === 'Bin' && x.op === o && !oldAt.has(x), num = (x, n) => x.kind === 'Num' && x.value === n;
      const same = (a, b) => a.kind === b.kind && !oldAt.has(a) && !oldAt.has(b) && (a.kind === 'Num' ? a.value === b.value : a.kind === 'Ident' ? !!a.rec && a.rec === b.rec : a.kind === 'Field' ? !a.modRec && a.name === b.name && same(a.obj, b.obj) : is(a, '-') && b.op === '-' && num(a.l, 32) && num(b.l, 32) && same(a.r, b.r));
      const [a, b] = is(e.l, '<<') ? [e.l, e.r] : [e.r, e.l]; if (!is(a, '<<') || !is(b, '&')) return null;
      const [c, m] = is(b.l, '>>') ? [b.l, b.r] : [b.r, b.l]; if (!is(c, '>>') || !['Ident', 'Field'].includes(a.l.kind) || !same(a.l, c.l)) return null;
      const up = a.r, down = c.r, all = (n) => (n.kind === 'Num' && num(m, 2 ** n.value - 1)) || (is(m, '-') && num(m.r, 1) && is(m.l, '<<') && num(m.l.l, 1) && same(m.l.r, n));      // the mask: as many ones as x goes up
      if (!all(up)) return null; const less = (x, y) => is(x, '-') && num(x.l, 32) && same(x.r, y) && y.kind !== 'Bin';
      if (up.kind === 'Num' && down.kind === 'Num') return inWord(up.value) && up.value + down.value === 32 ? { x: a.l, by: up, right: false } : null;
      return less(down, up) ? { x: a.l, by: up, right: false } : less(up, down) ? { x: a.l, by: down, right: true } : null;
    }

    // ---- places: {locals: [...], leaves} or {base, off, leaves} for memory, where base.resolve()
    // emits the element's address into base.addr (bounds-checked for a[i]). Resolving late, right
    // before the access, keeps the address right even if the array moved since. ----
    // late: before it's looked up, code runs that may give variables something else
    function place(e, late = false) {
      if (e.kind === 'Index' && isBytes(e.obj.ty)) {
        const tested = !!nest && nest.ok.has(e), sure = tested || vouched.has(e) || surely(e), quiet1 = e.obj.kind === 'Ident' && quiet(e.obj.rec), p = !oldAt.has(e.obj) && isPlace(e.obj) && place(e.obj), here = p && p.locals && p.locals.length === 1 ? p.locals[0] : null, w = here === null ? null : views.get(here);
        const addr = newLocal(I32), copy = (l) => { const c = twin(l); get(l); put(c); return c; };
        if (!w) { const al = newLocal(I32); expr(e.obj); put(al); const il = idx(e.idx, tested); return { base: { addr, resolve() { elemAddr(al, il, 1, addr, sure); } }, off: 0, leaves: BYTE, quiet: quiet1, list: { head: al, stride: 1, window: true } }; }
        const own = late || rebinds(e.idx), data = own ? copy(w.data) : w.data, len = own && !sure ? copy(w.len) : w.len, head = own ? copy(here) : here;
        const il = idx(e.idx, tested);
        return { base: { addr, resolve() {
          if (!sure) { inside(il, () => { get(len); op(0xa7); }); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); }
          get(data); at32(il); op(0x6a); put(addr);
        } }, off: 0, leaves: BYTE, quiet: quiet1, list: { head, stride: 1, window: true } };
      }
      if (e.kind === 'Index' && packed(e.obj)) {
        const rec = e.obj.rec, hd = nest && nest.arrays.get(rec), tested = !!nest && nest.ok.has(e), sure = tested || vouched.has(e) || surely(e), il = newLocal(I64), addr = newLocal(I32);
        if (tested) expr(e.idx); else exact(e.idx); set(il);
        return { flag: { addr, il }, base: { addr, resolve() {
          if (!sure) { get(il); get(flagLen(rec)); op(0x54, 0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); }
          if (hd) get(hd.data); else { get(recSlot(rec).locals[0]); op(0x28, 2, 8); } get(il); op(0x42, 3, 0x88, 0xa7, 0x6a); set(addr);
        } } };
      }
      if (e.kind === 'Ident') {
        const s = recSlot(e.rec), ls = T.flat(e.rec.type);
        if (s.ref) {
          const r = s.ref, addr = newLocal(I32);
          return { base: { addr, resolve() { get(r.arr); op(0x28, 2, 8); get(r.idx); op(0x41, ...sleb(r.stride), 0x6c, 0x6a); set(addr); } }, off: 0, leaves: ls, list: { head: r.arr, stride: r.stride } };
        }
        return { locals: s.locals, leaves: ls };
      }
      if (e.kind === 'Field') {
        const p = place(e.obj), [a, b] = T.fieldRange(e.obj.ty, e.name);
        return p.locals ? { locals: p.locals.slice(a, b), leaves: p.leaves.slice(a, b) } : { base: p.base, off: p.off + 8 * a, leaves: p.leaves.slice(a, b), quiet: p.quiet, list: p.list };
      }
      if (e.kind === 'Index') {
        const hd = e.obj.kind === 'Ident' && nest && nest.arrays.get(e.obj.rec), tested = !!nest && nest.ok.has(e), sure = tested || vouched.has(e) || surely(e), still = e.obj.kind === 'Ident' && quiet(e.obj.rec);
        if (hd) {   // the array stays where it is for the whole nest
          const addr = newLocal(I32), stride = arrStride(e.obj.ty), il = idx(e.idx, tested);
          return { base: { addr, resolve() {
            if (!sure) { inside(il, () => { get(hd.len); op(0xa7); }); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); }
            get(hd.data); at32(il); times(stride); op(0x6a); set(addr);
          } }, off: 0, leaves: elemLeaves(e.obj.ty), quiet: still, list: { head: slot.get(e.obj.rec).locals[0], stride } };
        }
        const al = newLocal(I32), addr = newLocal(I32), stride = arrStride(e.obj.ty);
        expr(e.obj); set(al); const il = idx(e.idx);
        return { base: { addr, resolve() { elemAddr(al, il, stride, addr, sure); } }, off: 0, leaves: elemLeaves(e.obj.ty), quiet: still, list: { head: al, stride } };
      }
      throw new Error('wasm: place ' + e.kind);
    }
    // Can working this out give one of the function's variables something else?
    const rebinds = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(rebinds) : n.kind === 'Assign' || n.kind === 'Ref' || Object.keys(n).some((k) => !NOT_CODE.has(k) && rebinds(n[k])));
    const readPlace = (p) => {
      if (p.locals) { pushFrom(p.locals); return; }
      if (p.base.resolve) p.base.resolve();
      if (p.flag) { get(p.flag.addr); op(0x2d, 0, 0); get(p.flag.il); op(0xa7, 0x41, 7, 0x71, 0x76, 0x41, 1, 0x71); return; }
      p.leaves.forEach((l, i) => loadLeaf(p.base.addr, p.off + 8 * i, l.k));
    };
    const writePlace = (p, vals) => {   // vals: locals holding the new leaves
      if (p.locals) { p.locals.forEach((l, i) => { get(vals[i]); set(l); }); return; }
      if (p.base.resolve) p.base.resolve();
      if (p.flag) {
        const { addr, il } = p.flag, k = newLocal(I32); get(il); op(0xa7, 0x41, 7, 0x71); set(k);
        get(addr); get(addr); op(0x2d, 0, 0); op(0x41, ...sleb(-2)); get(k); op(0x77, 0x71); get(vals[0]); get(k); op(0x74, 0x72, 0x3a, 0, 0); return;
      }
      const log = !(nest && nest.noLog) && !p.quiet && !bare(), list = log && p.list;
      if (list) {      // older than what a failure has to put back, and not remembered whole since? Then a note for each leaf
        const head = () => { get(list.head); if (list.window) op(0x28, 2, 4); };      // (a slice of bytes: it's whoever they belong to that is remembered)
        get(p.base.addr); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); head(); op(0x28, 2, NOTED); gget(G_SINCE); op(0x48, 0x04, EMPTY); labels.push(null);
        p.leaves.forEach((l, i) => { const off = p.off + 8 * i; head(); get(p.base.addr); if (off) op(0x41, ...sleb(off), 0x6a); op(0x41, ...sleb(list.stride)); call(l.k === 'bit' || l.k === 'byte' ? H.note8 : H.note64); }); end(); end();
      }
      p.leaves.forEach((l, i) => storeLeaf(p.base.addr, p.off + 8 * i, l.k, vals[i], log && !list));
    };
    // (header, where its elements are) -> can they be written without a note?
    const unnoted = (head, data) => { get(data); gget(G_NEW); op(0x4f); get(head); op(0x28, 2, NOTED); gget(G_SINCE); op(0x4e, 0x72); };
    const memPlace = (addr, leaves) => ({ base: { addr }, off: 0, leaves });
    const isPlace = (e) => e.kind === 'Ident' || e.kind === 'Index' || (e.kind === 'Field' && isPlace(e.obj));
    // working this out changes nothing, and can't fail or go beyond the ints that fit
    const idle = (e) => e.kind === 'Num' || e.kind === 'Bool' || e.kind === 'Ident' || (e.kind === 'Field' && idle(e.obj)) || (e.kind === 'Unary' && idle(e.e) && (e.op === '!' || tyOf(e).k === 'float'))
      || (e.kind === 'Bin' && idle(e.l) && idle(e.r) && (!e.idiv || surely(e)) && (!intBin(e, ['+', '-', '*']) || size(env.R.bin(e.op, e.l, e.r)) < SAFE));

    // What's handed over for a parameter: all of it, or the numbers in a struct that the function looks at (`only`, see `needed`). handed(...) puts that in locals.
    function hand(a, ts, only) {
      if (!only) { as(a, ts); return; }
      if (isPlace(a) && !oldAt.has(a)) {
        const p = place(a); if (p.locals) { p.locals.forEach((l, i) => { if (only[i]) get(l); }); return; }
        if (p.base.resolve) p.base.resolve(); p.leaves.forEach((l, i) => { if (only[i]) loadLeaf(p.base.addr, p.off + 8 * i, l.k); }); return;
      }
      const all = temps(ts); as(a, ts); popTo(all); all.forEach((l, i) => { if (only[i]) get(l); });
    }
    const handed = (a, ts, only, to = (ls) => ls) => { const ls = to(ts.map((t, i) => (!only || only[i] ? newLocal(t) : GONE))); hand(a, ts, only); popTo(ls.filter((l) => l !== GONE)); return ls; };
    // Emit e converted to the wanted types (only int -> float widening is ever needed).
    function as(e, want) {
      const w = Array.isArray(want) ? want : [want];
      if (w.length === 1 && e.kind === 'Num' && w[0] === F64) { op(0x44, ...f64(e.value)); return; }
      expr(e);
      const have = T.tys(tyOf(e));
      if (have.length === 1 && have[0] === I64 && w[0] === F64) op(0xb9);
    }
    // ---- contracts ----
    const oldAt = new Map();   // an old(...) in `ensures` -> locals with its value when the function started
    function guard(c) {        // go on if the clause holds; if it doesn't, or can't be worked out, rerun on JavaScript
      fails.push('bail'); try { condFalse(c.expr, 'bail'); } finally { fails.pop(); }
    }
    function atStart() {
      live(f.requires).forEach(guard);
      fails.push('bail');
      for (const o of olds(live(f.ensures).map(c => c.expr))) { const e = oldExpr(o), ls = temps(T.tys(tyOf(e))); expr(e); popTo(ls); oldAt.set(o, ls); }
      fails.pop();
    }
    function atReturn() {      // the return value is on the stack, and stays there
      const cs = live(f.ensures); if (!cs.length) return;
      const res = temps(T.tys(f.sig.ret)); popTo(res);
      if (f.resultRec) slot.set(f.resultRec, { locals: res });
      cs.forEach(guard);
      if (f.resultRec) slot.delete(f.resultRec);
      pushFrom(res);
    }
    function quant(e) {        // forall: is there no round where it's false; exists: is there one where it's true
      const all = e.q === 'forall', v = recSlot(e.rec).locals[0], h = newLocal(I64), r = newLocal(I32), out = {};
      as(e.lo, I64); set(v); as(e.hi, I64); set(h); op(0x41, all ? 1 : 0); set(r);
      block([], out); op(0x03, EMPTY); labels.push(null);
      get(v); get(h); op(0x59, 0x0d, ...uleb(depthTo(out)));
      const next = {}; block([], next); (all ? condTrue : condFalse)(e.body, next);
      op(0x41, all ? 0 : 1); set(r); op(0x0c, ...uleb(depthTo(out))); end();
      get(v); op(0x42, 1, 0x7c); set(v); op(0x0c, 0); end(); end(); get(r);
    }
    function expr(e) {
      if (e.$local !== undefined) { get(e.$local); return; }
      if (oldAt.has(e)) { pushFrom(oldAt.get(e)); return; }
      const ty = tyOf(e), ts = T.tys(ty) || (() => { throw new Error('wasm: no type for ' + e.kind + ' ' + JSON.stringify(ty)); })(), t = ts.length === 1 ? ts[0] : null;
      switch (e.kind) {
        case 'Num': if (t === I64) op(0x42, ...sleb64(e.value)); else op(0x44, ...f64(e.value)); return;
        case 'Bool': op(0x41, e.value ? 1 : 0); return;
        case 'Str': {
          if (T.text) { op(0x41, ...sleb(env.textAt(e.value))); return; }
          if (!env.strs.has(e.value)) env.strs.set(e.value, env.strs.size);
          op(0x41, ...sleb(env.strs.get(e.value))); call(IMP.sconst); return;
        }
        case 'Ident':
          if (e.constPI) { op(0x44, ...f64(Math.PI)); return; }
          if (e.rec && e.rec.wasmConst) { const v = e.rec.wasmConst.value; if (t === I64) op(0x42, ...sleb64(v)); else if (t === I32) op(0x41, v ? 1 : 0); else op(0x44, ...f64(v)); return; }
          if (e.opened && packed(e)) { get(recSlot(e.rec).locals[0]); op(0x28, 2, 8); get(flagLen(e.rec)); op(0xa7, callTo(opener(env, typeOf))); return; }
          readPlace(place(e)); return;
        case 'Field':
          if (isPlace(e)) { readPlace(place(e)); return; }
          { const all = temps(T.tys(e.obj.ty)); expr(e.obj); popTo(all); const [a, b] = T.fieldRange(e.obj.ty, e.name); pushFrom(all.slice(a, b)); return; }
        case 'Index':
          if (T.text && e.obj.ty && e.obj.ty.k === 'str') { letterAt(e); call(H.tone); return; }
          if (e.obj.ty && e.obj.ty.k === 'str') { expr(e.obj); as(e.idx, F64); call(IMP.sat); nullFails(); return; }
          if (e.obj.ty && e.obj.ty.k === 'map') { mapGet(e); return; }
          readPlace(place(e)); return;
        case 'EnumLit': {
          if (T.isBoxed(ty)) { boxLit(e); return; }
          // case number, then every case's leaves: this case's from its values, the others zero
          const en = T.edecls.get(e.en);
          op(0x42, ...sleb64(e.idx));
          en.variants.forEach((v, vi) => v.fields.forEach((f, k) => {
            if (vi === e.idx) as(e.args[k], T.tys(f.type));
            else T.flat(f.type).forEach(l => zeroLeaf(l.k));
          }));
          return;
        }
        case 'Match': return matchx(e, ts);
        case 'Quant': return quant(e);
        case 'StructLit': {
          const st = T.decls.get(e.name), byName = new Map();
          e.fields.forEach(fl => { const ft = st.fields.find(x => x.name === fl.name).type; const tl = temps(T.tys(ft)); as(fl.value, T.tys(ft)); popTo(tl); byName.set(fl.name, tl); });
          st.fields.forEach(x => pushFrom(byName.get(x.name)));
          return;
        }
        case 'Array': {
          const et = ty.of, stride = arrStride(ty), ets = T.tys(et), leaves = elemLeaves(ty);
          const a = newLocal(I32), vals = temps(ets);
          op(0x41, ...sleb(e.items.length), 0x41, ...sleb(stride)); call(H.newarr); set(a);
          const d = newLocal(I32); get(a); op(0x28, 2, 8); set(d);
          e.items.forEach((it, i) => { as(it, ets); popTo(vals); leaves.forEach((l, k) => storeLeaf(d, i * stride + 8 * k, l.k, vals[k], false, true)); });
          get(a); return;
        }
        case 'Unary':
          if (e.op === '!') { expr(e.e); op(0x45); return; }
          if (t === I64) { op(0x42, 0); expr(e.e); op(0x7d); return; }
          as(e.e, F64); op(0x9a); return;
        case 'Bin': return bin(e, t);
        case 'Call': return callExpr(e, ts);
        case 'If': return ifx(e, ts);
        case 'Try': return tryx(e, ts);
        case 'Block': return valueBlock(e, ts);
        case 'Or': orElse(e, ts); return;
      }
      throw new Error('wasm: ' + e.kind);
    }
    function orElse(e, ts) {      // ts is I32 for a whole number of which only the low half is wanted
      const mark = {}, side = (x) => { if (ts[0] === I32 && T.tys(tyOf(e))[0] === I64) low(x); else as(x, ts); };
      block(ts, 'done');
      block([], mark);
      context(e, e.l, mark, () => { side(e.l); }, () => op(0x0c, ...uleb(depthTo('done'))));
      side(e.r); end();
    }
    // A small piece of memory, taken without a call; its address goes into p
    function take(size, p) {
      gget(G_HEAP); tee(p); op(0x41, ...sleb(size), 0x6a); gset(G_HEAP);
      get(p); op(0x41, ...sleb(size + 16), 0x6a, 0x3f, 0, 0x41, 16, 0x74, 0x4b, 0x04, EMPTY); labels.push(null); call(H.room); end();
    }
    const boxAt = (l, store) => op(...(l.k === 'int' ? [store ? 0x37 : 0x29, 3] : l.k === 'float' ? [store ? 0x39 : 0x2b, 3] : [store ? 0x36 : 0x28, 2]), ...uleb(l.off));
    const severalFull = (name) => T.edecls.get(name).variants.filter((_, i) => T.boxCase(name, i).all.length).length > 1;     // then the number of the case is the first thing in there
    function boxLit(e) {      // every value first: working them out takes memory too
      const c = T.boxCase(e.en, e.idx), vals = c.fields.flatMap(({ f }, k) => { const ts = T.tys(f.type), ls = temps(ts); as(e.args[k], ts); popTo(ls); return ls; });
      if (!c.all.length) { op(0x41, ...sleb(e.idx)); return; }
      const p = newLocal(I32); take(c.size, p);
      if (severalFull(e.en)) { get(p); op(0x41, ...sleb(e.idx), 0x36, 2, 0); }
      c.all.forEach((l, i) => { get(p); get(vals[i]); boxAt(l, true); });
      get(p);
    }
    // A failure context: `run` emits the body (its failures branch to `failLabel`, a block the caller
    // opened); `ok` emits the success exit (a br out). Writes the body might need undone are undone
    // when it fails, before the code after failLabel's block runs.
    function context(owner, node, failLabel, run, ok) {
      const r = risks(owner, node), js = r.maps;      // js: it changes a map that JavaScript keeps, so JavaScript's undo log must cover it
      const saved = [...r.locals].filter(rec => rec && slot.has(rec) && slot.get(rec).locals).flatMap(rec => slot.get(rec).locals);
      const copies = saved.map(l => { const c = twin(l); get(l); set(c); return c; });
      let mark = null, jmark = null, marks = null;
      if (r.mem) {
        mark = newLocal(I32); const om = newLocal(I32), on = newLocal(I32), os = newLocal(I32); marks = [om, on, os];
        gget(G_NEW); set(on); gget(G_HEAP); gset(G_NEW); gget(G_SINCE); set(os); gget(G_CLOCK); op(0x41, 1, 0x6a); gset(G_SINCE);
        op(0x41, 0, 0x28, 2, LOG_MARK); set(om);
        op(0x41, 0); gget(G_LOG); op(0x41, 0, 0x28, 2, LOG_AT, 0x6b); tee(mark); op(0x36, 2, LOG_MARK);
        op(0x41, 0, 0x41, 0, 0x36, 2, HELD_LEN);
        gget(G_D); op(0x41, 1, 0x6a); gset(G_D); outerMarks[memDepth++] = marks;
      }
      if (js) { jmark = newLocal(F64); call(IMP.tx_enter); set(jmark); jsDepth++; }
      const g = whose(); open.push({ fn: g, mem: r.mem, lost: V.lostLists(g).get(owner) });
      failAt.set(failLabel, loopCtx.length); fails.push(failLabel); try { run(); } finally { fails.pop(); open.pop(); if (js) jsDepth--; }
      if (js) call(IMP.tx_ok);
      if (r.mem) { memOk(memDepth - 1); memDepth--; }
      ok();
      end();   // closes failLabel's block: the failure path continues here
      if (r.mem) { outerMarks[memDepth] = marks; get(mark); call(H.unwind); gget(G_D); op(0x41, 1, 0x6b); gset(G_D); markBack(memDepth); }   // (`ok` can have put its own contexts' marks there)
      if (js) { get(jmark); call(IMP.tx_undo); }
      saved.forEach((l, i) => { get(copies[i]); set(l); });
    }
    const ptypes = sigOf(f).params;
    const kept = (l) => l < paramLocals ? ptypes[l] : locals[l - paramLocals], localType = (l) => (thin.has(l) ? I64 : kept(l));      // how it's kept, and what `get` gives
    const twin = (l) => (thin.has(l) ? newWord() : newLocal(kept(l)));

    // Branch on a condition without materialising &&/|| as values (much faster in loop headers).
    const isAndOr = (e) => e.kind === 'Bin' && (e.op === '&&' || e.op === '||');
    function condFalse(e, label) {       // jump to label when e is false
      if (e.kind === 'Unary' && e.op === '!') return condTrue(e.e, label);
      if (isAndOr(e) && e.op === '&&') { condFalse(e.l, label); condFalse(e.r, label); return; }
      if (isAndOr(e)) { const ok = {}; block([], ok); condTrue(e.l, ok); condFalse(e.r, label); end(); return; }
      expr(e); op(0x45, 0x0d, ...uleb(depthTo(label)));
    }
    function condTrue(e, label) {        // jump to label when e is true
      if (e.kind === 'Unary' && e.op === '!') return condFalse(e.e, label);
      if (isAndOr(e) && e.op === '||') { condTrue(e.l, label); condTrue(e.r, label); return; }
      if (isAndOr(e)) { const no = {}; block([], no); condFalse(e.l, no); condTrue(e.r, label); end(); return; }
      expr(e); op(0x0d, ...uleb(depthTo(label)));
    }
    // ---- strings and maps: JavaScript values, worked on through imports
    const failAt = new Map();   // where failures go -> how many loops are around that
    let jsDepth = 0;   // open failure contexts that started a JavaScript transaction (map writes)
    const loopCtx = [];   // for each loop around this code: jsDepth and memDepth outside it, and G_KEEP then if its rounds give memory back
    // `return`, `break` and `continue` out of failure contexts: what they wrote stays
    const leave = (js, mem) => { for (let i = js; i < jsDepth; i++) call(IMP.tx_ok); if (memDepth > mem) memOk(mem); };
    const outerMarks = [], markBack = (at) => { op(0x41, 0); get(outerMarks[at][0]); op(0x36, 2, LOG_MARK, 0x41, 0, 0x41, 0, 0x36, 2, HELD_LEN); get(outerMarks[at][1]); gset(G_NEW); get(outerMarks[at][2]); gset(G_SINCE); };   // LOG_MARK, G_NEW and G_SINCE as they were with `at` contexts open
    function memOk(at) {   // close the contexts that log writes, down to `at` of them; the outermost one forgets its log
      markBack(at);
      const d = newLocal(I32); gget(G_D); op(0x41, ...sleb(memDepth - at), 0x6b); tee(d); gset(G_D);
      get(d); op(0x45, 0x04, EMPTY); labels.push(null); op(0x41, 0, 0x28, 2, LOG_AT); gset(G_LOG); end();
    }
    const nullFails = () => { const r = newLocal(EXT); tee(r); op(0xd1, 0x04, EMPTY); labels.push(null); failNow(); end(); get(r); };
    const badFails = () => { call(IMP.bad); op(0x04, EMPTY); labels.push(null); failNow(); end(); };
    const toExt = (x) => {   // a value as JavaScript's String() of it, for '+'
      const k = tyOf(x).k;
      if (k === 'str') expr(x);
      else if (k === 'bool') { expr(x); call(IMP.sfrom_b); }
      else { as(x, F64); call(IMP.sfrom_n); }
    };
    function strBin(e) {
      if (T.text) { textBin(e); return; }
      const o = e.op;
      if (o === '+') { toExt(e.l); toExt(e.r); call(IMP.scat); return; }
      expr(e.l); expr(e.r);
      if (o === '==' || o === '!=') { call(IMP.seq); if (o === '!=') op(0x45); return; }
      call(IMP.scmp); op(0x41, 0, { '<': 0x48, '<=': 0x4c, '>': 0x4a, '>=': 0x4e }[o]);
    }
    const mapVal = (t) => t.of.k;
    // ---- text in memory
    const textKid = (e) => e.kind === 'Call' && e.callee.builtin && e.callee.name === 'str' && e.$local === undefined && ['int', 'bool', 'str'].includes(e.args[0].ty.k) ? textKid(e.args[0]) : e;
    // what a chain of '+' joins, from left to right; what is known now already joined
    function pieces(e, out = []) {
      e = textKid(e);
      if (e.kind === 'Bin' && e.op === '+' && e.$local === undefined && !oldAt.has(e) && (e.l.ty.k === 'str' || e.r.ty.k === 'str')) { pieces(e.l, out); return pieces(e.r, out); }
      const known = e.$local !== undefined ? null : e.kind === 'Str' ? e.value : e.kind === 'Bool' ? String(!!e.value) : e.kind === 'Num' && e.ty.k === 'int' ? String(e.value) : null, last = out[out.length - 1];
      if (known !== null && last && last.known !== undefined) last.known += known; else out.push(known !== null ? { known } : { e, k: tyOf(e).k });
      return out;
    }
    const pushText = (p) => {
      if (p.known !== undefined) op(0x41, ...sleb(env.textAt(p.known)));
      else if (p.k === 'bool') { op(0x41, ...sleb(env.textAt('true')), 0x41, ...sleb(env.textAt('false'))); expr(p.e); op(0x1b); }
      else if (p.k === 'float') { as(p.e, F64); call(IMP.x_str); }
      else { expr(p.e); if (p.k === 'int') call(H.tfromi); }
    };
    function join(e) {
      const ps = pieces(e).filter((p) => p.known !== '');
      if (!ps.length) { pushText({ known: '' }); return; }
      if (ps.length === 1) { pushText(ps[0]); return; }
      if (ps.length === 2) { pushText(ps[0]); if (ps[1].k === 'int') { expr(ps[1].e); call(H.tcati); } else { pushText(ps[1]); call(H.tcat); } return; }
      // three or more: straight into one new text, if it's going to be a short one
      let room = 0; const p = newLocal(I32), n = newLocal(I32), at = ps.map((x) => { if (x.known !== undefined) { room += x.known.length; return -1; } const l = newLocal(x.k === 'int' ? I64 : I32); if (x.k === 'int') { room += 20; expr(x.e); } else pushText(x); set(l); return l; });
      op(0x41, ...sleb(room)); ps.forEach((x, i) => { if (at[i] >= 0 && x.k !== 'int') { get(at[i]); op(0x28, 2, 0, 0x6a); } }); tee(n);
      const again = (x, i) => { if (at[i] < 0) pushText(x); else get(at[i]); };
      op(0x41, ...sleb(V.wasmText.JOIN), 0x49, 0x04, I32); labels.push(null);
      get(n); op(0x41, 1, 0x74, 0x41, 24, 0x6a); call(H.alloc); tee(p); get(p); op(0x41, 8, 0x6a);
      ps.forEach((x, i) => { again(x, i); call(x.k === 'int' ? H.tint : H.tput); }); call(H.tend); op(0x05);
      ps.forEach((x, i) => { again(x, i); if (x.k === 'int') { if (i) call(H.tcati); else call(H.tfromi); } else if (i) call(H.tcat); }); end();
    }
    // s[i] as the number of its letter: fails when i is out of range
    function letterAt(e) {
      const u = newLocal(I32); expr(e.obj); exact(e.idx); call(H.tunit); tee(u); op(0x41, 0, 0x48, 0x04, EMPTY); labels.push(null); failNow(); end(); get(u);
    }
    function textBin(e) {
      const o = e.op;
      if (o === '+') { join(e.kind ? e : { ...e, kind: 'Bin' }); return; }   // (`s += x` makes one without a kind)
      if (o === '==' || o === '!=') {
        const isLit = (x) => x.kind === 'Str' && x.$local === undefined, [x, lit] = isLit(e.r) ? [e.l, e.r] : isLit(e.l) ? [e.r, e.l] : [];
        if (lit && lit.value.length === 1 && x.kind === 'Index' && x.obj.ty.k === 'str' && !oldAt.has(x)) { letterAt(x); op(0x41, ...sleb(lit.value.charCodeAt(0)), o === '==' ? 0x46 : 0x47); return; }
        if (lit && lit.value === '') { expr(x); op(0x28, 2, 0); if (o === '==') op(0x45); else op(0x41, 0, 0x47); return; }
        expr(e.l); expr(e.r); call(H.teq); if (o === '!=') op(0x45); return;
      }
      expr(e.l); expr(e.r); call(H.tcmp); op(0x41, 0, { '<': 0x48, '<=': 0x4c, '>': 0x4a, '>=': 0x4e }[o]);
    }
    function textCall(e) {   // a builtin that works on text or maps in memory; true if it was one
      const n = e.callee.name, a = e.args, k0 = a[0] && a[0].ty && a[0].ty.k;
      if (n === 'len' && isRef(a[0].ty)) { expr(a[0]); op(0x28, 2, 0, 0xad); return true; }
      if (n === 'str') { if (k0 === 'float') { as(a[0], F64); call(IMP.x_showf); } else join(e); return true; }
      if (n === 'concat' && k0 === 'str') { join({ kind: 'Bin', op: '+', l: a[0], r: a[1], ty: e.ty }); return true; }
      if (n === 'slice' && k0 === 'str') { const p = newLocal(I32); expr(a[0]); exact(a[1]); exact(a[2]); call(H.tslice); tee(p); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); get(p); return true; }
      const d = TCALLS[n];
      if (!d) return false;
      if (n === 'code' && a[0].kind === 'Index' && a[0].obj.ty.k === 'str') { letterAt(a[0]); op(0xad); return true; }
      if (d[4]) {              // JavaScript may have to look at it
        const ls = a.map((x) => { const l = newLocal(I32); expr(x); set(l); return l; }), rt = { to_int: I64, to_float: F64 }[n] || I32, r = newLocal(rt), ask = (yes) => { op(0x04, EMPTY); labels.push(null); yes(); end(); };
        ls.forEach(get); if (n === 'lower' || n === 'upper') op(0x41, ...sleb(n === 'lower' ? 65 : 97)); call(H[d[2]]); set(r);
        if (rt === I64) { get(r); op(0x42, ...sleb64(V.wasmText.ASK), 0x57); ask(() => { get(r); op(0x42, ...sleb64(V.wasmText.NONE), 0x51); ask(failNow); ls.forEach(get); call(IMP[d[4]]); badFails(); toSafeInt(); set(r); }); }
        else { get(r); if (rt === F64) { get(r); op(0x62); } else op(0x45); ask(() => { ls.forEach(get); call(IMP[d[4]]); if (d[3]) badFails(); set(r); }); }
        get(r); return true;
      }
      a.forEach((x) => expr(x));
      if (n === 'keys' || n === 'values') op(0x41, n === 'keys' ? 0 : 8);
      call(H[d[2]]); if (n === 'has') op(0x45, 0x45);
      if (d[3]) { const v = newLocal(I64); tee(v); op(0x42, 0, 0x53, 0x04, EMPTY); labels.push(null); failNow(); end(); get(v); }
      return true;
    }
    // the entries of a map that are looked up once: `m[k] = (m[k] or 0) + 1` asks for the same one twice
    const found = new Map(), same = (a, b) => (a.kind === 'Ident' && b.kind === 'Ident' && a.rec === b.rec && !!a.rec && !a.rec.byRef) || (a.kind === 'Str' && b.kind === 'Str' && a.value === b.value);
    const calm = (e) => ['Num', 'Bool', 'Str', 'Ident'].includes(e.kind) || ((e.kind === 'Bin' || e.kind === 'Or') && calm(e.l) && calm(e.r)) || (e.kind === 'Unary' && calm(e.e)) || (e.kind === 'Index' && calm(e.obj) && calm(e.idx))
      || (e.kind === 'Call' && !!e.callee.builtin && e.callee.name !== 'pop' && e.args.every(calm));   // changes nothing
    function entryOf(e) {    // m[k]'s entry, or 0, in a local
      if (found.has(e)) return found.get(e);
      const p = newLocal(I32); expr(e.obj); expr(e.idx); call(H.mfind); set(p); return p;
    }
    function textMapSet(s) {
      const t = s.target, vt = T.tys(t.obj.ty.of), k = mapVal(t.obj.ty), m = newLocal(I32), key = newLocal(I32), val = newLocal(vt[0]), en = newLocal(I32);
      expr(t.obj); set(m); expr(t.idx); set(key);
      const find = () => { get(m); get(key); call(H.mfind); set(en); };
      const here = [], steady = calm(s.value), look = (e) => { if (e.kind === 'Index' && e.obj.ty.k === 'map' && same(e.obj, t.obj) && same(e.idx, t.idx)) here.push(e); else ['l', 'r', 'e', 'obj', 'idx'].forEach((x) => { if (e[x]) look(e[x]); }); if (e.args) e.args.forEach(look); };
      if (steady) look(s.value);
      if (s.op === '=') { if (here.length) { find(); here.forEach((e) => found.set(e, en)); } as(s.value, vt); here.forEach((e) => found.delete(e)); set(val); if (!here.length) find(); }
      else {
        find(); get(en); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); here.forEach((e) => found.set(e, en));
        const cur = newLocal(vt[0]); loadLeaf(en, 8, k); set(cur);
        if (vt[0] === F64) { get(cur); as(s.value, F64); op({ '+=': 0xa0, '-=': 0xa1, '*=': 0xa2, '/=': 0xa3 }[s.op]); }
        else bin({ op: s.op[0], l: { kind: 'Ident', ty: t.obj.ty.of, rec: null, $local: cur }, r: s.value, ty: t.obj.ty.of, idiv: s.op === '/=' || s.op === '%=' }, vt[0]);
        here.forEach((e) => found.delete(e)); set(val); if (!steady) find();
      }
      get(en); op(0x45, 0x04, EMPTY); labels.push(null); get(m); get(key); call(H.madd); set(en); end();
      storeLeaf(en, 8, k, val, !bare());
    }
    // ---- lists that a loop makes longer ----
    // Reading how long a list is, right after the last push has written that, takes several times as long as everything else that a push does. So while such a loop
    // runs (V.growing says for which lists nothing else can change it), that stays in a register, with the address where the next one goes, and where the room for
    // them ends. What's in memory is always right too. (`tidyRound` moves none of these: they're older than the loop, or it would be the loop that gives them another
    // list, and once one gets new room in the loop, all there is stays.)
    const growing = new Map();      // the list -> { rec, a: the local with its address, len, end, stop, alone: a local that says whether it's another list than the others here, or null, stride }
    function lookAgain({ rec, a, len, end: at, stop, alone, stride }) {      // (stop is 0 if each push has to be noted, because a failure could undo it: then none is quick)
      get(a); op(0x28, 2, 8); get(a); op(0x28, 2, 0); tee(len); times(stride); op(0x6a); set(at);
      get(a); op(0x28, 2, 8); get(a); op(0x28, 2, 4); times(stride); op(0x6a); const sure = quiet(rec); if (!sure || alone !== null) { op(0x41, 0); if (!sure) { get(a); gget(G_NEW); op(0x4f); } if (alone !== null) get(alone); if (!sure && alone !== null) op(0x71); op(0x1b); } set(stop);
    }
    function growStart(s) {
      const l = V.growing(s, (r) => !r.packed && slot.has(r) && !!slot.get(r).locals && elemLeaves(r.type).length <= 3).filter((r) => !growing.has(r));
      const made = l.map((r) => ({ rec: r, a: slot.get(r).locals[0], len: newLocal(I32), end: newLocal(I32), stop: newLocal(I32), alone: null, stride: arrStride(r.type) })), like = (g) => made.filter((x) => x !== g && V.showType(x.rec.type) === V.showType(g.rec.type));
      for (const g of made) if (like(g).length) { g.alone = newLocal(I32); like(g).forEach((x, i) => { get(g.a); get(x.a); op(0x47); if (i) op(0x71); }); set(g.alone); }
      for (const g of made) { growing.set(g.rec, g); lookAgain(g); (env.growing = env.growing || new Set()).add(`${f.name}: ${g.rec.name.replace(/\$.*/, '')}`); } return () => { for (const g of made) growing.delete(g.rec); };
    }
    // ---- rounds that give back the memory they took ----
    // At the end of a round, what it took is no longer needed if it stored no address in a variable from outside
    // (seen here), nor in memory older than the round (noted in G_KEEP as it runs).
    const makes = (n) => {   // could it take memory that's soon no longer needed?
      if (!n || typeof n !== 'object') return false;
      if (Array.isArray(n)) return n.some(makes);
      if (n.kind === 'Array' || (n.kind === 'Call' && !(n.callee.builtin && ['len', 'has', 'code', 'starts_with', 'ends_with', 'find', 'push', 'pop', 'sort', 'remove', '$room', '$longer', '$same', ...V.FROM_BYTES.keys(), ...V.INTO_BYTES.keys()].includes(n.callee.name) && !n.args.some(makes)) && !(n.callee.builtin && CALLS.has(n.callee.name) && !n.args.some(makes)))) return true;
      if ((n.kind === 'Bin' && n.op === '+' && T.isText(n.ty)) || (n.kind === 'Index' && T.isText(n.obj.ty)) || (n.kind === 'EnumLit' && n.args.length && T.isBoxed(n.ty))) return true;
      for (const k in n) if (!NOT_CODE.has(k) && makes(n[k])) return true;
      return false;
    };
    function leftBehind(s) {      // the variables from outside that get an address in the loop, or null if its rounds take no memory
      if (!T.text || bopts.noGiveBack || !(makes(s.body) || (s.cond && makes(s.cond)))) return null;
      const own = new Set(), changed = new Set(), root = (e) => e.kind === 'Ident' ? e.rec : e.kind === 'Field' ? root(e.obj) : null;
      const lent = (r) => (s.byRef && r === s.rec) || !!(slot.get(r) || {}).ref;      // `for &x in xs`: a place in the list, so memory
      const walk = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if (n.kind === 'Let' || n.kind === 'For' || n.bind) own.add(n.rec);
        if (n.kind === 'Match') n.arms.forEach(a => (a.pat.recs || []).forEach(r => own.add(r)));
        const t = n.kind === 'Assign' ? n.target : n.kind === 'Ref' ? n.e : null, x = t && root(t);
        if (x && !lent(x) && T.holdsAddr(t.ty || x.type)) changed.add(x);
        for (const k in n) if (!NOT_CODE.has(k)) walk(n[k]);
      };
      walk(s.body); if (s.cond) walk(s.cond); return [...changed].filter(x => !own.has(x));
    }
    const givesBack = (s) => { const l = leftBehind(s); return !!l && !l.length; };
    // The others leave something behind in every round: what those variables had before. When a loop has taken enough, all that they still
    // lead to moves together, and the rest is free again (tidy.js). Between rounds nothing else knows an address from after the loop began.
    function tidyStart(s, ctx) {
      const left = leftBehind(s); if (!left || !left.length || ctx.find || ctx.far || left.some((r) => T.isMap(r.type) || r.packed || !slot.has(r))) return;
      ctx.moves = left.flatMap((r) => T.flat(r.type).flatMap((l, i) => slot.get(r).locals && ADDRESS.has(l.k) ? [[slot.get(r).locals[i], sortOf(l, T, env, true)]] : []));
      if (ctx.st !== undefined) V.stuckVars(s, T.decls).forEach((r, k) => { if (T.isText(r.type)) ctx.moves.push([ctx['p' + k], sortOf({ k: 'str' }, T, env, true)]); });
      ctx.base = newLocal(I32); ctx.keep = newLocal(I32); ctx.most = newLocal(I32);
      gget(G_KEEP); set(ctx.keep); op(0x41, ...sleb(-1)); gset(G_KEEP); gget(G_HEAP); tee(ctx.base); op(0x41, ...sleb(V.TIDY_LEAST), 0x6a); set(ctx.most);
    }
    function tidyRound({ base, keep, most, moves }) {
      if (base === undefined) return;
      const from = newLocal(I32); gget(G_HEAP); get(most); op(0x4b, 0x04, EMPTY); labels.push(null);
      get(base); call(H.tidyfrom); tee(from); get(base); op(0x46, 0x04, EMPTY); labels.push(null);
      for (const [l, sort] of moves) { get(l); op(0x41, ...sleb(sort)); call(H.tidymove); put(l); }      // (where they will be: only then can anybody look there)
      call(H.tidydone); moves.forEach(([l]) => refill(l)); op(0x05); get(from); set(base); keepLeast(keep); gget(G_KEEP); set(keep); op(0x41, ...sleb(-1)); gset(G_KEEP); end();
      get(base); call(H.tidynext); set(most); end();
    }
    const keepLeast = (l) => { gget(G_KEEP); get(l); gget(G_KEEP); get(l); op(0x49, 0x1b); gset(G_KEEP); };
    const walkNote = (m) => { get(m); op(0x41, 12, 0x6a); call(H.note); };   // a failure in a walk ends it
    const leaveKeep = (n) => loopCtx.slice(loopCtx.length - n).forEach(c => { if (c[2] !== undefined) keepLeast(c[2]); });   // out of n loops in the middle of a round
    function roundBack() {
      const top = newLocal(I32), keep = newLocal(I32);
      gget(G_HEAP); set(top); gget(G_KEEP); set(keep); op(0x41, ...sleb(-1)); gset(G_KEEP);
      return { keep, done() { gget(G_KEEP); get(top); op(0x4f, 0x04, EMPTY); labels.push(null); get(top); gset(G_HEAP); end(); keepLeast(keep); } };
    }
    function mapGet(e) {   // m[k]: fails when the key isn't there
      if (T.text) { const p = entryOf(e); get(p); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); loadLeaf(p, 8, mapVal(e.obj.ty)); return; }
      expr(e.obj); expr(e.idx);
      const k = mapVal(e.obj.ty);
      if (k === 'str') { call(IMP.m_gets); nullFails(); return; }
      if (k === 'bool') { call(IMP.m_getb); badFails(); return; }
      call(IMP.m_getn); badFails(); if (k === 'int') toSafeInt();
    }
    function mapSet(m, key, val, k) {   // locals holding the map, the key and the value
      get(m); get(key); get(val);
      if (k === 'str') call(IMP.m_sets); else if (k === 'bool') call(IMP.m_setb); else { if (k === 'int') op(0xb9); call(IMP.m_setn); }
    }
    function refCall(e, ts) {   // a string or map builtin; true if it was one
      if (T.text) return textCall(e);
      const c = e.callee, n = c.name, a = e.args, k0 = a[0] && a[0].ty && a[0].ty.k;
      if (n === 'len' && isRef(a[0].ty)) { expr(a[0]); call(k0 === 'str' ? IMP.slen : IMP.m_len); op(0xb0); return true; }
      if (n === 'str') {
        if (k0 === 'str') expr(a[0]); else if (k0 === 'bool') { expr(a[0]); call(IMP.sfrom_b); }
        else if (k0 === 'float') { as(a[0], F64); call(IMP.sshowf); } else { as(a[0], F64); call(IMP.sfrom_n); }
        return true;
      }
      if (n === 'slice' && k0 === 'str') { expr(a[0]); as(a[1], F64); as(a[2], F64); call(IMP.s_slice); nullFails(); return true; }
      if (n === 'concat' && k0 === 'str') { expr(a[0]); expr(a[1]); call(IMP.scat); return true; }
      const d = SCALLS[n];
      if (!d) return false;
      const [kinds, res, imp, failing] = d;
      a.forEach((x, i) => { if (kinds[i] === 'n') as(x, F64); else expr(x); });
      call(IMP[imp]);
      if (res === 's' && failing) nullFails();
      if ((res === 'n' || res === 'f') && failing) badFails();
      if (res === 'n') toSafeInt();
      return true;
    }
    const zeroLeaf = (k) => { if (k === 'int') op(0x42, 0); else if (k === 'bool' || ADDRESS.has(k)) op(0x41, 0); else op(0x44, ...f64(0)); };
    // match: the case number picks the arm; an arm's names are copies of that case's leaves
    function matchx(e, ts) {
      const valued = ts.length > 0;
      if (!valued) ts = [];
      const all = temps(T.tys(e.subj.ty)); expr(e.subj); popTo(all);
      const name = e.subj.ty.name, box = T.isBoxed(e.subj.ty), several = box && severalFull(name), cases = T.edecls.get(name).variants.length;
      if (several) { all.push(newLocal(I32)); get(all[0]); op(0x28, 2, 0); get(all[0]); get(all[0]); op(0x41, ...sleb(cases), 0x4f, 0x1b); set(all[1]); }      // which case: the first thing in there, or the value itself (there's always something at small addresses)
      const arm = (a) => {
        const p = a.pat;
        if (box && !p.wild && p.recs) {
          T.boxCase(name, p.idx).fields.forEach(({ leaves }, k) => {
            const r = p.recs[k]; if (!r || !usesAny(a.body, new Set([r]))) return;
            const sl = recSlot(r); leaves.forEach((l, j) => { get(all[0]); boxAt(l, false); set(sl.locals[j]); });
          });
        } else if (!p.wild && p.recs) {
          const { start, fields } = T.caseRange(name, p.idx);
          let at = start;
          fields.forEach((fl, k) => {
            const r = p.recs[k];
            if (r) { const sl = recSlot(r); all.slice(at, at + fl.n).forEach((src, j) => { get(src); set(sl.locals[j]); }); }
            at += fl.n;
          });
        }
        if (a.body.kind === 'Block') { if (valued) valueBlockBody(a.body, ts); else stmts(a.body); }
        else if (valued) as(a.body, ts);
        else stmt({ kind: 'ExprStmt', expr: a.body });
      };
      const arms = e.arms.filter(a => !a.pat.wild), wild = e.arms.find(a => a.pat.wild);
      const go = (i) => {
        if (i >= arms.length) { if (wild) arm(wild); else op(0x00); return; }
        if (i === arms.length - 1 && !wild) { arm(arms[i]); return; }
        const idx = arms[i].pat.idx;
        if (!box) { get(all[0]); op(0x42, ...sleb64(idx), 0x51); }
        else if (several) { get(all[1]); op(0x41, ...sleb(idx), 0x46); }
        else if (T.boxCase(name, idx).all.length) { get(all[0]); op(0x41, ...sleb(cases), 0x4f); }
        else { get(all[0]); op(0x41, ...sleb(idx), 0x46); }
        op(0x04, ...bt(ts)); labels.push(null);
        arm(arms[i]); op(0x05); go(i + 1); end();
      };
      go(0);
    }
    // == on structs: all their leaves equal (a case of an enum in one has zeros where the other cases' are); on enums: the same case, and
    // that case's leaves equal
    function valueEq(e) {
      if (T.isBoxed(e.l.ty)) {
        const bare = (x) => x.kind === 'EnumLit' && !x.args.length;
        if (bare(e.l) || bare(e.r)) { const [x, y] = bare(e.r) ? [e.l, e.r] : [e.r, e.l]; expr(x); op(0x41, ...sleb(y.idx), e.op === '==' ? 0x46 : 0x47); return; }
        expr(e.l); expr(e.r); call(sameBox(e.l.ty.name, T, env)); if (e.op === '!=') op(0x45); return;
      }
      const n = T.tys(e.l.ty), a = temps(n), b = temps(n);
      expr(e.l); popTo(a); expr(e.r); popTo(b);
      const leaves = T.flat(e.l.ty), en = T.edecls.get(e.l.ty.name), same = (j) => { get(a[j]); get(b[j]); if (leaves[j].k === 'str') call(H.teq); else if (leaves[j].k === 'box') call(sameBox(leaves[j].t.name, T, env)); else op(leaves[j].k === 'int' ? 0x51 : leaves[j].k === 'bool' ? 0x46 : 0x61); };
      if (e.l.ty.k === 'struct') { leaves.forEach((_, j) => { same(j); if (j) op(0x71); }); if (e.op === '!=') op(0x45); return; }
      same(0);
      en.variants.forEach((v, vi) => {
        const { start, fields } = T.caseRange(e.l.ty.name, vi);
        const count = fields.reduce((x, f) => x + f.n, 0);
        if (!count) return;
        get(a[0]); op(0x42, ...sleb64(vi), 0x52);   // not this case, or ...
        for (let j = start; j < start + count; j++) { same(j); if (j > start) op(0x71); }   // and
        op(0x72);   // or
        op(0x71);   // and with the result so far
      });
      if (e.op === '!=') op(0x45);
    }
    // Dividing whole numbers, `e.l / e.r` or `e.l % e.r`. A processor's divide is slow, and V8 only avoids it for a fixed number
    // on the right, with some work for signs. Not below 0, small, or by 2^k or 2^k - 1: there are cheaper ways.
    function divide(e, rem) {
      const c = e.r.kind === 'Num' && e.r.value !== 0 ? e.r.value : null, [lo, hi] = env.R.of(e.l), top = Math.min(hi, most(e.l));   // top: the most it can be
      const n = (x) => op(0x42, ...sleb64(x)), DIV = rem ? 0x81 : 0x7f, half = (a, b) => { a(); op(0xa7); b(); op(0xa7, rem ? 0x70 : 0x6e, 0xad); }, W = 2 ** 32;    // half: 32 bits wide, which takes half the time
      if (c === null) {
        const a = newLocal(I64), b = newLocal(I64), l = () => get(a), r = () => get(b), [from, to] = env.R.of(e.r);
        expr(e.l); set(a); expr(e.r); set(b);
        if (from <= 0 && to >= 0 && !surely(e)) { r(); op(0x50, 0x04, EMPTY); labels.push(null); failNow(); end(); }
        if (lo >= 0 && top < W && from >= 0 && to < W) { half(l, r); return; }
        if (hi < 0 || to < 0) { l(); r(); op(DIV); return; }
        l(); r(); op(0x84); n(32); op(0x88, 0x50, 0x04, I64); labels.push(null); half(l, r); op(0x05); l(); r(); op(DIV); end(); return;
      }
      if (rem || most(e.l) / Math.abs(c) <= SAFE) exact(e.l); else expr(e.l);
      const k = V.log2(c), k1 = V.log2(c + 1);
      if (k >= 0 && halves.has(e)) { n(k); op(0x87); return; }
      if (lo < 0 || c < 0) { n(c); op(DIV); return; }
      if (rem && top < c) return;
      if (k >= 0) { if (rem) { n(c - 1); op(0x83); } else { n(k); op(0x88); } return; }
      if (rem && k1 > 0 && Math.floor(top / 2 ** k1) < c) {         // x = h * 2^k + l, so h + l has the same remainder; and that's less than two times c
        const x = newLocal(I64); tee(x); n(c); op(0x83); get(x); n(k1); op(0x88, 0x7c); n(c); op(0x7d); tee(x); n(63); op(0x87); n(c); op(0x83); get(x); op(0x7c); return;
      }
      if (top < 2 ** 31 && c < 2 ** 31) {     // times 2^p / c, rounded up: exact this far
        const p = 63 - Math.clz32(c), m = Number((1n << BigInt(p)) / BigInt(c)) + 1, x = newLocal(I64);
        if (rem) { tee(x); get(x); } n(m); op(0x7e); n(p); op(0x88); if (rem) { n(c); op(0x7e, 0x7d); } return;
      }
      n(c); op(DIV);
    }
    function bin(e, t, node = e) {   // node: what the program wrote ('x += 1' comes here as x + 1)
      const o = e.op, lt = T.tys(e.l.ty)[0], rt = T.tys(e.r.ty)[0];
      if ((o === '==' || o === '!=') && T.named(e.l.ty)) return valueEq(e);
      if ((e.l.ty && e.l.ty.k === 'str') || (e.r.ty && e.r.ty.k === 'str')) return strBin(e);
      if (o === '&&' || o === '||') {
        expr(e.l); op(0x04, I32); labels.push(null);
        if (o === '&&') { expr(e.r); op(0x05, 0x41, 0); } else { op(0x41, 1, 0x05); expr(e.r); }
        end(); return;
      }
      const ints = lt === I64 && rt === I64;
      if (o === '==' || o === '!=') {
        if (lt === I32 && rt === I32) { expr(e.l); expr(e.r); op(o === '==' ? 0x46 : 0x47); return; }
        const d = ints && e.r.kind === 'Num' && e.r.value === 0 && e.l.kind === 'Bin' && e.l.op === '%' && e.l.idiv && e.l.r.kind === 'Num' && !oldAt.has(e.l) ? V.log2(e.l.r.value) : -1;
        if (d > 0) { exact(e.l.l); op(0x42, ...sleb64(e.l.r.value - 1), 0x83, 0x50); if (o === '!=') op(0x45); return; }      // nothing left of 2^d: the lowest bits are 0, whatever the sign
        if (ints && in32(e.l, e.r)) { low(e.l); low(e.r); op(o === '==' ? 0x46 : 0x47); return; }
        if (ints) { exact(e.l); exact(e.r); op(o === '==' ? 0x51 : 0x52); return; }
        as(e.l, F64); as(e.r, F64); op(o === '==' ? 0x61 : 0x62); return;
      }
      const cmp = { '<': [0x53, 0x63], '>': [0x55, 0x64], '<=': [0x57, 0x65], '>=': [0x59, 0x66] }[o];
      if (cmp) { if (ints && in32(e.l, e.r)) { low(e.l); low(e.r); op({ '<': 0x48, '>': 0x4a, '<=': 0x4c, '>=': 0x4e }[o]); } else if (ints) { exact(e.l); exact(e.r); op(cmp[0]); } else { as(e.l, F64); as(e.r, F64); op(cmp[1]); } return; }
      if (BITS[o] || (ints && in32(e))) { low(e); op(0xac); return; }
      if (t === I64) {
        if (e.idiv) return divide(e, o === '%');
        const tested = nest && nest.nsw.has(node);   // its whole range was tested before the loop
        if (tested) { expr(e.l); expr(e.r); op({ '+': 0x7c, '-': 0x7d, '*': 0x7e }[o]); return; }
        const x = most(e.l), y = most(e.r), fits = step(o, x, y) <= FITS, side = fits ? exact : expr;   // one check for all of it
        const sure = size(env.R.bin(o, e.l, e.r)) < SAFE;                                              // or none
        if (o === '*' && fits) { exact(e.l); exact(e.r); op(0x7e); if (!sure) checkSafe(null); return; }
        if (o === '*') {
          const a = newLocal(I64), b = newLocal(I64);
          expr(e.l); set(a); expr(e.r); set(b);
          get(a); get(b); op(0x84, 0x42, 31, 0x88, 0x50, 0x04, EMPTY); labels.push(null);         // both from 0 to 2^31: 64 bits hold the answer, which is easy to check
          get(a); get(b); op(0x7e, 0x42, 53, 0x88, 0x50, 0x45); bailIf(); op(0x05);
          get(a); op(0xb9); get(b); op(0xb9, 0xa2, 0x99, 0x44, ...f64(SAFE), 0x64); bailIf(); end();
          get(a); get(b); op(0x7e); return;
        }
        const k = !unchecked(e.l) && e.r.kind === 'Num' && Math.abs(e.r.value) < 2 ** 31 ? (o === '+' ? e.r.value : -e.r.value) : null;
        side(e.l); side(e.r); op(o === '+' ? 0x7c : 0x7d); if (!sure) checkSafe(k); return;
      }
      as(e.l, F64); as(e.r, F64);
      if (o === '%') { call(IMP.fmod); return; }
      op({ '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3 }[o]);
    }
    // ---- small functions in place of their calls: V8 doesn't do this for WebAssembly by itself ----
    // The arguments go into locals, `return` jumps to the end, and a failure is the caller's own failure.
    let placed = [];   // the functions being emitted in place, outermost first: { fn, end }
    const canPlace = (g) => !bopts.noInline && placed.length < 4 && !placed.some(p => p.fn === g) && smallFn(g);
    // The function itself in place of its own calls: copies with variables of their own. If its calls count a number down (calls.js),
    // copies go into copies as far as there's room, otherwise one deep. Where no copy goes, `first` goes before the call.
    const self = bopts.noInline ? null : V.selfCalls(f), weight = self && smallFn(f) && self.others.reduce((n, g) => n + (+smallFn(g) || 0), smallFn(f));
    const room = weight && self.steps ? V.countDown([...self.steps.values()], 350 / weight) : 0;
    function placeSelf(e) {
      const at = placed.length ? placed[placed.length - 1] : { fn: f, left: room }, by = self.steps && self.steps.get(e);
      if (at.called) return false;
      if (at.fn === f && room > 0 ? at.left >= by : canPlace(f)) { inPlace(f, e.args, { left: at.left - by }); return true; }
      if (at.fn !== f || !self.first || (placed.length && self.calls.length > 4)) return false;
      inPlace(f, e.args, { body: self.first, called: true }); return true;
    }
    function inPlace(g, args, how = {}) {
      const still = (a) => a.kind === 'Num' || a.kind === 'Bool' || a.kind === 'Ident' || (a.kind === 'Bin' && still(a.l) && still(a.r)) || (a.kind === 'Unary' && still(a.e)) || (a.kind === 'Field' && still(a.obj));
      const own = new Map(), quiet = args.every(still); looksInto(g);
      args.forEach((a, i) => {
        const pr = g.params[i], ts = T.tys(pr.type), at = a.kind === 'Ident' && !a.$local && !a.constPI && a.rec && !a.rec.wasmConst && slot.get(a.rec);
        // a variable is used where it is, if nothing can change it meanwhile
        if (quiet && at && at.locals && !oldAt.has(a) && T.tys(a.rec.type).join() === ts.join()) { own.set(pr.rec, { locals: at.locals }); return; }
        own.set(pr.rec, { locals: handed(a, ts, needs(g, i), (ls) => viewed(pr.rec, ls)) });
      });
      const had = new Set(slot.keys()), mine = g === f && [...slot], outerNest = nest, ts = T.tys(g.sig.ret), here = { ...how, fn: g, end: {} }, body = how.body || g.body;
      if (mine) slot.clear();
      for (const [rec, sl] of own) slot.set(rec, sl);
      nest = null; placed.push(here); block(ts, here.end);
      try { if (ts.length) valueBlockBody(body, ts); else stmts(body); } finally { placed.pop(); nest = outerNest; }
      end();
      if (mine) { slot.clear(); mine.forEach(([rec, sl]) => slot.set(rec, sl)); return; }
      for (const rec of [...slot.keys()]) if (!had.has(rec)) slot.delete(rec);
    }
    // A built-in function that makes bytes, or looks into them; true if it was one
    function bytesCall(e) {
      const n = e.callee.name, a = e.args, first = a[0] && a[0].ty, fail = () => { op(0x04, EMPTY); labels.push(null); failNow(); end(); };
      const into = (x, t) => { const l = newLocal(t); if (t === I64) exact(x); else as(x, t); set(l); return l; }, st = (p, off, v, ins = [0x36, 2]) => { get(p); v(); op(...ins, off); };
      const fresh = (size) => { const p = newLocal(I32); op(0x41, ...sleb(size), 0x41, 0); call(H.bnew); set(p); return p; };      // (not cleared)
      if (n === 'new_bytes') {      // below 0: none; too many for memory: JavaScript says so
        const l = into(a[0], I64); get(l); op(0x42, ...sleb64(2 ** 30), 0x55); bailIf();
        get(l); op(0x42, 0); get(l); op(0x42, 0, 0x55, 0x1b, 0xa7, 0x41, 1); call(H.bnew); return true;
      }
      if (n === 'embed_bytes') {      // a copy of what lies among the constants
        const all = Uint8Array.from(atob(e.embedded), (c) => c.charCodeAt(0)), p = fresh(all.length);
        get(p); op(0x41, 16, 0x6a, 0x41, ...sleb(env.fileAt(e.embedded, all)), 0x41, ...sleb(all.length), 0xfc, 10, 0, 0); get(p); return true;
      }
      if (n === 'bytes_from') {
        if (a[0].kind !== 'Array') { expr(a[0]); call(H.bfrom); return true; }
        const ls = a[0].items.map((x) => { const l = newLocal(I64); as(x, I64); set(l); return l; }), p = fresh(ls.length); ls.forEach((l, i) => { get(p); get(l); op(0x3c, 0, ...uleb(16 + i)); }); get(p); return true;
      }
      // a float as it lies in bytes, as a whole number (what's no number looks the same everywhere), and where it goes
      const putFloat = (l, size, off = 0) => { if (size === 4) { get(l); op(0xb6, 0xbc, 0x41, ...sleb(0x7fc00000)); } else { get(l); op(0xbd, 0x42, ...sleb64(0x7ff8000000000000n)); } get(l); get(l); op(0x61, 0x1b, size === 4 ? 0x36 : 0x37, 0, ...uleb(off)); };
      if (n === 'f32_bytes' || n === 'f64_bytes') { const size = n === 'f32_bytes' ? 4 : 8, l = into(a[0], F64), p = fresh(size); get(p); putFloat(l, size, 16); get(p); return true; }
      if (n === 'bytes_of') { expr(a[0]); call(H.bof); return true; }
      if (!isBytes(first)) return false;
      const at = !oldAt.has(a[0]) && isPlace(a[0]) && place(a[0]), w = at && at.locals ? views.get(at.locals[0]) : null;
      if (n === 'len') { if (w) get(w.len); else { expr(a[0]); op(0x35, 2, 0); } return true; }
      if (n === 'text') { const b = into(a[0], I32), t = newLocal(I32); get(b); call(H.btext); tee(t); op(0x45, 0x04, EMPTY); labels.push(null); get(b); op(0x28, 2, 8); get(b); op(0x28, 2, 0); call(IMP.x_text); set(t); end(); get(t); return true; }
      // Pieces of bytes. later: what's worked out before anybody looks at them
      const some = (x, later) => { const p = !oldAt.has(x) && isPlace(x) && !rebinds(later) && place(x), v = p && p.locals ? views.get(p.locals[0]) : null, b = v ? p.locals[0] : into(x, I32); return { b, data: () => { if (v) get(v.data); else { get(b); op(0x28, 2, 8); } }, len: () => { if (v) get(v.len); else { get(b); op(0x35, 2, 0); } } }; };
      const many = (size) => { if (typeof size === 'number') op(0x42, ...sleb64(size)); else get(size.l); }, there = surely(e) || vouched.has(e) || (!!nest && nest.ok.has(e)), piece = (x, i, size, idx) => {      // where the piece from place i on lies: fails if it isn't all there
        const at = newLocal(I32); if (!there) { const low = env.R.of(idx)[0] >= 0; if (!low) { get(i); op(0x42, 0, 0x53); } get(i); many(size); op(0x7c); x.len(); op(0x55); if (!low) op(0x72); fail(); }
        x.data(); get(i); op(0xa7, 0x6a); set(at); return at;
      };
      const noted = (x, at, size) => {      // it's about to change: older than what a failure has to put back, and not remembered whole since?
        if ((nest && nest.noLog) || bare() || (a[0].kind === 'Ident' && quiet(a[0].rec))) return; const owner = () => { get(x.b); op(0x28, 2, 4); };
        get(at); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); owner(); op(0x28, 2, NOTED); gget(G_SINCE); op(0x48, 0x04, EMPTY); labels.push(null); owner(); get(at); many(size); op(0xa7); call(H.notes8); end(); end();
      };
      if (V.FROM_BYTES.has(n)) {
        const size = V.FROM_BYTES.get(n), b = some(a[0], a.slice(1)), i = into(a[1], I64); get(piece(b, i, size, a[1]));
        if (n === 'read_i32') op(0x34, 0, 0); else if (size === 4) op(0x2a, 0, 0, 0xbb); else op(0x2b, 0, 0); return true;
      }
      if (n === 'copy_bytes') {
        const b = some(a[0], a.slice(1)), i = into(a[1], I64), o = some(a[2], a.slice(3)), j = into(a[3], I64), k = into(a[4], I64), fixed = a[4].kind === 'Num' ? a[4].value : null;
        if (!there && !(env.R.of(a[4])[0] >= 0)) { get(k); op(0x42, 0, 0x53); fail(); }
        const to = piece(b, i, { l: k }, a[1]), from = piece(o, j, { l: k }, a[3]); noted(b, to, { l: k });
        if (fixed === null || fixed > 128) { get(to); get(from); get(k); op(0xa7, 0xfc, 10, 0, 0); return true; }
        const parts = []; for (let at = 0; at < fixed;) { const size = [16, 8, 4, 2, 1].find((s) => s <= fixed - at && (s < 16 || env.simd)); parts.push([at, size, newLocal(size === 16 ? V128 : size === 8 ? I64 : I32)]); at += size; }      // (all read, before the first is written: they may be the same bytes)
        for (const [at, size, l] of parts) { get(from); op(...{ 16: [0xfd, 0], 8: [0x29], 4: [0x28], 2: [0x2f], 1: [0x2d] }[size], 0, ...uleb(at)); set(l); }
        for (const [at, size, l] of parts) { get(to); get(l); op(...{ 16: [0xfd, 11], 8: [0x37], 4: [0x36], 2: [0x3b], 1: [0x3a] }[size], 0, ...uleb(at)); } return true;
      }
      if (V.INTO_BYTES.has(n)) {
        const size = V.INTO_BYTES.get(n), b = some(a[0], a.slice(1)), i = into(a[1], I64), v = into(a[2], n === 'write_i32' ? I64 : F64), at = piece(b, i, size, a[1]); noted(b, at, size);
        get(at); if (n === 'write_i32') { get(v); op(0xa7, 0x36, 0, 0); } else putFloat(v, size); return true;
      }
      if (n === 'slice') {      // a window: no byte is copied
        const b = into(a[0], I32), from = into(a[1], I64), to = into(a[2], I64), p = newLocal(I32);
        if (!surely(e)) { get(from); get(to); op(0x56); get(to); get(b); op(0x35, 2, 0, 0x56, 0x72); fail(); }      // (compared without signs: below 0 is far too large)
        take(16, p); st(p, 0, () => { get(to); get(from); op(0x7d, 0xa7); }); st(p, 4, () => { get(b); op(0x28, 2, 4); }); st(p, 8, () => { get(b); op(0x28, 2, 8); get(from); op(0xa7, 0x6a); }); st(p, NOTED, () => op(0x41, 0)); get(p); return true;
      }
      if (n === 'concat') { expr(a[0]); expr(a[1]); call(H.bcat); return true; }
      return false;
    }
    function callExpr(e, ts) {
      const c = e.callee, t = ts.length === 1 ? ts[0] : null;
      if (c.builtin) {
        const n = c.name, args = e.args;
        if (bytesCall(e) || refCall(e, ts)) return;
        if (n === 'len') { const hd = args[0].kind === 'Ident' && nest && nest.arrays.get(args[0].rec); if (hd) { get(hd.len); return; } if (packed(args[0])) { get(flagLen(args[0].rec)); return; } const g = args[0].kind === 'Ident' && growing.get(args[0].rec); if (g && g.alone === null) { get(g.len); op(0xad); return; } expr(args[0]); op(0x28, 2, 0, 0xad); return; }
        if (n === 'push') {
          const at = args[0].ty, stride = arrStride(at), leaves = elemLeaves(at), g = args[0].kind === 'Ident' && growing.get(args[0].rec);
          if (g) {
            const p = newLocal(I32), vals = temps(T.tys(at.of)); as(args[1], T.tys(at.of)); popTo(vals);
            get(g.end); get(g.stop); op(0x49, 0x04, EMPTY); labels.push(null); leaves.forEach((l, k) => storeLeaf(g.end, 8 * k, l.k, vals[k], false));
            get(g.end); op(0x41, ...sleb(stride), 0x6a); set(g.end); get(g.a); get(g.len); op(0x41, 1, 0x6a); tee(g.len); op(0x36, 2, 0); op(0x05);
            get(g.a); op(0x41, ...sleb(stride)); call(H.grow); set(p); leaves.forEach((l, k) => storeLeaf(p, 8 * k, l.k, vals[k], !bare())); lookAgain(g); end(); return;
          }
          const a = newLocal(I32), vals = temps(T.tys(at.of));
          expr(args[0]); set(a); as(args[1], T.tys(at.of)); popTo(vals);
          const p = newLocal(I32), quick = leaves.length <= 3;
          if (quick) {   // there's room, and the list is newer than the last thing a failure could undo
            const len = newLocal(I32);
            get(a); op(0x28, 2, 0); tee(len); get(a); op(0x28, 2, 4, 0x49); if (!(bare() || (args[0].kind === 'Ident' && quiet(args[0].rec)))) { get(a); gget(G_NEW); op(0x4f, 0x71); } op(0x04, EMPTY); labels.push(null);
            get(a); get(len); op(0x41, 1, 0x6a, 0x36, 2, 0);
            get(a); op(0x28, 2, 8); get(len); op(0x41, ...sleb(stride), 0x6c, 0x6a); set(p);
            leaves.forEach((l, k) => storeLeaf(p, 8 * k, l.k, vals[k], false)); op(0x05);
          }
          get(a); op(0x41, ...sleb(stride)); call(H.grow); set(p);       // room for one more; len += 1 (logged)
          leaves.forEach((l, k) => storeLeaf(p, 8 * k, l.k, vals[k], !bare()));   // logged: after a pop, the old last element is still there
          if (quick) end();
          return;
        }
        // A loop that makes a list longer, a block of its rounds at a time (longer.js). `$room`: a list whose place number `from` is where the first of the block's numbers goes. (Where that's before the
        // list's own first place, its address goes round past 0, and back when the place is looked up)
        if (n === '$same') { expr(args[0]); expr(args[1]); op(0x46); return; }
        if (n === '$room' || n === '$longer') {
          const last = args[args.length - 1].value, noted = args[0].kind === 'Ident' && quiet(args[0].rec) ? 0 : 1, word = (e) => { as(e, I64); op(0xa7); };
          if (n === '$longer') {
            const a = newLocal(I32); expr(args[0]); set(a);
            if (last) { get(a); expr(args[1]); op(0x28, 2, 8); word(args[2]); op(0x41, 3, 0x74, 0x6a); word(args[3]); op(0x41, noted); call(H.added); return; }
            if (noted) { get(a); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); get(a); call(H.log32); end(); }
            get(a); get(a); op(0x28, 2, 0); word(args[3]); op(0x6a, 0x36, 2, 0); return;
          }
          const j = Number(args[3].value), h = VIEWS + 16 * j, from = newLocal(I32), p = newLocal(I32), put = (off, f) => { op(0x41, ...sleb(h)); f(); op(0x36, 2, off); };
          word(args[1]); set(from); expr(args[0]); word(args[2]); tee(p); op(0x41, ...sleb(last ? HEAP0 + 8 * V.AHEAD.few * j : 0), 0x41, noted); const many = newLocal(I32); get(p); set(many); call(H.ahead); set(p);
          for (const off of [0, 4]) put(off, () => { get(from); get(many); op(0x6a); }); put(8, () => { get(p); get(from); op(0x41, 3, 0x74, 0x6b); }); put(NOTED, () => op(0x41, 0)); op(0x41, ...sleb(h)); return;
        }
        if (n === 'sort') {   // ints here, if they lie close enough together (sortints); the rest in JavaScript, on this memory
          const at = args[0].ty, stride = arrStride(at), a = newLocal(I32), i = newLocal(I32);
          expr(args[0]); set(a);
          if (!bare()) { get(a); op(0x28, 2, 8); set(i); unnoted(a, i); op(0x45, 0x04, EMPTY); labels.push(null); get(a); op(0x41, ...sleb(stride)); call(H.logall); end(); }   // a failure puts the old order back
          const elsewhere = () => { get(a); op(0x28, 2, 8); get(a); op(0x28, 2, 0); if (at.of.k === 'str') { call(H.tsort); return; } op(0x41, { int: 0, float: 1, bool: 2 }[at.of.k]); call(IMP.sort); };
          if (at.of.k !== 'int') { elsewhere(); return; }
          get(a); op(0x28, 2, 8); get(a); op(0x28, 2, 0); call(H.sortints); op(0x45, 0x04, EMPTY); labels.push(null); elsewhere(); end(); return;
        }
        if (n === 'pop') {
          const at = args[0].ty, stride = arrStride(at);
          const a = newLocal(I32), len = newLocal(I32), p = newLocal(I32);
          expr(args[0]); set(a);
          get(a); op(0x28, 2, 0); if (surely(e)) set(len); else { tee(len); op(0x45, 0x04, EMPTY); labels.push(null); failNow(); end(); }
          if (!(bare() || (args[0].kind === 'Ident' && quiet(args[0].rec)))) { get(a); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); get(a); call(H.log32); end(); }
          get(a); get(len); op(0x41, 1, 0x6b); tee(len); op(0x36, 2, 0);
          get(a); op(0x28, 2, 8); get(len); op(0x41, ...sleb(stride), 0x6c, 0x6a); set(p);
          readPlace(memPlace(p, elemLeaves(at))); return;
        }
        if (n === 'array') {
          const at = e.ty, stride = arrStride(at), leaves = elemLeaves(at), ets = T.tys(at.of);
          const nl = newLocal(I64), a = newLocal(I32), vals = temps(ets), p = newLocal(I32), v = args[1], zero = (v.kind === 'Num' && Object.is(Number(v.value), 0)) || (v.kind === 'Bool' && !v.value);
          as(args[0], I64); set(nl); if (!zero) { as(v, ets); popTo(vals); }
          // n < 0 makes an empty array; more than memory can hold reruns on JavaScript
          get(nl); op(0x42, 0, 0x53, 0x04, EMPTY); labels.push(null); op(0x42, 0); set(nl); end();
          get(nl); op(0x42, ...sleb64(2 ** 28), 0x55); bailIf();
          get(nl); op(0xa7, 0x41, ...sleb(stride)); call(zero ? H.newzero : H.newarr); if (zero) return; tee(a); op(0x28, 2, 8); set(p);
          if (stride === 1) { get(p); get(vals[0]); get(nl); op(0xa7, 0xfc, 11, 0); get(a); return; }   // memory.fill
          get(nl); op(0x50, 0x45, 0x04, EMPTY); labels.push(null); leaves.forEach((l, k) => storeLeaf(p, 8 * k, l.k, vals[k], false, true));
          get(p); get(nl); op(0xa7, 0x41, ...sleb(stride)); call(H.refill); end(); get(a); return;
        }
        if (n === 'int') { if (T.tys(args[0].ty)[0] === I64) expr(args[0]); else { as(args[0], F64); op(0x9d); toSafeInt(); } return; }
        if (n === 'float') { as(args[0], F64); return; }
        if (WRAP[n]) {      // 64 bits hold what's left of it, as natively; past 2^53 it's JavaScript's turn
          const o = WRAP[n], fits = size(env.R.of(e)) < SAFE, m = step(o, most(args[0]), most(args[1])); expr(args[0]); expr(args[1]); op({ '+': 0x7c, '-': 0x7d, '*': 0x7e }[o]);
          if (!fits && !(m < SAFE)) { checkSafe(); f.wasmInfo.wraps = true; } return;
        }
        if ((n === 'min' || n === 'max') && t === I64) {
          const a = newLocal(I64), b = newLocal(I64);
          expr(args[0]); tee(a); expr(args[1]); tee(b); get(a); get(b); op(n === 'min' ? 0x53 : 0x55, 0x1b); return;
        }
        args.forEach(a => as(a, F64));
        if (MATH1[n]) op(MATH1[n]);
        else if (n === 'min') op(0xa4);
        else if (n === 'max') op(0xa5);
        else call(n === 'sin' ? H.sine : n === 'cos' ? H.cosine : IMP[n]);
        if (t === I64) toSafeInt();     // floor, round
        return;
      }
      const g = crec(c).fn, refs = [];
      if (g === f && self ? (!firm || firmly(e)) && placeSelf(e) : canPlace(g) && (inPlace(g, e.args), true)) { const rt = T.tys(g.sig.ret); if (rt.length === 1 && rt[0] === I64 && t === F64) op(0xb9); return; }
      // `&place`: what leads to it is worked out in its turn, but it's looked up when all the others are known, as the place of an
      // assignment is: the function finds what they made of it
      const ready = e.args.some((a, i) => a.kind === 'Ref' && !e.args.slice(i + 1).every(idle)) && e.args.map((a, i) => {
        if (a.kind === 'Ref') return { place: place(a.e) };
        return { locals: handed(a, T.tys(g.params[i].type), needs(g, i)) };
      });
      e.args.forEach((a, i) => {
        if (a.kind === 'Ref') { const p = ready ? ready[i].place : place(a.e); refs.push(p); readPlace(p); }
        else if (ready) ready[i].locals.forEach((l) => { if (l !== GONE) get(l); }); else hand(a, T.tys(g.params[i].type), needs(g, i));
      });
      // two array elements by reference: if they're the same one, JavaScript runs this
      const mems = refs.filter(p => p.base && p.base.addr !== undefined), from = (p, more) => { get(p.base.addr); op(0x41, ...sleb(p.off + more), 0x6a); };
      mems.forEach((p, i) => mems.slice(0, i).forEach(q => { from(p, 0); from(q, 8 * q.leaves.length); op(0x49); from(q, 0); from(p, 8 * p.leaves.length); op(0x49, 0x71); bailIf(); }));
      call(firmly(e) ? firm.index : index.get(g)); arrived(g);
      if (g.wasmInfo.soft && !firmly(e)) { gget(G_FAIL); op(0x04, EMPTY); labels.push(null); op(0x41, 0); gset(G_FAIL); failNow(); end(); }
      // inout structs come back after the result: write them to their places
      for (let i = refs.length - 1; i >= 0; i--) { const v = temps(refs[i].leaves.map(l => LEAF[l.k])); popTo(v); writePlace(refs[i], v); }
      const rt = T.tys(g.sig.ret);
      if (rt.length === 1 && rt[0] === I64 && t === F64) op(0xb9);
    }
    // An `if` that only picks a number: work out both sides, and take one without a branch. All it needs is a look at what's taken.
    const halves = new Set();      // divisions that leave nothing where they count
    let ops = 0;
    // Can this be worked out without looking at anything? Then it doesn't matter if it turns out not to be needed.
    const easy = (e) => {
      const k = T.tys(e.ty || {}) || []; if (k.length !== 1 || (k[0] !== I64 && k[0] !== I32) || oldAt.has(e)) return false;
      switch (e.kind) {
        case 'Num': case 'Bool': return true;
        case 'Ident': return !e.$local && !!e.rec && !e.rec.kind && (!!e.rec.wasmConst || !!(slot.get(e.rec) && slot.get(e.rec).locals));
        case 'Unary': ops++; return easy(e.e) && whole(e.e);
        case 'If': return !!V.sidesOf(e, true, env.R, easy) && easy(e.cond);
        case 'Bin': {
          ops++; const cmp = ['<', '>', '<=', '>=', '==', '!='].includes(e.op); if (T.tys(e.l.ty)[0] !== I64 || T.tys(e.r.ty)[0] !== I64 || !easy(e.l) || !easy(e.r) || [e.l, e.r].some((x) => x.kind === 'If' && !whole(x))) return false;
          return cmp || unchecked(e) || (whole(e.l) && whole(e.r) && (['&', '|', '^', '<<', '>>'].includes(e.op) || (['/', '%'].includes(e.op) && e.r.kind === 'Num' && e.r.value > 0)));
        }
      }
      return false;
    };
    const whole = (e) => (e.kind === 'If' ? V.sides(e).every(whole) : !unchecked(e) || size(env.R.bin(e.op, e.l, e.r)) < SAFE);      // can't be beyond 2^53
    const loose = (e) => { if (e.kind === 'If') both(e, V.sidesOf(e, true, env.R, () => true), true); else exact(e); };
    function both(e, outs, inside) {
      const c = newLocal(I32), vals = []; expr(e.cond); set(c);
      const well = V.dividesWell(e); well.forEach((n) => halves.add(n));
      for (const { rec, a, b } of outs) {
        const now = rec && slot.get(rec).locals[0], t = rec ? T.tys(rec.type)[0] : T.tys(e.ty)[0];
        if (a) loose(a); else get(now); if (b) loose(b); else get(now);
        get(c); op(0x1b);
        if (t === I64 && !inside && ![a, b].every((x) => !x || whole(x))) checkSafe(null);
        if (rec) { const v = newLocal(t); set(v); vals.push([now, v]); }
      }
      well.forEach((n) => halves.delete(n)); for (const [to, v] of vals) { get(v); set(to); }
    }
    function ifx(e, ts) {
      const valued = ts.length > 0 && !!e.else;
      if (!valued) ts = [];
      const calm = !!e.condFails && !e.bind && !risks(e, e.cond).fails;       // it looks up places in lists, but they're all there
      ops = 0; const outs = !valued || (ts.length === 1 && (ts[0] === I64 || ts[0] === I32)) ? V.sidesOf(e, valued, env.R, easy, calm) : null;
      if (outs && ops <= 6 && outs.length <= 2) { both(e, outs, false); return; }
      if (e.bind) {
        const mark = {};
        block(ts, 'end');
        block([], mark);
        const rs = recSlot(e.rec);
        context(e, e.cond, mark, () => { as(e.cond, T.tys(e.rec.type)); popTo(rs.locals); }, () => {
          if (valued) valueBlockBody(e.then, ts); else stmts(e.then);
          op(0x0c, ...uleb(depthTo('end')));
        });
        if (e.else) { if (valued) valueBlockBody(e.else, ts); else stmts(e.else); } else if (valued) op(0x00);
        end(); return;
      }
      if (!valued && (!e.condFails || calm) && isAndOr(e.cond)) {   // if a && b { } else { }: branch directly
        const els = {}, done = {};
        block([], done); block([], els);
        condFalse(e.cond, els); stmts(e.then); op(0x0c, ...uleb(depthTo(done)));
        end(); if (e.else) stmts(e.else); end(); return;
      }
      if (e.condFails && !calm) {
        const c = newLocal(I32), mark = {}, out = {};
        op(0x41, 0); set(c);
        block([], out); block([], mark);
        context(e, e.cond, mark, () => { expr(e.cond); set(c); }, () => op(0x0c, ...uleb(depthTo(out))));
        end(); get(c);
      } else expr(e.cond);
      op(0x04, ...bt(ts)); labels.push(null);
      if (valued) valueBlockBody(e.then, ts); else stmts(e.then);
      if (e.else) { op(0x05); if (valued) valueBlockBody(e.else, ts); else stmts(e.else); }
      end();
    }
    // If a test before it shows that nothing in it can fail once it wrote something, a copy of it runs that needs no undo log.
    function tryx(e, ts) {
      const plan = bopts.noFast ? null : V.planTry(e, { risks, sure: (n) => surely(n) || vouched.has(n) || (!!nest && nest.ok.has(n)), within: V.places(env.prog, whose()).within, placed: V.places(env.prog, whose()).placed, fixed: (rec) => !!rec.wasmConst || (!rec.byRef && slot.has(rec) && !!slot.get(rec).locals) });
      if (!plan) { tryAs(e, ts); return; }
      const lens = new Map(), test = tester((rec) => {
        const hd = nest && nest.arrays.get(rec); if (hd) return hd.len; if (rec.packed) return flagLen(rec);
        if (!lens.has(rec)) { const l = newLocal(I64); get(slot.get(rec).locals[0]); op(0x28, 2, 0, 0xad); set(l); lens.set(rec, l); } return lens.get(rec);
      });
      test.places(plan.known); const had = plan.known.map((k) => k.n).filter((n) => !vouched.has(n)), names = new Set(slot.keys());
      get(test.done()); op(0x04, ...bt(ts)); labels.push(null); for (const n of had) vouched.add(n);
      try { tryAs(e, ts); } finally { for (const n of had) vouched.delete(n); }
      for (const rec of [...slot.keys()]) if (!names.has(rec)) slot.delete(rec);      // the other copy has its own
      op(0x05); tryAs(e, ts); end();
    }
    function tryAs(e, ts) {
      const valued = ts.length > 0;
      const mark = {};
      block(valued ? ts : [], 'done');
      block([], mark);
      context(e, e.body, mark, () => { if (valued) valueBlockBody(e.body, ts); else stmts(e.body); }, () => op(0x0c, ...uleb(depthTo('done'))));
      if (valued) valueBlockBody(e.else, ts); else stmts(e.else);
      end();
    }
    function valueBlock(b, ts) { block(ts, null); valueBlockBody(b, ts); end(); }
    function valueBlockBody(b, ts) {
      const ss = b.stmts, last = ss[ss.length - 1];
      if (!ts.length) { stmts(b); return; }
      ss.slice(0, -1).forEach(stmt);
      if (last && last.kind === 'ExprStmt' && last.expr.ty && last.expr.ty.k !== 'void') as(last.expr, ts);
      else { if (last) stmt(last); op(0x00); }
    }
    function stmts(b) { b.stmts.forEach(stmt); }
    function stmt(s) {
      switch (s.kind) {
        case 'Let': if (s.rec.packed) { newFlags(s); return; } else { const sl = recSlot(s.rec); if (thin.has(sl.locals[0])) { low(s.value); op(0xac); } else as(s.value, T.tys(s.rec.type)); popTo(sl.locals); return; }
        case 'Assign': {
          const tt = s.target.ty || s.target.rec.type;
          if (s.target.kind === 'Index' && s.target.obj.ty && s.target.obj.ty.k === 'map') {
            if (T.text) { textMapSet(s); return; }
            const t2 = s.target, k = mapVal(t2.obj.ty), vt = T.tys(t2.obj.ty.of);
            const m = newLocal(EXT), key = newLocal(EXT), val = newLocal(vt[0]);
            expr(t2.obj); set(m); expr(t2.idx); set(key);
            if (s.op === '=') as(s.value, vt);
            else if (vt[0] === F64) { mapGet({ obj: { $local: m, ty: t2.obj.ty, kind: 'Ident' }, idx: { $local: key, ty: t2.idx.ty, kind: 'Ident' } }); as(s.value, F64); op({ '+=': 0xa0, '-=': 0xa1, '*=': 0xa2, '/=': 0xa3 }[s.op]); }
            else { const cur = newLocal(I64); mapGet({ obj: { $local: m, ty: t2.obj.ty, kind: 'Ident' }, idx: { $local: key, ty: t2.idx.ty, kind: 'Ident' } }); set(cur);
              bin({ op: s.op[0], l: { kind: 'Ident', ty: t2.obj.ty.of, rec: null, $local: cur }, r: s.value, ty: t2.obj.ty.of, idiv: s.op === '/=' || s.op === '%=' }, I64); }
            set(val); mapSet(m, key, val, k); return;
          }
          if (s.target.kind === 'Ident' && !recSlot(s.target.rec).addr && s.op !== '=' && T.tys(tt)[0] === F64) {   // x += float: in place
            const i = recSlot(s.target.rec).locals[0];
            get(i); as(s.value, F64); op({ '+=': 0xa0, '-=': 0xa1, '*=': 0xa2, '/=': 0xa3 }[s.op]); set(i); return;
          }
          const p = place(s.target, rebinds(s.value));
          const slim = !!p.locals && p.locals.length === 1 && thin.has(p.locals[0]), vals = slim ? [newWord()] : temps(T.tys(tt));
          if (s.op === '=') { if (slim) { low(s.value); op(0xac); } else as(s.value, T.tys(tt)); }
          else {
            const cur = slim ? newWord() : newLocal(T.tys(tt)[0]);
            readPlace(p); set(cur);
            if (T.tys(tt)[0] === F64) { get(cur); as(s.value, F64); op({ '+=': 0xa0, '-=': 0xa1, '*=': 0xa2, '/=': 0xa3 }[s.op]); }
            else bin({ op: s.op[0], l: { kind: 'Ident', ty: tt, rec: null, $local: cur, range: env.R.of(s.target) }, r: s.value, ty: tt, idiv: s.op === '/=' || s.op === '%=' }, T.tys(tt)[0], s);
          }
          popTo(vals); writePlace(p, vals); return;
        }
        case 'Return': {
          if (placed.length) { const p = placed[placed.length - 1]; if (s.value) as(s.value, T.tys(p.fn.sig.ret)); op(0x0c, ...uleb(depthTo(p.end))); return; }
          if (outl) {   // leave the outlined loop; the function returns from the call site
            if (s.value) { as(s.value, T.tys(f.sig.ret)); popTo(outl.ret); }
            leaveKeep(loopCtx.length); leave(outl.jsAt, 0);   // the call site closes the JavaScript ones around the loop
            op(0x41, ST_RET); set(outl.S); op(0x0c, ...uleb(depthTo(outl.exit))); return;
          }
          if (s.value) as(s.value, T.tys(f.sig.ret));
          atReturn(); leave(0, 0); leaveKeep(loopCtx.length);
          inoutOut(); giveBack(); return;
        }
        case 'Fail': failNow(); op(0x00); return;
        case 'Assert': live([s.clause]).forEach(guard); return;
        case 'Break': leaveKeep(1); leave(...loopCtx[loopCtx.length - 1]); op(0x0c, ...uleb(depthTo('brk'))); return;
        case 'Continue': leave(...loopCtx[loopCtx.length - 1]); op(0x0c, ...uleb(depthTo('cont'))); return;
        case 'While': case 'For': {
          const split = s.kind === 'While' && ahead !== s && !bopts.noSimd && hasSimd() && V.planSplit(s);
          if (split) { splitAhead(split); const had = ahead; ahead = s; try { stmt(s); } finally { ahead = had; } return; }
          if (!s.edge && (smallAhead(s) || checkedOnce(s))) return;
          const fill = V.planFill(s), filled = fill && packed(fill.obj); if (filled) fillAhead(fill);
          const ctx = loopInit(s); tidyStart(s, ctx);
          const how = bopts.noChunk || (outl && !outl.first) || filled ? null : budget ? mayBeLong(s) : 'any', grown = growStart(s);
          if (how) chunkedLoop(s, ctx, how === 'ahead');
          else loopPart(s, ctx, false);
          grown();
          if (ctx.base !== undefined) keepLeast(ctx.keep);
          return;
        }
        case 'ExprStmt': {
          const e = s.expr;
          if (e.kind === 'If') { ifx(e, []); return; }
          if (e.kind === 'Try') { tryx(e, []); return; }
          if (e.kind === 'Block') { valueBlock(e, []); return; }
          expr(e); T.tys(tyOf(e)).forEach(() => op(0x1a)); return;
        }
      }
      throw new Error('wasm: ' + s.kind);
    }
    function newFlags(s) {     // `let on = array(n, v)`: every word all on or all off
      const [n, v] = s.value.args, len = flagLen(s.rec), a = recSlot(s.rec).locals[0], nl = newLocal(I64), on = newLocal(I32), words = newLocal(I32);
      as(n, I64); set(nl); expr(v); set(on);
      get(nl); op(0x42, 0, 0x53, 0x04, EMPTY); labels.push(null); op(0x42, 0); set(nl); end();
      get(nl); op(0x42, ...sleb64(2 ** 31), 0x55); bailIf();           // more than memory can hold: see `array`
      get(nl); op(0x42, 63, 0x7c, 0x42, 6, 0x88, 0xa7); tee(words); op(0x41, 8); call(H.newarr); set(a); get(nl); set(len);
      get(a); op(0x28, 2, 8, 0x41, 0); get(on); op(0x6b); get(words); op(0x41, 3, 0x74, 0xfc, 11, 0);      // memory.fill
    }
    // ---- loops over small lists, in registers (see small.js) ----
    // If the lists are as long as they look, and different ones, a function of their own does all of the rounds. Otherwise the loop as written.
    let asWritten = false;
    function smallAhead(s) {
      if (asWritten || s.kind !== 'For' || bopts.noFast || !hasSimd()) return false;
      const here = (rec) => !rec.global && slot.has(rec) && !!slot.get(rec).locals;
      const plain = (e) => e.kind === 'Num' || (e.kind === 'Ident' && !!e.rec) || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && plain(e.l) && plain(e.r)) || (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident');
      if (s.iter.kind !== 'Range' || !plain(s.iter.lo) || !plain(s.iter.hi)) return false;
      const plan = V.planSmall(env.prog, s); if (!plan || !plan.needs.every(here)) return false;
      const head = (l) => slot.get(l.rec).locals[0], skip = {}, out = () => op(0x0d, ...uleb(depthTo(skip))), v = newLocal(I64), h = newLocal(I64), n = newLocal(I32), wrote = new Map();
      plan.roots.forEach((c) => { if (c.index !== undefined) wrote.set(c.rec, (wrote.get(c.rec) || 0) + 1); });
      block([], 'small.done'); block([], skip);
      for (const [rec, x] of plan.ints) { get(slot.get(rec).locals[0]); op(0x42, ...sleb64(x), 0x52); out(); }
      for (const l of plan.lists) { get(head(l)); op(0x28, 2, 0, 0x41, ...sleb(l.exact === null ? l.least : l.exact), l.exact === null ? 0x49 : 0x47); out(); }
      plan.lists.forEach((a, i) => plan.lists.slice(i + 1).forEach((b) => { if (wrote.has(a.rec) || wrote.has(b.rec)) { get(head(a)); get(head(b)); op(0x46); out(); } }));
      as(s.iter.lo, I64); set(v); as(s.iter.hi, I64); set(h); get(v); get(h); op(0x59, 0x0d, ...uleb(depthTo('small.done')));
      if (!bare()) for (const [rec, k] of wrote) { get(slot.get(rec).locals[0]); op(0x41, ...sleb(k)); call(H.hold); op(0x45); out(); }       // writes that may have to be undone
      const vars = plan.cells.filter((c) => c.index === undefined), { index, counts } = smaller(s, plan, env, typeOf);
      op(0x03, EMPTY); labels.push(null);         // a stretch at a time, so that V8 can go over to its quick version of the function
      get(h); get(v); op(0x7d, 0x42, ...sleb64(SMALL_ROUNDS)); get(h); get(v); op(0x7d, 0x42, ...sleb64(SMALL_ROUNDS), 0x54, 0x1b, 0xa7); set(n);
      plan.lists.forEach((l) => { get(head(l)); op(0x28, 2, 8); });
      plan.inputs.forEach((rec) => { get(slot.get(rec).locals[0]); if (T.tys(rec.type)[0] === I64) op(0xb9); });
      vars.forEach((c) => get(slot.get(c.rec).locals[0])); get(n); if (counts) get(v);
      op(callTo(index)); vars.slice().reverse().forEach((c) => set(slot.get(c.rec).locals[0]));
      get(v); get(n); op(0xad, 0x7c); tee(v); get(h); op(0x53, 0x0d, 0); end();
      op(0x0c, ...uleb(depthTo('small.done'))); end();
      asWritten = true; try { stmt(s); } finally { asWritten = false; }
      end(); return true;
    }
    // ---- loops over arrays that stay put: read where they are once, check their indexes once ----
    // An outermost loop nest that can't resize an array (see planFast) keeps each array's address and
    // length in locals. When the smallest and largest value of some indexes can be worked out up
    // front, or it writes to arrays, one test picks between two copies of it:
    //   fast: those indexes are in range, that arithmetic is exact, and no write needs undoing;
    //   slow: the loop with every check (but still with addresses and lengths at hand).
    // Inside a failure context, the fast copy can still run when the loops do enough rounds to pay for
    // recording the arrays they write, whole, before they start.
    let nest = null, memDepth = 0;   // the nest being emitted; failure contexts open here that log writes
    // What a test in front of a loop or a try is made of (see fastloops.js). ok: the local that says everything held. lenOf(variable): a local with its length
    function tester(lenOf) {
      const ok = newLocal(I32), and = () => op(0x71), put = (v) => { if (typeof v === 'string') op(0x42, ...sleb64(v)); else get(v); };      // what holds so far stays on the stack; `and`: and so does what's on top of it
      op(0x41, 1);
      const w = {
        start(rec) { return rec.wasmConst ? String(rec.wasmConst.value) : slot.get(rec).locals[0]; },
        len: lenOf,
        op(o, a, b) {   // within the range JavaScript keeps exact, or the fast copy is off
          if (o === 'min' || o === 'max') { if (a === b) return a; const v = newLocal(I64); put(a); put(b); put(a); put(b); op(o === 'min' ? 0x53 : 0x55, 0x1b); set(v); return v; }
          if (typeof a === 'string' && typeof b === 'string') {
            const z = V.exactly(o, BigInt(a), BigInt(b));
            if (z >= -BigInt(SAFE) && z <= BigInt(SAFE)) return String(z);
            op(0x41, 0); and(); return '0';
          }
          const v = newLocal(I64);
          if (o === '/' || o === '%') { put(a); put(b); op(o === '/' ? 0x7f : 0x81); set(v); return v; }      // (by a number above 0)
          if (o === '>>' || o === '&') { put(a); op(0xa7, 0x41, ...sleb64(b), o === '&' ? 0x71 : 0x75, 0xac); set(v); return v; }
          if (o === '*') { put(a); op(0xb9); put(b); op(0xb9, 0xa2, 0x99, 0x44, ...f64(SAFE), 0x65); and(); }
          put(a); put(b); op({ '+': 0x7c, '-': 0x7d, '*': 0x7e }[o]); set(v);
          if (o !== '*') { get(v); op(0x42, ...sleb64(SAFE), 0x7c, 0x42, ...sleb64(2 * SAFE), 0x58); and(); }
          return v;
        },
        add(a, n) { const v = newLocal(I64); put(a); op(0x42, ...sleb64(n), 0x7c); set(v); return v; }, never() { op(0x41, 0); and(); }, least: -BigInt(SAFE), most: BigInt(SAFE),
        atLeast(v, n) { put(v); op(0x42, ...sleb64(n), 0x59); and(); }, atMost(v, n) { put(v); op(0x42, ...sleb64(n), 0x57); and(); }, below(v, n, len) { put(v); get(len); if (n) op(0x42, ...sleb64(n), 0x7d); op(0x53); and(); },
      };
      const asks = V.testing(w); return { w: asks.w, and, put: (v) => put(asks.real(v)), places: asks.places, done() { asks.done(); set(ok); return ok; } };
    }
    const NONE = new Set(), fastPlan = (s, climbs) => V.planFast(s, { plain: () => true, flat: () => true, risks, climbs, within: V.places(env.prog, whose()).within, placed: V.places(env.prog, whose()).placed, fixed: (rec) => !!rec.wasmConst || (!rec.byRef && slot.has(rec) && !!slot.get(rec).locals) });
    // Is there a loop in here that can do two rounds at once if it's known how far a variable goes up that counts what was found? Then that's a copy with a test
    // of its own. (As in llvm.js)
    let tooFar = null;                // the loop that's being written for when the test of its first copy says no
    const always = (known) => { const not = new Set(known.filter((k) => !k.always).map((k) => k.n)); return new Set(known.map((k) => k.n).filter((n) => !not.has(n))); };
    const atHand = (plan) => (rec) => plan.steady(rec) && slot.has(rec) && !!slot.get(rec).locals;
    function climbing(s) {
      if (tooFar === s || bopts.noSimd || !hasSimd()) return null;
      const seen = (p) => {           // so many of them, with what p's test would see to. (Then p is used up)
        if (!p) return 0; const some = () => '?', w = { start: some, len: some, op: some, atLeast0() {}, atLeast1() {} }; for (const k of p.known) { k.lo(w); k.hi(w); } p.finish(w);
        const lists = new Set(p.arrays), known = { arrays: lists, ever: always(p.known), sure: new Set(p.known.map((k) => k.n)), nsw: p.nsw, steady: atHand(p) }; let n = 0; V.laneWalk(p.s, (l) => { if (l.kind === 'For' && abreastPlan(l, known)) n++; }); return n;
      };
      const inside = (l) => {         // the loops right inside of it
        const r = []; (function look(n) {
          if (!n || typeof n !== 'object') return; if (n !== l && (n.kind === 'For' || n.kind === 'While')) { r.push(n); return; }
          for (const x of Array.isArray(n) ? n : n.kind === 'For' || n.kind === 'While' ? n.body.stmts : n.kind === 'ExprStmt' ? [n.expr] : n.kind === 'If' || n.kind === 'Try' ? [n.then, n.body, n.else] : n.kind === 'Block' ? n.stmts : []) look(x);
        })(l); return r;
      };
      const far = seen(fastPlan(s, true)); if (!far) return null; const without = (l) => { const p = fastPlan(l); return p ? seen(p) : inside(l).reduce((n, x) => n + Math.max(seen(fastPlan(x, true)), without(x)), 0); };
      return far > without(s) ? fastPlan(s, true) : null;
    }
    function checkedOnce(s) {
      if (nest || bopts.noFast) return false;
      const far = climbing(s), plan = far || fastPlan(s); if (!plan) return false;
      const writes = plan.writes.filter((rec) => !rec.packed && !quiet(rec)), wrote = plan.wrote && !bare() && !(plan.covers && !writes.length);   // (a write to a packed list never has to be undone)
      const arrays = new Map(), at = (rec) => {
        if (!arrays.has(rec)) {
          const a = slot.get(rec).locals[0], hd = { ...(views.get(a) || { data: newLocal(I32), len: rec.packed ? flagLen(rec) : newLocal(I64) }), head: a };
          if (!views.has(a)) { get(a); op(0x28, 2, 8); set(hd.data); if (!rec.packed) { get(a); op(0x28, 2, 0, 0xad); set(hd.len); } } arrays.set(rec, hd);
          if (isBytes(rec.type) && writes.includes(rec)) { hd.head = newLocal(I32); get(a); op(0x28, 2, 4); set(hd.head); }      // (whose bytes they are: that's what is remembered)
        }
        return arrays.get(rec);
      };
      plan.arrays.forEach(at);
      V.laneWalk(s, (n) => { if (n.kind === 'For' && T.isArr(n.iter.ty) && n.iter.kind === 'Ident' && plan.steady(n.iter.rec)) at(n.iter.rec); });
      if (!arrays.size) return false;
      const slow = { arrays, ok: NONE, always: NONE, nsw: NONE, moving: NONE, noLog: false };
      const emitWith = (info, code = s) => {
        const had = new Set(slot.keys()); nest = info;
        try { stmt(code); } finally { nest = null; }
        for (const rec of [...slot.keys()]) if (!had.has(rec)) slot.delete(rec);   // the other copy has its own
      };
      env.nests = (env.nests || 0) + 1;
      const whole = wrote && plan.covers && plan.rounds;
      if (!plan.known.length && !wrote && plan.s === s) { emitWith(slow); return true; }
      const { w, and, put, places, done } = tester((rec) => at(rec).len); places(plan.known);
      const moving = plan.finish(w);
      if (wrote) {
        const far = whole ? whole.map(({ lo, hi }) => [hi(w), lo(w)]) : [];      // (before anything else is on the stack: working those out may ask something too)
        if (!plan.covers) { gget(G_NEW); op(0x45); }   // no failure context
        else { op(0x41, 1); writes.forEach(rec => { unnoted(at(rec).head, at(rec).data); op(0x71); }); }   // or everything it writes is new, or remembered whole
        if (whole) {
          far.forEach(([hi, lo], i) => { put(hi); op(0xb9); put(lo); op(0xb9, 0xa1, 0x44, ...f64(0), 0xa5); if (i) op(0xa2); });
          writes.forEach((rec, i) => { if (isBytes(rec.type)) { get(at(rec).head); op(0x28, 2, 0, 0xb8, 0x44, ...f64(0.125), 0xa2); } else { get(at(rec).len); op(0xb9, 0x44, ...f64(elemLeaves(rec.type).length), 0xa2); } if (i) op(0xa0); });
          op(0x44, ...f64(0.125), 0xa2, 0x66, 0x72);   // recording an array is a plain copy: 8 numbers for the price of a round
        }
        and();
      }
      const sum = (e) => plan.nsw.has(e) || size(env.R.bin(e.op, e.l, e.r)) < SAFE;
      const pairs = new Map(), sure = new Set(plan.known.map((k) => k.n));   // loops that can do two rounds at once, if the lists they use are different ones
      if (!bopts.noSimd && hasSimd()) V.laneWalk(plan.s, (n) => {
        const p = n.kind === 'For' && V.planPairs(n, (rec) => !rec.byRef && !rec.inout && !rec.global && (T.isArr(rec.type) ? arrays.has(rec) && elemLeaves(rec.type).length === 1 : true), sum);
        if (!p || !p.places.every((x) => x.nodes.every((y) => sure.has(y)))) return;
        let apart = null;
        if (p.apart.length) { apart = newLocal(I32); p.apart.forEach(([a, b], i) => { get(arrays.get(a).data); get(arrays.get(b).data); op(0x47); if (i) op(0x71); }); set(apart); }
        pairs.set(n, { plan: p, apart });
      });
      const rows = new Map(), taken = new Set();         // loops that add to whole rows: several rows at once
      if (pairs.size) V.laneWalk(plan.s, (n) => {
        if (n.kind !== 'For' || taken.has(n)) return; const ask = [];
        const p = V.planRows(n, { sure: (e) => sure.has(e) || surely(e), exact: sum, differ: (a, b) => arrays.has(a) && arrays.has(b) && !!ask.push([a, b]) }), two = p && pairs.get(p.row);
        if (!two) return; const apart = ask.length ? newLocal(I32) : null; ask.forEach(([a, b], i) => { get(arrays.get(a).data); get(arrays.get(b).data); op(0x47); if (i) op(0x71); }); if (apart !== null) set(apart);
        rows.set(n, { ...p, pairs: two.plan, clear: apart }); p.loops.forEach((l) => taken.add(l));
      });
      const abreast = new Map(), ever = always(plan.known);      // ... and those that then do the rest of both in order
      V.laneWalk(plan.s, (n) => {
        const p = n.kind === 'For' && !pairs.has(n) && !taken.has(n) && abreastPlan(n, { arrays, ever, sure, nsw: plan.nsw, steady: atHand(plan) }); if (!p) return; p.apart.flat().forEach(at);
        let apart = null; const far = (l) => { get(l); op(0xad); }, hd = (r) => arrays.get(r); if (p.apart.length) apart = newLocal(I32);
        p.apart.forEach(([a, b], i) => {      // (two slices may be about the same bytes)
          if (!isBytes(a.type)) { get(hd(a).data); get(hd(b).data); op(0x47); } else [[a, b], [b, a]].forEach(([x, y], k) => { far(hd(x).data); get(hd(x).len); op(0x7c); far(hd(y).data); op(0x57); if (k) op(0x72); }); if (i) op(0x71);
        });
        if (apart !== null) set(apart); abreast.set(n, { plan: p, apart });
      });
      env.fast = (env.fast || 0) + 1;
      get(done()); op(0x04, EMPTY); labels.push(null);
      if (whole) {
        writes.forEach(rec => { unnoted(at(rec).head, at(rec).data); op(0x45, 0x04, EMPTY); labels.push(null); get(at(rec).head); op(0x41, ...sleb(arrStride(rec.type))); call(H.logall); end(); });
      }
      emitWith({ arrays, ok: sure, always: new Set(plan.known.filter((k) => k.always).map((k) => k.n)), nsw: plan.nsw, moving, noLog: true, pairs, rows, abreast }, plan.s);
      op(0x05); if (far) { const had = tooFar; tooFar = s; try { stmt(s); } finally { tooFar = had; } } else emitWith({ ...slow, second: true }); end();
      return true;
    }
    // ---- loops: the part before the first round (run once), and the rounds (re-enterable: all
    // state between rounds lives in locals, so an outlined copy can pick up where the inline one left)
    function loopInit(s) {
      if (s.kind === 'While') {   // room to remember the variables that decide whether the loop ends
        const vars = nest && nest.moving.has(s) ? null : V.stuckVars(s, T.decls), ctx = {};
        const find = findPlan(s); if (find) findStart(ctx, find, recSlot(find.rec).locals[0], () => { expr(find.limit.e); if (find.limit.last) op(0x42, 1, 0x7c); });
        const as1 = !find && !V.planScan(s) && !V.planSkip(s) && !V.planEvery(s) && V.asFor(s), far = as1 && farPlan(as1.s); if (far) farStart(ctx, far, recSlot(as1.s.rec).locals[0], () => expr(as1.s.iter.hi), as1.last);
        if (live(s.decreases).length) { ctx.dec = newLocal(I64); op(0x42, ...sleb64(2 ** 62)); set(ctx.dec); }   // above any int that gets this far
        if (!vars) return ctx;
        ctx.st = newLocal(I32); op(0x41, 0); set(ctx.st);
        vars.forEach((r, k) => { ctx['p' + k] = newLocal(T.tys(r.type)[0]); });
        return ctx;
      }
      if (s.iter.kind === 'Range') {
        const v = recSlot(s.rec).locals[0], h = newLocal(I64);
        as(s.iter.lo, I64); set(v); as(s.iter.hi, I64); set(h);
        const ctx = { v, h }; if (s.edge) return ctx; const plan = !bopts.noSimd && hasSimd() && V.planLanes(s);
        if (plan) {
          let size = 0; V.laneWalk(plan.rest, () => { size++; });       // the ordered part is written out once per lane
          if (size <= 80) {
            ctx.lim = newLocal(I64); ctx.skip = newLocal(I64); ctx.credit = newLocal(I32); ctx.tick = newLocal(I32);
            get(v); set(ctx.lim); op(0x42, 0); set(ctx.skip); op(0x41, ...sleb(192)); set(ctx.credit); op(0x41, 0); set(ctx.tick);
            ctx.wide = { plan, slots: new Map(), home: new Map(), fixed: new Map(), pool: [], bad: newLocal(V128), last: newLocal(I64) };
          }
        }
        const rows = !ctx.wide && nest && nest.rows && nest.rows.get(s); if (rows) { rowsStart(ctx, rows); return ctx; }
        const two = ctx.wide || leftBehind(s) ? null : nest ? nest.abreast && nest.abreast.get(s) : ((p) => p && { plan: p, apart: null })(abreastPlan(s, null));
        const plain = two && !two.plan.work.sines && !two.plan.rows.length && !two.plan.rest.length && !V.planSkip(s) && farPlan(s);      // (that's quicker, where it can)
        if (two && !plain) {
          ctx.abreast = two; ctx.lim = newLocal(I64); ctx.skip = newLocal(I64); let ok = two.apart;
          if (two.plan.small) {      // none of its numbers is as large as 2^43: then all its sums fit
            const l = newLocal(I32), all = [() => get(v), () => get(h), ...two.plan.small.map((e) => () => expr(e))]; if (ok === null) op(0x41, 1); else get(ok); set(l); ok = l; get(v); get(h); op(0x53, 0x04, EMPTY); labels.push(null);
            all.forEach((make, i) => { make(); op(0x42, ...sleb64(2n ** 43n), 0x7c); if (i) op(0x84); }); op(0x42, 44, 0x88, 0x50); get(l); op(0x71); set(l); end();
          }
          get(v); if (ok !== null) { get(h); get(ok); op(0x1b); } set(ctx.lim); op(0x42, 0); set(ctx.skip); return ctx;
        }
        ctx.every = !ctx.wide && V.planEvery(s); if (ctx.every) toCounted(ctx.every, v, s.iter.lo);
        const find = !ctx.wide && findPlan(s); if (find) findStart(ctx, find, v, () => get(h));
        const far = plain || (!ctx.wide && !ctx.every && !find && !(nest && nest.pairs && nest.pairs.get(s)) && !V.planSkip(s) && farPlan(s)); if (far) farStart(ctx, far, v, () => get(h));
        return ctx;
      }
      if (packed(s.iter)) { const v = newLocal(I64); op(0x42, 0); set(v); return { v, h: flagLen(s.iter.rec), over: V.planOver(s) || {} }; }
      const own = T.text && s.iter.ty.k;
      if (own === 'str') {   // its characters
        const p = newLocal(I32), n = newLocal(I32), i = newLocal(I32); expr(s.iter); tee(p); op(0x28, 2, 0); set(n); get(p); call(H.tflat); set(p); op(0x41, 0); set(i); return { text: p, letters: n, i, sl: recSlot(s.rec) };
      }
      if (own === 'map') {   // its keys, as they are when their turn comes
        const m = newLocal(I32), i = newLocal(I32); expr(s.iter); set(m); op(0x41, 0); set(i);
        walkNote(m); get(m); get(m); op(0x28, 2, 12, 0x41, 1, 0x6a, 0x36, 2, 12); return { map: m, i, sl: recSlot(s.rec) };
      }
      // over an array: the length and data are read again each round, as JavaScript's for-of does
      const at = s.iter.ty, stride = arrStride(at), leaves = elemLeaves(at);
      const a = newLocal(I32), i = newLocal(I32), addr = newLocal(I32);
      expr(s.iter); set(a); op(0x41, 0); set(i);
      const raw = isBytes(at) ? { data: newLocal(I32), len: newLocal(I64) } : null; if (raw) { get(a); op(0x28, 2, 8); set(raw.data); get(a); op(0x35, 2, 0); set(raw.len); }      // bytes stay where they are, and as many
      const hd = raw || (!s.byRef && s.iter.kind === 'Ident' && nest && nest.arrays.get(s.iter.rec));
      if (s.byRef) slot.set(s.rec, { ref: { arr: a, idx: i, stride } });
      const ctx = { a, i, addr, stride, leaves, hd, ...raw, sl: s.byRef ? null : recSlot(s.rec) }, find = findPlan(s), size = () => { if (hd) { get(hd.len); op(0xa7); } else { get(a); op(0x28, 2, 0); } }; if (find) findStart(ctx, find, i, size);
      const far = !find && !s.byRef && farPlan(s); if (far) farStart(ctx, far, i, size);
      return ctx;
    }
    // a whole round moved none of them: the loop can't end. Rerun on JavaScript, which stops with the message.
    function stuckCheck(s, ctx) {
      const vars = V.stuckVars(s, T.decls);
      get(ctx.st);
      vars.forEach((r, k) => {
        const l = recSlot(r).locals[0], ty = T.tys(r.type)[0];
        if (T.isText(r.type)) { get(l); get(ctx['p' + k]); call(H.teq); op(0x71); get(l); set(ctx['p' + k]); return; }
        get(l); get(ctx['p' + k]);
        if (ty === F64) op(0xbd); if (ty === F64) { const x = newLocal(I64); set(x); op(0xbd); get(x); }
        op(ty === I32 ? 0x46 : 0x51, 0x71); get(l); set(ctx['p' + k]);
      });
      bailIf(); op(0x41, 1); set(ctx.st);
    }
    // A loop of which only every so-manieth round does something (see planEvery): moves v up to the first that does, from v on.
    // `from`: what v was given, if that's known.
    function toCounted(plan, v, from) {
      const { by, at, up } = plan, twos = Number.isInteger(Math.log2(by)), r = newLocal(I64);
      if (from && from.kind === 'Num' && Number(from.value) < 2 ** 53) { op(0x42, ...sleb64(V.everyFrom(plan, BigInt(from.value)))); set(v); return; }
      if (up) { get(v); op(0x42, 0, 0x53, 0x04, EMPTY); labels.push(null); op(0x42, ...sleb64(at)); set(v); op(0x05); }      // (at is there already then)
      op(0x42, ...sleb64(at)); get(v); if (!twos) op(0x42, ...sleb64(by), 0x81); op(0x7d); set(r);                 // how far, give or take `by`
      get(v); if (twos) { get(r); op(0x42, ...sleb64(by - 1), 0x83); } else { get(r); get(r); op(0x42, 63, 0x87, 0x42, ...sleb64(by), 0x83, 0x7c); } op(0x7c); set(v);
      if (up) end();
    }
    // The same for a while, at the start of a round: up to the next one that does something. Is there none? Then on to the last round, and to `none`.
    function everyAhead(plan, none) {
      const i = recSlot(plan.rec).locals[0], x = newLocal(I64), last = newLocal(I64); get(i); set(x); toCounted(plan, x);
      expr(plan.limit.e); if (!plan.limit.last) op(0x42, 1, 0x7d); set(last);
      get(x); get(last); get(x); get(last); op(0x53, 0x1b); set(i); get(x); get(last); op(0x55, 0x0d, ...uleb(depthTo(none)));
    }
    const findPlan = (s) => (!bopts.noSimd && hasSimd() ? V.planFind(s) : null);
    // A loop that only asks something (see planFind) does its first few rounds as written: up to `lim`. Then all the places that are
    // left are asked about together, and it goes on from the first that says yes: up to `top`, where it ends (which stays the same).
    // (All of it as written if it's short: `lim` is `top` then.)
    function findStart(ctx, find, i, top) {
      const type = localType(i), wide = type === I64; ctx.find = find; ctx.top = newLocal(type); ctx.lim = newLocal(type);
      top(); set(ctx.top); get(i); op(wide ? 0x42 : 0x41, V.FIND_AFTER, wide ? 0x7c : 0x6a); get(ctx.top);
      get(ctx.top); get(i); op(...(wide ? [0x7d, 0x42, ...sleb64(V.FIND_AFTER + V.FIND_LEAST), 0x59] : [0x6b, 0x41, ...sleb(V.FIND_AFTER + V.FIND_LEAST), 0x4f]), 0x1b); set(ctx.lim);
    }
    // Around the loop: another one that asks. (With a call inside the loop itself, V8 wouldn't unroll it.)
    function findOpen(ctx) { ctx.more = {}; ctx.part = {}; op(0x03, EMPTY); labels.push(ctx.more); block([], ctx.part); }
    function findTest(ctx, i) { get(i); get(ctx.lim); op(localType(i) === I64 ? 0x59 : 0x4f, 0x0d, ...uleb(depthTo(ctx.part))); }       // at the start of a round
    function findClose({ find, top, lim, a, hd }, i) {
      const { lists, same, ask, bits } = find, wide = localType(i) === I64;
      end(); get(i); get(top); op(wide ? 0x59 : 0x4f, 0x0d, ...uleb(depthTo('brk')));
      for (const l of lists) {
        const h = l.node ? nest && nest.arrays.get(l.node.rec) : hd; if (h) { get(h.data); get(h.len); continue; }
        const x = l.node ? newLocal(I32) : a; if (l.node) { expr(l.node); set(x); } get(x); op(0x28, 2, 8); get(x); op(0x28, 2, 0, 0xad);
      }
      same.forEach(({ e, t }) => as(e, { int: I64, float: F64, bool: I32 }[t]));
      get(i); if (!wide) op(0xad); get(top); if (!wide) op(0xad); op(callTo(finder(lists.map((l) => [l.low, l.high]), same.map((x) => x.t), ask, bits, env, typeOf))); if (!wide) op(0xa7); set(i);
      get(top); set(lim); op(0x0c, 0); end();
    }
    // A loop whose rounds need nothing of each other (see planStretch in stretch.js): a stretch at a time goes to `stretcher`, and what's left is
    // done as written. `i` counts, `top()` is where it ends (one further if `last`). After a stretch that went wrong, `wait` rounds are done as written.
    const farPlan = (s) => {
      if (bopts.noSimd || !hasSimd()) return null; const flat = (t) => T.isStruct(t) && T.flat(t).every((l) => l.k === 'int' || l.k === 'float' || l.k === 'bool');
      const plan = V.planStretch(s, { web: true, most: SAFE, R: env.R, flat, sure: (e) => (!!nest && nest.ok.has(e)) || vouched.has(e) || surely(e), always: (e) => !!nest && nest.always.has(e), exact: (n) => !!nest && nest.nsw.has(n), quiet: (x) => (!!nest && nest.noLog) || quiet(x.rec), differ: () => false });
      return plan && plan.changes.every((r) => slot.has(r) && slot.get(r).locals) ? V.wasmStretch(s, plan, { T, env, typeOf, leb: { uleb, sleb, sleb64, f64, vec } }) : null;
    };
    function farStart(ctx, far, i, top, last) {
      const type = localType(i), wide = type === I64; ctx.far = { ...far, i, last }; ctx.top = newLocal(type); ctx.lim = newLocal(type); ctx.wait = newLocal(type);
      top(); if (last) op(0x42, 1, 0x7c); set(ctx.top); op(wide ? 0x42 : 0x41, ...sleb(V.STRETCH_FIRST)); set(ctx.wait); farLim(ctx, i, null);
    }
    function farLim({ top, lim }, i, w) {      // the rounds as written go up to `lim`: w more, or all that are left if they're few
      const wide = localType(i) === I64; get(i); if (w !== null) { get(w); op(wide ? 0x7c : 0x6a); } get(top); get(top); get(i); op(wide ? 0x7d : 0x6b); if (w !== null) { get(w); op(wide ? 0x7d : 0x6b); }
      op(wide ? 0x42 : 0x41, ...sleb(V.STRETCH_FEW), wide ? 0x59 : 0x4e, 0x1b); set(lim);
    }
    function farClose(ctx, i) {
      const { far, top, wait } = ctx, wide = localType(i) === I64, j = newLocal(localType(i)), w = newLocal(localType(i)), same = () => { get(j); get(i); op(wide ? 0x51 : 0x46, 0x1b); };
      end(); get(i); get(top); op(wide ? 0x59 : 0x4f, 0x0d, ...uleb(depthTo('brk')));
      for (const a of far.args) {
        if (a.from) { get(i); if (!wide) op(0xad); } else if (a.top) { get(top); if (far.last) op(0x42, 1, 0x7d); if (!wide) op(0xad); } else if (a.rec) get(recSlot(a.rec).locals[0]); else if (a.e) as(a.e, T.tys(tyOf(a.e)));
        else { const rec = 'data' in a ? a.data : a.len, hd = rec && nest && nest.arrays.get(rec); if (hd) get('data' in a ? hd.data : hd.len); else { get(rec ? recSlot(rec).locals[0] : ctx.a); op(0x28, 2, 'data' in a ? 8 : 0); if (!('data' in a)) op(0xad); } }
      }
      op(callTo(far.index)); if (!wide) op(0xa7); set(j); popTo(far.outs.map((r) => recSlot(r).locals[0]));
      get(wait); op(wide ? 0x42 : 0x41, 0); same(); set(w); get(wait); op(wide ? 0x42 : 0x41, 1, wide ? 0x86 : 0x74); op(wide ? 0x42 : 0x41, ...sleb(V.STRETCH_FIRST)); same(); set(wait);
      get(j); set(i); farLim(ctx, i, w); op(0x0c, 0); end();
    }
    // At the start of a round: pass over rounds that would do nothing (see planSkip). If the next eight all would,
    // back to `head`; otherwise on with the first that does something. `i` holds the counter.
    function skipAhead({ read, not, limit }, i, value, head) {
      if (packed(read.obj)) { const go = {}; block([], go); skipBits(read.obj, not, i, [{ last: limit.last, value: () => value(limit.e) }], go, head); end(); return; }
      const hd = nest && nest.arrays.get(read.obj.rec), data = newLocal(I32), room = newLocal(I64), x = newLocal(I64), go = {};
      block([], go);
      if (hd) { get(hd.data); set(data); get(hd.len); } else { const a = newLocal(I32); expr(read.obj); tee(a); op(0x28, 2, 8); set(data); get(a); op(0x28, 2, 0, 0xad); }
      set(room);
      get(i); op(0x42, 0, 0x53, 0x0d, 0); get(i); op(0x42, 7, 0x7c); get(room); op(0x59, 0x0d, 0);            // i < 0 or i + 7 >= len
      get(i); op(0x42, limit.last ? 6 : 7, 0x7c); value(limit.e); op(0x59, 0x0d, 0);
      get(data); get(i); op(0xa7, 0x6a, 0x29, 0, 0); if (not) op(0x42, ...sleb64('72340172838076673'), 0x85); tee(x); op(0x50, 0x04, EMPTY); labels.push(null);
      get(i); op(0x42, 8, 0x7c); set(i); op(0x0c, ...uleb(depthTo(head))); end();
      get(i); get(x); op(0x7a, 0x42, 3, 0x88, 0x7c); set(i);
      end();
    }
    // The same in a packed list, for what's left of the word of 64 flags that the counter is at. If none of them is on
    // (or off, with `not`): on to the next word, and `none`. Too close to the end of the list or to a limit for a whole
    // word: `rest`. Otherwise it goes on here, with the counter at the first that is.
    function skipBits(obj, not, i, limits, rest, none) {
      const rec = obj.rec, hd = nest && nest.arrays.get(rec), far = newLocal(I64), x = newLocal(I64);
      get(i); op(0x42, 63, 0x84); tee(far); get(flagLen(rec)); op(0x5a, 0x0d, ...uleb(depthTo(rest)));
      for (const { last, value } of limits) { get(far); value(); op(last ? 0x55 : 0x59, 0x0d, ...uleb(depthTo(rest))); }
      if (hd) get(hd.data); else { get(recSlot(rec).locals[0]); op(0x28, 2, 8); }
      get(i); op(0x42, 3, 0x88, 0xa7, 0x41, ...sleb(-8), 0x71, 0x6a, 0x29, 3, 0); if (not) op(0x42, ...sleb64(-1), 0x85); get(i); op(0x88); tee(x);
      op(0x50, 0x04, EMPTY); labels.push(null); get(far); op(0x42, 1, 0x7c); set(i); op(0x0c, ...uleb(depthTo(none))); end();
      get(i); get(x); op(0x7a, 0x7c); set(i);
    }
    // A loop that switches every so-manieth flag of a packed list (see planFill): all but the last of them by a function of
    // its own (`filler`), a word or eight flags at a time. The loop as written starts at that last one (switching it once
    // more changes nothing), and so does what comes after it: working out the next place, or failing because it isn't in the list.
    function fillAhead({ rec, obj, on, step, limit }) {
      const j = recSlot(rec).locals[0], top = newLocal(I64), s = newLocal(I64), len = flagLen(obj.rec), hd = nest && nest.arrays.get(obj.rec), no = {};
      block([], no);
      exact(limit.e); if (limit.last) op(0x42, 1, 0x7c); tee(top); get(len); get(top); get(len); op(0x53, 0x1b); set(top);
      get(j); op(0x42, 0, 0x53, 0x0d, 0); get(j); get(top); op(0x59, 0x0d, 0);
      exact(step); tee(s); op(0x42, 1, 0x7d, 0x42, ...sleb64(2 ** 40), 0x5a, 0x0d, 0);
      get(j); get(s); op(0x42, ...sleb64(V.FILL_LEAST), 0x7e, 0x7c); get(top); op(0x59, 0x0d, 0);
      if (hd) get(hd.data); else { get(recSlot(obj.rec).locals[0]); op(0x28, 2, 8); }
      get(j); get(top); get(s); op(callTo(filler(on, !bopts.noSimd && hasSimd(), env, typeOf))); set(j);
      end();
    }
    // A loop that looks for a place in a list, several places at a time (see planScan). Leaves the block `scanned`
    // with the answer, or falls through to the loop as written when there are too few places left, or when the
    // searches here keep stopping at the same place. Returns what to emit after that loop.
    function scanAhead({ rec, up, read, at, op: cmp, by, flip, not, limits }) {
      if (packed(read.obj)) {          // (upwards, at the counter itself: `quick` in planPacked)
        const rest = {}, on = {}; block([], rest); op(0x03, EMPTY); labels.push(on);
        skipBits(read.obj, !not, recSlot(rec).locals[0], limits.map(({ e, last }) => ({ last, value: () => expr(e) })), rest, on);
        op(0x0c, ...uleb(depthTo('scanned'))); end(); end(); return () => {};
      }
      const N = V.SCAN, i = recSlot(rec).locals[0], type = T.tys(read.ty)[0], stride = arrStride(read.obj.ty), leaf = elemLeaves(read.obj.ty)[0].k, simd = !bopts.noSimd && hasSimd() && leaf !== 'bit';
      const from = newLocal(I64), was = newLocal(I32), seen = newLocal(I32), data = newLocal(I32), room = newLocal(I64), addr = newLocal(I32), stops = newLocal(I32), rest = {}, again = {};
      const past = FIXED_GLOBALS + env.scans++, note = (k) => { op(0x41, 2, 0x74); k(); op(0x72); gset(past); };   // where the last eight stopped (see SCAN_MIXED)
      get(i); set(from); gget(past); op(0x41, ...sleb(0xffff), 0x71); tee(was); set(seen);
      block([], rest);
      get(was); op(0x41, 14, 0x76); get(was); op(0x41, 2, 0x74, 0x72, 0x41, ...sleb(0xffff), 0x71); get(was); op(0x46, 0x0d, ...uleb(depthTo(rest)));
      const hd = nest && nest.arrays.get(read.obj.rec);
      if (hd) { get(hd.data); set(data); get(hd.len); } else { const a = newLocal(I32); expr(read.obj); tee(a); op(0x28, 2, 8); set(data); get(a); op(0x28, 2, 0, 0xad); }
      op(0x42, ...sleb64(N - 1), 0x7d); tee(room); op(0x42, 0); get(room); op(0x42, 0, 0x55, 0x1b); set(room);   // below 0: 0
      const same = by && newLocal(type); if (by) { expr(by); set(same); }
      const tops = limits.map(({ e, last }) => { const l = newLocal(I64); expr(e); op(0x42, ...sleb64(N - 1 - (last ? 1 : 0)), up ? 0x7d : 0x7c); set(l); return l; });   // ints stay within 2^53 here
      const plus = (n) => { get(i); if (n) op(0x42, ...sleb64(n), 0x7c); }, base = up ? at : at - (N - 1);   // the lowest of the N places is i + base
      const fits = (n) => { plus(base + n); get(room); op(0x54); for (const l of tops) { plus(n); get(l); op(up ? 0x53 : 0x55, 0x71); } };
      const point = (n) => { get(data); plus(base + n); op(0xa7); if (stride > 1) op(0x41, ...sleb(stride), 0x6c); op(0x6a); set(addr); };
      const CMP = { [I64]: { '<': 0x53, '<=': 0x57, '>': 0x55, '>=': 0x59, '==': 0x51, '!=': 0x52 }, [F64]: { '<': 0x63, '<=': 0x65, '>': 0x64, '>=': 0x66, '==': 0x61, '!=': 0x62 }, [I32]: { '==': 0x46, '!=': 0x47 } }[type];
      const fails = (k) => {           // 1 if it stops at the k-th place
        const el = () => loadLeaf(addr, stride * (up ? k : N - 1 - k), leaf);
        if (cmp) { if (flip) { get(same); el(); } else { el(); get(same); } op(CMP[cmp]); } else el();
        if (!not) op(0x45);
      };
      op(0x03, EMPTY); labels.push(again);
      fits(0); op(0x45, 0x0d, ...uleb(depthTo(rest))); point(0);
      for (let k = 0; k < N; k++) { fails(k); if (k) op(0x41, k, 0x74, 0x72); }
      tee(stops); op(0x04, EMPTY); labels.push(null);
      get(i); get(stops); op(0x68); tee(stops); op(0xad, up ? 0x7c : 0x7d); set(i); get(seen); note(() => get(stops)); op(0x0c, ...uleb(depthTo('scanned'))); end();
      op(0x41, ...sleb(V.SCAN_MIXED)); set(seen); plus(up ? N : -N); set(i);
      if (simd) {                      // a long search: 2 N places at a time, asking only whether it stops among them
        const sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm), W = {}, far = up ? 0 : -N, wide = {};
        const VC = type === F64 ? { '==': 71, '!=': 72, '<': 73, '>': 74, '<=': 75, '>=': 76 } : { '==': 214, '!=': 215, '<': 216, '>': 217, '<=': 218, '>=': 219 };
        block([], W); op(0x03, EMPTY); labels.push(wide);
        fits(up ? N : -N); op(0x45, 0x0d, ...uleb(depthTo(W))); point(far);
        for (let k = 0; k < N; k++) {
          const el = () => { get(addr); sd(0, 3, ...uleb(16 * k)); }, one = () => { get(same); sd(type === F64 ? 20 : 18); };
          if (flip) { one(); el(); } else { el(); one(); }
          sd(VC[cmp]); if (k) sd(not ? 80 : 78);
        }
        if (not) { sd(83); } else { sd(195); op(0x45); }     // any that holds (it mustn't), or one that doesn't
        op(0x0d, ...uleb(depthTo(W))); plus(up ? 2 * N : -2 * N); set(i); op(0x0c, ...uleb(depthTo(wide))); end(); end();
      }
      op(0x0c, ...uleb(depthTo(again))); end(); end();
      return () => {
        const n = newLocal(I64); if (up) { get(i); get(from); } else { get(from); get(i); } op(0x7d); set(n);
        get(was); op(0x41, ...sleb(V.SCAN_MIXED)); get(n); op(0x42, N, 0x54, 0x1b); note(() => { get(n); op(0xa7, 0x41, N - 1, 0x71); });
      };
    }
    // Quicksort's inner loop, 64 places at a time (see planSplit in lanes.js). Before the loop as written, which does the rest.
    let ahead = null;                // the loop it has been done for
    function splitAhead({ i, j, obj, ty, left, right, by, early, limits }) {
      const vi = recSlot(i).locals[0], vj = recSlot(j).locals[0], type = T.tys(ty)[0], hd = nest && nest.arrays.get(obj.rec), skip = {}, again = {};
      const a = newLocal(I32), data = newLocal(I32), len = newLocal(I64), lo = newLocal(I64), hi = newLocal(I64), p = newLocal(type), x = newLocal(I32), y = newLocal(I32), u = newLocal(I32), v = newLocal(I32);
      const out = () => op(0x0d, ...uleb(depthTo(skip)));
      block([], skip);
      get(vi); if (early) op(0x42, 1, 0x7c); set(lo); get(vj); if (early) op(0x42, 1, 0x7d); set(hi);
      expr(obj); set(a); if (hd) { get(hd.data); set(data); get(hd.len); } else { get(a); op(0x28, 2, 8); set(data); get(a); op(0x28, 2, 0, 0xad); } set(len);
      get(lo); get(len); op(0x5a); out(); get(hi); get(len); op(0x5a); out(); get(hi); get(lo); op(0x7d, 0x42, V.SPLIT_LEAST - 1, 0x53); out();
      for (const { e, last, up } of limits) { get(up ? hi : lo); if (last) op(0x42, 1, up ? 0x7d : 0x7c); expr(e); op(up ? 0x55 : 0x53); out(); }
      if (!bare()) { get(data); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); get(a); get(hi); get(lo); op(0x7d, 0xa7); call(H.hold); op(0x45); out(); end(); }      // writes that may have to be undone
      const at = (l) => { get(data); get(l); op(0xa7, 0x41, 3, 0x74, 0x6a); };
      at(lo); set(x); at(hi); set(y); expr(by); set(p);
      op(0x03, EMPTY); labels.push(again);          // a stretch at a time, so that V8 can go over to its quick version of the function
      get(x); get(y); get(p); op(0x41, ...sleb(SPLIT_ROUNDS)); op(callTo(splitter(type, left, right, env, typeOf))); set(v); set(u);
      get(u); get(x); op(0x47); get(v); get(y); op(0x47, 0x72); get(u); set(x); get(v); tee(y); get(u); op(0x6b, 0x41, 8 * (V.SPLIT_LEAST - 1), 0x4e, 0x71, 0x0d, ...uleb(depthTo(again))); end();
      const back = (l, n) => { get(l); get(data); op(0x6b, 0x41, 3, 0x75, 0xac); if (early) op(0x42, 1, n); };
      back(x, 0x7d); set(vi); back(y, 0x7c); set(vj);
      end();
    }
    function loopPart(s, ctx, outer) {   // outer: a chunk may end between its rounds
        if (s.kind === 'While') {
          const scan = !ahead && V.planScan(s); if (scan) block([], 'scanned');        // (few places are left after splitAhead)
          const after = scan && scanAhead(scan);
          if (givesBack(s)) {
            block([], 'brk'); op(0x03, EMPTY); labels.push(null); const back = roundBack(), no = {}, whole = {};
            block([], whole); block([], no); block([], 'cont');
            live(s.invariants).forEach(guard); condFalse(s.cond, no);
            if (ctx.dec !== undefined) { const m = newLocal(I64); fails.push('bail'); expr(live(s.decreases)[0].expr); fails.pop(); tee(m); get(ctx.dec); op(0x5a); bailIf(); get(m); set(ctx.dec); }
            if (ctx.st !== undefined) stuckCheck(s, ctx);
            loopCtx.push([jsDepth, memDepth, back.keep]); stmts(s.body); loopCtx.pop();
            end(); op(0x0c, ...uleb(depthTo(whole))); end(); back.done(); op(0x0c, ...uleb(depthTo('brk'))); end();
            back.done(); backEdge(outer); op(0x0c, 0); end(); end(); if (scan) { after(); end(); } return;
          }
          const hop = ctx.find || ctx.far, fi = ctx.find ? recSlot(ctx.find.rec).locals[0] : hop && hop.i;
          block([], 'brk'); if (hop) findOpen(ctx); op(0x03, EMPTY); labels.push('cont'); tidyRound(ctx);
          live(s.invariants).forEach(guard);
          if (hop) findTest(ctx, fi); else condFalse(s.cond, 'brk');
          if (ctx.dec !== undefined) {   // at least 0, and less than last round: one comparison without signs is both
            const m = newLocal(I64);
            fails.push('bail'); expr(live(s.decreases)[0].expr); fails.pop();
            tee(m); get(ctx.dec); op(0x5a); bailIf(); get(m); set(ctx.dec);
          }
          if (ctx.st !== undefined) stuckCheck(s, ctx);
          const skip = !ctx.find && V.planSkip(s), every = V.planEvery(s); if (skip) skipAhead(skip, recSlot(skip.rec).locals[0], (x) => expr(x), 'cont');
          loopCtx.push([jsDepth, memDepth, ctx.keep]);
          if (every) { const none = {}; block([], none); everyAhead(every, none); stmts(every.body); end(); stmt(every.step); } else stmts(s.body);
          loopCtx.pop(); backEdge(outer); op(0x0c, 0); end(); if (hop) leap(ctx, fi); end(); if (scan) { after(); end(); } return;
        }
        if (s.iter.kind === 'Range') {
          const { v, h } = ctx;
          const again = {}, two = !ctx.wide && nest && nest.pairs && nest.pairs.get(s);
          block([], 'brk'); if (two) pairRounds(s, two, ctx, outer); if (ctx.rows) rowsAhead(ctx, outer);
          const hop = ctx.find || ctx.far; if (hop) findOpen(ctx); op(0x03, EMPTY); labels.push(again); tidyRound(ctx); if (ctx.abreast) abreastRounds(s, ctx, outer);
          if (hop) findTest(ctx, v); else { get(v); get(h); op(0x59, 0x0d, 1); }
          if (ctx.wide) wideRounds(s, ctx, outer, again);
          const skip = !ctx.wide && !ctx.find && V.planSkip(s); if (skip) skipAhead(skip, v, () => get(h), again);
          const back = givesBack(s) && roundBack();
          live(s.invariants).forEach(guard);
          block([], 'cont'); loopCtx.push([jsDepth, memDepth, back ? back.keep : ctx.keep]); stmts(ctx.every ? ctx.every.body : s.body); loopCtx.pop(); end(); if (back) back.done();
          get(v); op(0x42, ...sleb64(ctx.every ? ctx.every.by : 1), 0x7c); set(v); backEdge(outer); op(0x0c, 0);
          end(); if (hop) leap(ctx, v); end(); return;
        }
        if (ctx.over) {     // the flags of a packed list
          const { v, h, over: { not } } = ctx, again = {}, go = {}, hd = nest && nest.arrays.get(s.iter.rec);
          block([], 'brk'); op(0x03, EMPTY); labels.push(again); tidyRound(ctx);
          if (not !== undefined) { block([], go); skipBits(s.iter, not, v, [], go, again); end(); }
          get(v); get(h); op(0x59, 0x0d, 1);
          if (hd) get(hd.data); else { get(recSlot(s.iter.rec).locals[0]); op(0x28, 2, 8); }
          get(v); op(0x42, 3, 0x88, 0xa7, 0x6a, 0x2d, 0, 0); get(v); op(0xa7, 0x41, 7, 0x71, 0x76, 0x41, 1, 0x71); set(recSlot(s.rec).locals[0]);
          const back = givesBack(s) && roundBack(); live(s.invariants).forEach(guard);
          block([], 'cont'); loopCtx.push([jsDepth, memDepth, back ? back.keep : ctx.keep]); stmts(s.body); loopCtx.pop(); end(); if (back) back.done();
          get(v); op(0x42, 1, 0x7c); set(v); backEdge(outer); op(0x0c, 0);
          end(); end(); return;
        }
        const { a, i, addr, stride, leaves, sl, hd } = ctx;
        const hop = ctx.find || ctx.far; block([], 'brk'); if (hop) findOpen(ctx); op(0x03, EMPTY); labels.push(null); tidyRound(ctx);
        if (ctx.text !== undefined || ctx.map !== undefined) {
          const back = givesBack(s) && roundBack(), m = ctx.map, over = {}, key = sl.locals[0], out = () => { if (back) back.done(); };
          block([], over); block([], 'cont');
          if (m === undefined) { get(i); get(ctx.letters); op(0x4f, 0x0d, ...uleb(depthTo(over))); get(ctx.text); get(i); get(ctx.letters); call(H.tnext); tee(key); op(0x28, 2, 0); get(i); op(0x6a); set(i); }
          else {
            get(i); get(m); op(0x28, 2, 4, 0x4f, 0x0d, ...uleb(depthTo(over)));
            get(m); op(0x28, 2, 20); get(i); op(0x41, 4, 0x74, 0x6a, 0x28, 2, 0); set(key); get(i); op(0x41, 1, 0x6a); set(i);
            get(key); op(0x45, 0x0d, ...uleb(depthTo('cont')));     // removed
          }
          live(s.invariants).forEach(guard);
          loopCtx.push([jsDepth, memDepth, back ? back.keep : ctx.keep]); stmts(s.body); loopCtx.pop(); end();
          out(); backEdge(outer); op(0x0c, 1); end();
          out(); op(0x0c, ...uleb(depthTo('brk'))); end(); end();
          if (m !== undefined) { walkNote(m); get(m); get(m); op(0x28, 2, 12, 0x41, 1, 0x6b, 0x36, 2, 12); }
          return;
        }
        if (hop) findTest(ctx, i); else { get(i); if (hd) { get(hd.len); op(0xa7); } else { get(a); op(0x28, 2, 0); } op(0x4f, 0x0d, 1); }
        if (sl) { if (hd) get(hd.data); else { get(a); op(0x28, 2, 8); } get(i); times(stride); op(0x6a); set(addr); }
        if (sl) { readPlace(memPlace(addr, leaves)); popTo(sl.locals); }
        const back = givesBack(s) && roundBack();
        live(s.invariants).forEach(guard);
        block([], 'cont'); loopCtx.push([jsDepth, memDepth, back ? back.keep : ctx.keep]); stmts(s.body); loopCtx.pop(); end(); if (back) back.done();
        get(i); op(0x41, 1, 0x6a); set(i); backEdge(outer); op(0x0c, 0);
        end(); if (hop) leap(ctx, i); end();
    }
    const leap = (ctx, i) => (ctx.find ? findClose : farClose)(ctx, i);
    // Two rounds of a float loop over lists at once (see planPairs in lanes.js). An odd one goes first, by itself: in
    // `for i in 0..n { for j in i + 1..n` the pairs then fall on the same places for every i. If they didn't, the
    // processor would have to wait for what it had just written. The ordinary loop after it does short loops,
    // and all of them when two lists or two places turn out to be the same.
    function pairRounds(s, { plan, apart }, ctx, outer) {
      const { v, h } = ctx, sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm), first = [], fixed = new Map(), bases = new Map(), sums = new Map(), jb = newLocal(I32), skip = {};
      const before = (f) => { const was = code; code = first; f(); code = was; };      // done once, before the rounds
      env.pairs = (env.pairs || 0) + 1;
      const offset = (p) => p.terms.forEach((t, i) => { if (!i && t.minus) op(0x42, 0); expr(t.e); if (i || t.minus) op(t.minus ? 0x7d : 0x7c); });   // the whole index is known to be in range, so this may wrap
      const base = (p) => { if (!bases.has(p)) { const data = nest.arrays.get(p.rec).data; if (!p.terms.length) bases.set(p, data); else { const b = newLocal(I32); bases.set(p, b); before(() => { get(data); offset(p); op(0xa7, 0x41, 3, 0x74, 0x6a); set(b); }); } } return bases.get(p); };
      const address = (p) => { get(base(p)); get(jb); op(0x6a); };
      const once = (n, type, make) => { if (!fixed.has(n)) { const l = newLocal(type); fixed.set(n, l); before(() => { make(); set(l); }); } return fixed.get(n); };
      const sumOf = (p) => { if (!sums.has(p)) { const l = newLocal(F64); sums.set(p, l); before(() => { expr(p.node); set(l); }); } return sums.get(p); };
      // the body, for one round or two
      const rounds = (two) => {
        const type = two ? V128 : F64, vars = new Map(), at = new Map(), was = code, body = []; let count = null;
        const math = (o) => (two ? sd({ '+': 240, '-': 241, '*': 242, '/': 243 }[o]) : op({ '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3 }[o]));
        const steady = (e) => {
          if (!two && e.kind === 'Num') { as(e, F64); return; }
          const n = plan.key(e) + (tyOf(e).k === 'int' ? 'i' : ''), one = once(n, F64, () => as(e, F64)); get(two ? once(n + ' twice', V128, () => { get(one); sd(20); }) : one);
        };
        const read = (p) => { if (!at.has(p)) { const l = newLocal(type); address(p); if (two) sd(0, 3, 0); else op(0x2b, 3, 0); set(l); at.set(p, l); } get(at.get(p)); };
        const value = (e) => {
          e = V.bare(e); if (plan.still(e)) { steady(e); return; }
          switch (e.kind) {
            case 'Ident':
              if (e.rec !== s.rec) { get(vars.get(e.rec)); return; }
              if (count === null) { count = newLocal(type); get(v); op(0xb9); if (two) { sd(20); sd(12, ...f64(0), ...f64(1)); sd(240); } set(count); }
              get(count); return;
            case 'Unary': value(e.e); if (two) sd(237); else op(0x9a); return;
            case 'Call': value(e.args[0]); if (e.callee.name === 'float') return; if (two) sd(e.callee.name === 'sqrt' ? 239 : 236); else op(MATH1[e.callee.name]); return;
            case 'Index': read(plan.place(e)); return;
          }
          value(e.l); value(e.r); math(e.op);
        };
        code = body; get(v); op(0xa7, 0x41, 3, 0x74); set(jb);
        for (const n of plan.body) {
          if (n.index) continue;
          if (n.let) { if (n.op) get(vars.get(n.let)); value(n.value); if (n.op) math(n.op); if (!vars.has(n.let)) vars.set(n.let, newLocal(type)); set(vars.get(n.let)); continue; }
          if (n.place) {
            if (n.op) read(n.place); value(n.value); if (n.op) math(n.op); const l = at.has(n.place) ? at.get(n.place) : newLocal(type); set(l); at.set(n.place, l);
            address(n.place); get(l); if (two) sd(11, 3, 0); else op(0x39, 3, 0); continue;
          }
          const l = n.sum.rec ? sumOf(n.sum) : slot.get(n.sum).locals[0], ts = n.terms.map((t) => { value(t.e); const x = newLocal(type); set(x); return x; });
          get(l); for (const lane of two ? [0, 1] : [0]) n.terms.forEach((t, i) => { get(ts[i]); if (two) sd(33, lane); op(t.minus ? 0xa1 : 0xa0); }); set(l);
        }
        get(v); op(0x42, two ? 2 : 1, 0x7c); set(v); code = was; return body;
      };
      const calm = plan.body.filter((n) => n.still); let was = code; code = first; for (const n of calm) stmt(n.index); code = was;
      const single = rounds(false), pair = rounds(true);
      block([], skip); const toSkip = () => op(0x0d, ...uleb(depthTo(skip)));
      get(v); get(h); op(0x42, plan.least - 1, 0x7d, 0x59); toSkip(); if (calm.length) { for (const x of first) code.push(x); first.length = 0; }
      if (apart !== null) { get(apart); op(0x45); toSkip(); }
      const start = s.iter.lo, after = (e) => start.kind === 'Bin' && start.op === '+' && start.r.kind === 'Num' && Number(start.r.value) >= 1 && plan.key(start.l) === plan.key(e);   // `for j in i + 1..n` never comes to i
      const tested = new Set();
      for (const [a, b] of plan.clear) {
        if (!b.terms.length && after(a.node.idx)) continue;
        const name = [a.node.idx, ...b.terms.map((t) => t.e)].map(plan.key).join() + b.terms.map((t) => +t.minus); if (tested.has(name)) continue; tested.add(name);
        expr(a.node.idx); if (b.terms.length) { offset(b); op(0x7d); } get(v); op(0x7d); get(h); get(v); op(0x7d, 0x54); toSkip();      // how far it is from the first round's place: less than there are rounds?
      }
      for (const x of first) code.push(x);
      get(h); get(v); op(0x7d, 0xa7, 0x41, 1, 0x71, 0x04, EMPTY); labels.push(null); for (const x of single) code.push(x); end();
      op(0x03, EMPTY); labels.push(null); for (const x of pair) code.push(x);
      if (budget) { get(budget.B); op(0x41, 1, 0x6b); set(budget.B); }
      get(v); get(h); op(0x53); if (budget && outer) { get(budget.B); op(0x41, 0, 0x4e, 0x71); } op(0x0d, 0); end();
      for (const [p, l] of sums) { get(nest.arrays.get(p.rec).data); expr(p.node.idx); op(0xa7, 0x41, 3, 0x74, 0x6a); get(l); op(0x39, 3, 0); }
      backEdge(outer); end();
    }
    const twice = (type, x) => op(0x41, 0, 0xfd, 10, 3, ...uleb(env.numAt(type === F64 ? new BigInt64Array(new Float64Array([Number(x)]).buffer)[0] : BigInt(x))));      // a number, in both halves of a register
    const nearly = (e) => { const [lo, hi] = env.R.of(e); return lo >= -(2 ** 51) && hi <= 2 ** 51; };
    // Two whole numbers on the stack become floats. near: they're within 2^51, and then the bits of 1.5 * 2^52 with such a number added are the bits of that sum. Any others in two
    // parts, the upper 32 bits and the lower. (V8 turns a whole number into a float with a register that other things leave something in: if every round of a loop did that, each
    // would wait for the one before to be done.) fixed(type, x): puts a number in both halves of a register
    function toFloats(near, fixed) {
      const sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm); if (near) { fixed(F64, 1.5 * 2 ** 52); sd(206); fixed(F64, 1.5 * 2 ** 52); sd(241); return; }
      const l = newLocal(V128); tee(l); get(l); sd(13, 4, 5, 6, 7, 12, 13, 14, 15, 0, 1, 2, 3, 0, 1, 2, 3); sd(254); fixed(F64, 2 ** 32); sd(242);
      get(l); fixed(I64, 0xffffffff); sd(78); fixed(F64, 2 ** 52); sd(80); fixed(F64, 2 ** 52); sd(241); sd(240);
    }
    // Two rounds of a loop at once, as far as they don't have to be done in order: see planAbreast in abreast.js. (`abreast` in llvm.js does eight.)
    // known: what the test before the nest has seen to, or null for a loop that uses no list
    function abreastPlan(n, known) {
      if (bopts.noSimd || !hasSimd() || n.kind !== 'For' || n.iter.kind !== 'Range' || V.planLanes(n) || V.planEvery(n) || V.planFind(n)) return null;
      const memory = (t) => T.isArr(t) || isBytes(t), fits = (e) => size(e.kind === 'Assign' ? env.R.bin(e.op[0], e.target, e.value) : env.R.bin(e.op, e.l, e.r)) < SAFE, small = (f, by) => { const x = Number(f) * by; return Math.abs(x) < 2 ** 24; };
      const p = V.planAbreast(n, {
        fixed: (rec) => !!rec.wasmConst || (!rec.byRef && !rec.inout && !rec.global && (memory(rec.type) ? !!known && (known.arrays.has(rec) || known.steady(rec)) : T.tys(rec.type).length === 1)),
        there: (e) => !!known && known.ever.has(e), exact: (e) => (!!known && known.nsw.has(e)) || fits(e), writes: () => !!known, quiet: (l) => !risks(null, l, known && ((e) => known.sure.has(e))).fails,
        range: (e) => env.R.of(e), many: 2,
      });
      if (!p) return null; let after = 0; V.laneWalk(p.rest, () => { after++; }); if (after > 150) return null;      // (it's written once for each of the two)
      const { steps, order, lists, rows, work } = p, unit = (at) => (at.as === 'list' ? arrStride(at.rec.type) : 1), places = [...order.map((i) => steps[i].place), ...lists.map((x) => x.place), ...rows.map((x) => x.place)].filter(Boolean);
      if (!places.every((at) => small(at.form.by, unit(at)) && small(at.form.plus, unit(at))) || !rows.every((r) => r.cols.every((c) => small(c.at, 1)))) return null;
      if (!order.some((i) => steps[i].of === 'f' || (steps[i].t === 'f' && !['num', 'same', 'read'].includes(steps[i].op))) && !rows.length && !(work.must && lists.length)) return null;      // (whole numbers: see stretch.js)
      return V.abreastAny || work.sines || work.cols || (work.must && lists.length) || work.sums >= (p.rest.length ? 8 : 2) ? p : null;
    }
    // It goes on as long as there are two rounds left. Where a sine is too far out for the steps written here, or a row would get what's no number (that has to
    // be written in one way), the loop as written does those two, and the next 2, 6, 14...: until the counter is at ctx.lim.
    function abreastRounds(s, { v, h, lim, skip, keep, abreast: { plan } }, outer) {
      const { steps, order, bad, must, lists, rows, first, rest, cells, again } = plan, sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm), out = {}, setup = [], last = newLocal(I64), from = newLocal(I64);
      const AND = 78, OR = 80, NOT = 77, XOR = 81, SELECT = 82, once = (type, make) => { const l = newLocal(type); setup.push(() => { make(); set(l); }); return l; }, into = (make) => { const l = newLocal(V128); make(); set(l); return l; };
      const lanes = (...l) => sd(13, ...l.flatMap((k) => [0, 1, 2, 3].map((b) => 4 * k + b))), ints = (x) => twice(I64, x), floats = (x) => twice(F64, x), named = (f) => [...f.terms].map(([n, x]) => `${n}*${x.times}`).sort().join('+');
      (env.abreast = env.abreast || []).push(f.name);
      // ---- once: what stays the same ----
      const fixed = new Map(), steady = (i) => steps[i].op === 'num' || steps[i].op === 'same', constant = (key, make) => { if (!fixed.has(key)) fixed.set(key, once(V128, make)); return fixed.get(key); };
      const stays = (i) => {
        const { op: o, t, v: x, e } = steps[i]; return constant(i, () => {
          if (o === 'num') { if (t === 'f') floats(x); else ints(t === 'b' ? (x ? -1 : 0) : x); return; }
          if (t === 'f') { as(e, F64); sd(20); } else if (t === 'i') { expr(e); sd(18); } else { op(0x42, 0); expr(e); op(0xad, 0x7d); sd(18); }
        });
      };
      const one = () => constant('one', () => ints(1)), sums = new Map();
      const terms = (f) => { let some = false; for (const { e, times } of f.terms.values()) { expr(e); if (times !== 1n) op(0x42, ...sleb64(times), 0x7e); if (some) op(0x7c); some = true; } if (!some) op(0x42, 0); };
      const same = (f) => { const n = named(f); if (f.terms.size && !sums.has(n)) sums.set(n, once(I64, () => terms(f))); return sums.get(n); };      // (what's worked out before the loop from this has to come after it there)
      const value = (f) => {      // of a form, in the first of the two rounds: on the stack, in 64 bits
        get(v); if (f.by !== 1n) op(0x42, ...sleb64(f.by), 0x7e); if (f.terms.size) { get(same(f)); op(0x7c); } if (f.plus) op(0x42, ...sleb64(f.plus), 0x7c);
      };
      // Floats that go along with the counter, and what a division of it leaves, are numbers of their own, each a step further after every two rounds.
      const running = new Map(), along2 = (f, key, start, step) => { if (!running.has(key)) { same(f); running.set(key, { l: once(V128, start), step }); } return running.get(key).l; };
      const pair = (type, x) => { x(0); if (type === F64) { op(0xb9); sd(20); } else sd(18); x(1); if (type === F64) { op(0xb9); sd(34, 1); } else sd(30, 1); }, fixedOf = (type, x) => (type === F64 ? constant(`float ${x}`, () => floats(Number(x))) : constant(`int ${x}`, () => ints(x)));
      const inRound = (f, k) => { value(f); if (k) op(0x42, ...sleb64(f.by), 0x7c); }, nameOf = (f) => `${f.by}~${named(f)}~${f.plus}`, isF = (type) => type === F64;
      const counted = (f) => along2(f, `f ${nameOf(f)}`, () => pair(F64, (k) => inRound(f, k)), (l) => { get(l); get(fixedOf(F64, 2n * f.by)); sd(240); set(l); });
      const wrapped = ({ form: f, plus: n, of }, type) => {
        const key = `${type} ${nameOf(f)} ${n}`, left = along2(f, `${key} %`, () => pair(type, (k) => { inRound(f, k); op(0x42, ...sleb64(n), 0x82); }), (l) => {
          const past = newLocal(V128), q = running.get(`${key} /`); get(l); get(fixedOf(type, 2n * f.by)); sd(isF(type) ? 240 : 206); tee(l); get(fixedOf(type, n)); sd(isF(type) ? 76 : 219); set(past);
          get(l); get(past); get(fixedOf(type, n)); sd(AND); sd(isF(type) ? 241 : 209); set(l); if (q) { get(q.l); get(past); if (isF(type)) { get(fixedOf(F64, 1n)); sd(AND); sd(240); } else sd(209); set(q.l); }
        });
        return of === '%' ? left : along2(f, `${key} /`, () => pair(type, (k) => { inRound(f, k); op(0x42, ...sleb64(n), 0x80); }), () => {});
      };
      // ---- places ----
      // Those that move alike in one list share an address: `low` bytes before where the first of them is, never after it. So the rest of the way is a fixed number of bytes.
      const unit = (p) => (p.as === 'list' ? arrStride(p.rec.type) : 1), groups = new Map(), moves = new Map(), ids = new Map();
      const along = (p) => { if (!ids.has(p.rec)) ids.set(p.rec, ids.size); return `${ids.get(p.rec)}:${p.form.by}:${named(p.form)}`; }, spots = [...order.map((i) => steps[i].place).filter(Boolean).map((p) => [p, p.form.plus]), ...lists.map(({ place: p }) => [p, p.form.plus]), ...rows.flatMap(({ place: p, cols }) => cols.map((c) => [p, c.at]))];
      for (const [p, plus] of spots) { const k = along(p), u = unit(p), step = Number(p.form.by) * u; if (!groups.has(k)) groups.set(k, { p, u, step, low: 0, at: newLocal(I32) }); const g = groups.get(k); g.low = Math.min(g.low, Number(plus) * u, Number(plus) * u + step); }
      for (const g of groups.values()) {
        const { p, u, low } = g, hd = nest.arrays.get(p.rec); g.base = !low && !p.form.terms.size ? hd.data : once(I32, () => { get(hd.data); if (p.form.terms.size) { terms(p.form); op(0xa7); if (u !== 1) op(0x41, ...sleb(u), 0x6c); op(0x6a); } if (low) op(0x41, ...sleb(low), 0x6a); });
        if (g.step && !moves.has(g.step)) moves.set(g.step, newLocal(I32));
      }
      const place = (p, k = 0, plus = p.form.plus) => { const g = groups.get(along(p)); return { g, off: uleb(Number(plus) * g.u + k * g.step - g.low), at: () => get(g.at) }; };
      const read = (p) => {      // one place for each of the two rounds
        const [a, b] = [place(p), place(p, 1)], S = a.g.step, al = p.as === 'list' ? 3 : 0;
        if (p.t === 'b') { a.at(); op(0x31, 0, ...a.off); sd(18); b.at(); op(0x31, 0, ...b.off); sd(30, 1); sd(193); return; }
        if (p.as === 'f32') { if (S === 4) { a.at(); sd(93, 0, ...a.off); } else { b.at(); a.at(); sd(92, 0, ...a.off); sd(86, 0, ...b.off, 1); } sd(95); return; }
        if (p.as === 'i32') { a.at(); if (S === 4) sd(5, 0, ...a.off); else { op(0x34, 0, ...a.off); sd(18); b.at(); op(0x34, 0, ...b.off); sd(30, 1); } return; }
        if (S === 8) { a.at(); sd(0, al, ...a.off); } else if (!S) { a.at(); sd(10, al, ...a.off); } else { b.at(); a.at(); sd(93, al, ...a.off); sd(87, al, ...b.off, 1); }
      };
      // ---- what the start works out ----
      const uses = new Map(), ends = new Set([...lists.map((x) => x.v), ...rows.flatMap((r) => r.cols.map((c) => c.v)), ...cells.values(), ...(first === null ? [] : [first]), ...must]), held = new Map(), asks = new Set(bad);
      for (const i of order) for (const j of [steps[i].a, steps[i].b, steps[i].c]) if (j !== undefined) uses.set(j, (uses.get(j) || 0) + 1);
      const push = (i) => { if (steady(i)) get(stays(i)); else if (held.has(i)) get(held.get(i)); else calc(i); };
      const COMPARE = { '==': [214, 71], '!=': [215, 72], '<': [216, 73], '>': [217, 74], '<=': [218, 75], '>=': [219, 76] }, SUM = { '+': [206, 240], '-': [209, 241], '*': [213, 242], '/': [0, 243] };
      const calc = (i) => {
        const x = steps[i], { a, b, c } = x, two = () => { push(a); push(b); };
        if (COMPARE[x.op]) { two(); sd(COMPARE[x.op][x.of === 'f' ? 1 : 0]); return; } if (SUM[x.op]) { two(); sd(SUM[x.op][x.t === 'f' ? 1 : 0]); return; }
        switch (x.op) {
          case 'count': value(x.form); sd(18); if (x.form.by) { get(constant(`by ${x.form.by}`, () => { op(0x42, 0); sd(18); op(0x42, ...sleb64(x.form.by)); sd(30, 1); })); sd(206); } return;
          case 'read': read(x.place); return;
          case 'float': {      // (no whole number here is beyond 2^53)
            const y = steps[a]; if (y.op === 'count') { get(counted(y.form)); return; } if (y.op === 'wrap') { get(wrapped(y, F64)); return; }
            push(a); toFloats(x.near, (type, v) => get(fixedOf(type, v))); return;
          }
          case 'neg': push(a); sd(237); return;
          case 'not': push(a); sd(NOT); return;
          case 'and': two(); sd(AND); return;
          case 'or': two(); sd(OR); return;
          case 'pick': push(b); push(c); push(a); sd(SELECT); return;
          case 'sqrt': push(a); sd(239); return;
          case 'abs': push(a); sd(236); return;
          case 'min': case 'max': two(); sd((x.op === 'min' ? 244 : 245) + (x.once ? 2 : 0)); return;
          case 'mask': push(a); get(fixedOf(I64, x.plus)); sd(AND); return;
          case 'shift': push(a); op(0x41, ...sleb(Number(x.plus))); sd(205); return;
          case 'wrap': get(wrapped(x, I64)); return;
          case 'odd': push(a); get(one()); sd(AND); get(one()); sd(214); return;
          case 'flip': push(a); push(b); if (x.plus) { get(one()); sd(206); } get(constant('two', () => ints(2))); sd(AND); op(0x41, ...sleb(62)); sd(203); sd(XOR); return;
        }
        throw new Error(`internal: ${x.op}`);
      };
      // ---- rows: columns of two rounds become pieces of rows ----
      const stores = [], tests = { f32: [], f64: [] }, NAN32 = 0x7fc00000;
      const put = (p, plus, size, l, k, lane) => stores.push(() => { const { off, at } = place(p, k, plus); at(); get(l); if (size === 16) sd(11, 0, ...off); else sd(size === 8 ? 91 : 90, 0, ...off, lane); });
      const row = ({ place: p, cols }) => {
        const by = Number(p.form.by), runs = []; for (const c of cols) { const r = runs[runs.length - 1]; if (r && r[0].wide === c.wide && c.at === r[r.length - 1].at + BigInt(c.wide)) r.push(c); else runs.push([c]); }
        // a column in the first two of four places of 4 bytes: one for each round
        const half = ({ as: how, v: i }) => (how === 'i32' ? (steady(i) ? constant(`i32 ${i}`, ((l) => () => { get(l); get(l); lanes(0, 2, 0, 2); })(stays(i))) : into(() => { push(i); push(i); lanes(0, 2, 0, 2); }))
          : steady(i) ? constant(`f32 ${i}`, ((l) => () => { const x = newLocal(V128); get(l); sd(94); set(x); get(x); op(0x41, ...sleb(NAN32)); sd(17); get(x); get(x); sd(65); sd(SELECT); })(stays(i))) : into(() => { push(i); sd(94); }));
        const full = ({ v: i }) => (steady(i) ? constant(`f64 ${i}`, ((l) => () => { get(l); op(0x42, ...sleb64(0x7ff8000000000000n)); sd(18); get(l); get(l); sd(71); sd(SELECT); })(stays(i))) : held.get(i));
        const both = (a, b, all, make) => (all ? constant(`${a} ${b} ${make}`, () => { get(a); get(b); make(); }) : into(() => { get(a); get(b); make(); }));
        const LOW = () => lanes(0, 4, 1, 5), ONE = () => lanes(0, 1, 4, 5), TWO = () => lanes(2, 3, 6, 7);
        for (const run of runs) for (let at = 0; at < run.length;) {
          const wide = run[at].wide, l = run.slice(at, at + 16 / wide), n = l.length, plus = l[0].at, same = l.map((c) => steady(c.v)), all = same.every(Boolean); at += n;
          if (wide === 8) {
            const x = l.map(full); l.forEach((c, i) => { if (!same[i]) tests.f64.push(x[i]); });
            if (n === 1) { if (by === 8) put(p, plus, 16, x[0], 0); else for (const k of [0, 1]) put(p, plus, 8, x[0], k, k); } else { put(p, plus, 16, both(x[0], x[1], all, ONE), 0); put(p, plus, 16, both(x[0], x[1], all, TWO), 1); } continue;
          }
          const x = l.map(half), check = (...ls) => { if (all) return; if (l.every((c) => c.as === 'f32')) tests.f32.push(...ls); else l.forEach((c, i) => { if (c.as === 'f32' && !same[i]) tests.f32.push(x[i]); }); };
          if (n === 1) { check(x[0]); if (by === 4) put(p, plus, 8, x[0], 0, 0); else for (const k of [0, 1]) put(p, plus, 4, x[0], k, k); continue; }
          const y = both(x[0], x[1], same[0] && same[1], LOW); if (n < 4) { check(y, ...x.slice(2)); if (n === 2 && by === 8) put(p, plus, 16, y, 0); else for (const k of [0, 1]) { put(p, plus, 8, y, k, k); if (n === 3) put(p, plus + 8n, 4, x[2], k, k); } continue; }
          const z = both(x[2], x[3], same[2] && same[3], LOW), r = [both(y, z, all, ONE), both(y, z, all, TWO)]; check(...r); r.forEach((l, k) => put(p, plus, 16, l, k));
        }
      };

      // ---- the rounds ----
      block([], out); const leave = () => op(0x0d, ...uleb(depthTo(out)));
      get(v); get(lim); op(0x53); leave();
      get(h); get(v); op(0x7d, 0x42, 2, 0x53, 0x04, EMPTY); labels.push(null); get(h); set(lim); op(0x0c, ...uleb(depthTo(out))); end();
      get(v); set(from);
      const was = code; code = []; op(0x03, EMPTY); labels.push(null);
      get(v); op(0x42, 2, 0x7c); set(last);
      for (const [step, l] of moves) { get(v); op(0xa7); if (step !== 1) op(0x41, ...sleb(step), 0x6c); set(l); }
      for (const g of groups.values()) { get(g.base); if (g.step) { get(moves.get(g.step)); op(0x6a); } set(g.at); }
      for (const i of order) if (!steady(i) && !asks.has(i) && (uses.get(i) > 1 || ends.has(i))) held.set(i, into(() => calc(i)));
      rows.forEach(row);
      const sum = (l, add) => { if (l.length === 1) { get(l[0]); return; } const half = l.length >> 1; sum(l.slice(0, half), add); sum(l.slice(half), add); sd(add); };
      const fine = [...must.map((i) => () => push(i)), ...bad.map((i) => () => { push(steps[i].a); sd(236); get(constant('far', () => floats(V.SINES.FAR))); sd(73); }), ...[['f32', 228, 65], ['f64', 240, 71]].filter(([k]) => tests[k].length).map(([k, add, eq]) => () => { const x = newLocal(V128); sum(tests[k], add); tee(x); get(x); sd(eq); })];
      if (fine.length) {
        fine.forEach((f, i) => { f(); if (i) sd(AND); }); sd(100); op(0x41, ...sleb(0xffff), 0x47, 0x04, EMPTY); labels.push(null);
        get(v); get(from); op(0x7d); get(skip); op(0x55, 0x04, EMPTY); labels.push(null); op(0x42, 0); set(skip); end();      // (it went well for longer than the last wait)
        get(last); get(skip); op(0x7c); set(lim); get(skip); op(0x42, ...sleb64(2 ** 20), 0x53, 0x04, EMPTY); labels.push(null); get(skip); op(0x42, 1, 0x86, 0x42, 2, 0x7c); set(skip); end();
        op(0x0c, ...uleb(depthTo(out))); end();
      }
      for (const { place: p, v: i } of lists) {
        const a = place(p), b = place(p, 1); if (p.t === 'b') { for (const [k, x] of [a, b].entries()) { x.at(); push(i); sd(29, k); op(0xa7, 0x41, 1, 0x71, 0x3a, 0, ...x.off); } continue; }
        if (a.g.step === 8) { a.at(); push(i); sd(11, 3, ...a.off); } else for (const [k, x] of [a, b].entries()) { x.at(); push(i); sd(91, 3, ...x.off, k); }
      }
      stores.forEach((f) => f());
      if (rest.length) {
        const some = first === null ? null : newLocal(I32); if (some !== null) { push(first); sd(196); tee(some); op(0x04, EMPTY); labels.push(null); }
        for (const k of [0, 1]) {
          if (some !== null) { get(some); op(0x41, 1 + k, 0x71, 0x04, EMPTY); labels.push(null); }
          if (k) { get(last); op(0x42, 1, 0x7d); set(v); }
          for (const [rec, i] of cells) { push(i); const t = steps[i].t; sd(t === 'f' ? 33 : 29, k); if (t === 'b') op(0xa7, 0x41, 1, 0x71); set(recSlot(rec).locals[0]); }
          block([], 'cont'); loopCtx.push([jsDepth, memDepth, keep]); for (const x of [...again, ...rest]) stmt(x); loopCtx.pop(); end();
          if (some !== null) end();
        }
        if (some !== null) end();
      }
      get(last); set(v); for (const { l, step } of running.values()) step(l); if (budget) { get(budget.B); op(0x41, 1, 0x6b); set(budget.B); }
      get(h); get(v); op(0x7d, 0x42, 2, 0x59); if (budget && outer) { get(budget.B); op(0x41, 0, 0x4e, 0x71); } op(0x0d, 0); end();
      const made = code; code = was; for (const f of setup) f(); for (const x of made) code.push(x);
      backEdge(outer); end();
    }
    // Loops that add to a whole row again and again (see rows.js): four rounds of the one that adds to the same row, and two rows if there's a
    // loop over those. `many`: how many places a row has, or 0 if it can't be done like this. `at`: how far the inner of the two loops is.
    function rowsStart(ctx, rows) {
      const { loops: [, inner], row, apart, clear } = rows, n = newLocal(I64), x = newLocal(I64), no = {}; ctx.rows = rows; ctx.many = newLocal(I32);
      if (inner) { ctx.at = newLocal(I64); as(inner.iter.lo, I64); set(ctx.at); }
      op(0x41, 0); set(ctx.many); as(row.iter.hi, I64); as(row.iter.lo, I64); op(0x7d); set(n);
      block([], no); const out = () => op(0x0d, ...uleb(depthTo(no)));
      get(n); op(0x42, ...sleb64(V.ROWS_LEAST), 0x7d, 0x42, ...sleb64(2 ** 28), 0x5a); out(); if (clear !== null) { get(clear); op(0x45); out(); }
      for (const { by, times } of apart) {         // the rows don't meet
        if (by.e) as(by.e, I64); else op(0x42, 1); set(x); op(0x42, 0); get(x); op(0x7d); get(x); get(x); op(0x42, 0, 0x53, 0x1b, 0x42, ...sleb64(Math.abs(by.k)), 0x7e); get(n); op(0x42, ...sleb64(times), 0x7e, 0x53); out();
      }
      get(n); op(0xa7); set(ctx.many); end();
    }
    function rowsAhead(ctx, outer) {
      const { v, h, many, rows: { loops, adds } } = ctx, skip = {}, again = {}, by = loops[1] && adds ? 2 : 4; if (!ctx.rower) ctx.rower = rower(ctx, by);
      block([], skip); get(many); op(0x45, 0x0d, 0); op(0x03, EMPTY); labels.push(again);
      get(h); get(v); op(0x7d, 0x42, by, 0x53, 0x0d, 1); ctx.rower();
      if (budget) { get(budget.B); get(ctx.done); op(0x6b); tee(budget.B); if (outer) op(0x41, 0, 0x48, 0x0d, ...uleb(depthTo(budget.out))); else op(0x1a); }
      op(0x0c, 0); end(); end();
    }
    // The function that does it, which V8 optimizes apart from the rest: so many rounds of the outer loop, or as much of them as is good for one call.
    function rower(ctx, by) {
      const { v, h, many, at } = ctx, { loops, lets, row, own, hangs } = ctx.rows, [outer, inner] = loops, done = ctx.done = newLocal(I32), first = Array.from({ length: by }, (_, i) => i);
      env.rows = (env.rows || 0) + 1; return aside(done, () => {
        // Each of the rounds has variables of its own. (a: the round of the outer loop, b: of the one inside it)
        const kept = new Map(own.map((r) => [r, new Map()])), round = (e, a, b) => { const x = hangs(e); return `${x.has(outer.rec) ? a : ''}.${inner && x.has(inner.rec) ? b : ''}`; }, key = (r, a, b) => round({ kind: 'Ident', rec: r }, a, b);
        const being = (a, b, f) => {
          const was = own.map((r) => slot.get(r)); for (const r of own) { const x = kept.get(r).get(key(r, a, b)); if (x) slot.set(r, x); else slot.delete(r); }
          try { return f(); } finally { own.forEach((r, i) => { if (slot.has(r)) kept.get(r).set(key(r, a, b), slot.get(r)); if (was[i] === undefined) slot.delete(r); else slot.set(r, was[i]); }); }
        };
        const start = (loop, from, k, a, b) => being(a, b, () => { get(from); if (k) op(0x42, k, 0x7c); set(recSlot(loop.rec).locals[0]); });
        const make = (ls, as_, bs) => { for (const l of ls) { const made = new Set(); for (const a of as_) for (const b of bs) { const k = key(l.rec, a, b); if (!made.has(k)) { made.add(k); being(a, b, () => stmt(l)); } } } };
        const exit = {}, steps = () => { get(done); get(many); op(0x6a); set(done); }, enough = () => { get(done); op(0x41, ...sleb(V.ROWS_ROUNDS), 0x4e); };
        op(0x41, 0); set(done); block([], exit);
        if (!inner) {
          op(0x03, EMPTY); labels.push(null); for (const a of first) start(outer, v, a, a, 0); make(lets[0], first, [0]); along(ctx, first, [0], being, round); steps();
          get(v); op(0x42, by, 0x7c); set(v); enough(); op(0x0d, 1); get(h); get(v); op(0x7d, 0x42, by, 0x59, 0x0d, 0); end();
        } else {
          const to = newLocal(I64); as(inner.iter.hi, I64); set(to); for (const a of first) start(outer, v, a, a, 0); make(lets[0], first, [0]);
          for (const n of [by === 2 ? 4 : 2, 1]) {
            const bs = Array.from({ length: n }, (_, i) => i); op(0x02, EMPTY); labels.push(null); op(0x03, EMPTY); labels.push(null);
            get(to); get(at); op(0x7d, 0x42, n, 0x53, 0x0d, 1); for (const b of bs) start(inner, at, b, 0, b); make(lets[1], first, bs); along(ctx, first, bs, being, round); steps();
            get(at); op(0x42, n, 0x7c); set(at); enough(); op(0x0d, ...uleb(depthTo(exit)), 0x0c, 0); end(); end();
          }
          get(v); op(0x42, by, 0x7c); set(v); as(inner.iter.lo, I64); set(at);
        }
        end();
      });
    }
    // Along the row, two places at a time: each is read once, gets what all the rounds add to it, one after the other, and is written once.
    function along({ many, rows: { loops, row, terms, adds, pairs } }, as_, bs, being, round) {
      const sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm), jb = newLocal(I32), end_ = newLocal(I32), first = [], fixed = new Map();
      const lines = adds ? as_ : loops[1] ? bs : [0], turns = adds ? bs : as_, at = (l, k) => (adds ? [l, k] : [k, l]);
      const once = (name, type, make) => { if (!fixed.has(name)) { const l = newLocal(type), was = code; fixed.set(name, l); code = []; make(); set(l); first.push(...code); code = was; } return fixed.get(name); };
      const address = (p, a, b) => {
        get(once(`[${pairs.places.indexOf(p)}@${round(p.node.idx, a, b)}`, I32, () => being(a, b, () => { get(nest.arrays.get(p.rec).data); as(row.iter.lo, I64); for (const t of p.terms) { expr(t.e); op(t.minus ? 0x7d : 0x7c); } op(0xa7, 0x41, 3, 0x74, 0x6a); })));
        get(jb); op(0x6a);
      };
      const rounds = (two) => {
        const type = two ? V128 : F64, vars = new Map(), at1 = new Map(), was = code, body = code = []; let count = null;
        const math = (o) => (two ? sd({ '+': 240, '-': 241, '*': 242, '/': 243 }[o]) : op({ '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3 }[o])), load = () => { if (two) sd(0, 3, 0); else op(0x2b, 3, 0); };
        const value = (e, a, b) => {
          e = V.bare(e); if (pairs.still(e)) {
            if (!two && e.kind === 'Num') { as(e, F64); return; }
            const n = `${pairs.key(e)}${tyOf(e).k === 'int' ? 'i' : ''}@${round(e, a, b)}`, one = once(n, F64, () => being(a, b, () => as(e, F64))); get(two ? once(n + ' twice', V128, () => { get(one); sd(20); }) : one); return;
          }
          switch (e.kind) {
            case 'Ident':
              if (e.rec !== row.rec) { get(vars.get(e.rec).get(round(e, a, b))); return; }
              if (count === null) { count = newLocal(type); as(row.iter.lo, I64); get(jb); op(0x41, 3, 0x76, 0xad, 0x7c, 0xb9); if (two) { sd(20); sd(12, ...f64(0), ...f64(1)); sd(240); } set(count); }
              get(count); return;
            case 'Unary': value(e.e, a, b); if (two) sd(237); else op(0x9a); return;
            case 'Call': value(e.args[0], a, b); if (e.callee.name === 'float') return; if (two) sd(e.callee.name === 'sqrt' ? 239 : 236); else op(MATH1[e.callee.name]); return;
            case 'Index': { const p = pairs.place(e), n = `${pairs.places.indexOf(p)}@${round(e.idx, a, b)}`; if (!at1.has(n)) { const l = newLocal(type); address(p, a, b); load(); set(l); at1.set(n, l); } get(at1.get(n)); return; }
          }
          value(e.l, a, b); value(e.r, a, b); math(e.op);
        };
        for (const [i, n] of pairs.body.entries()) {
          if (n.index) continue;
          if (n.let) {
            const mine = new Map(); vars.set(n.let, mine);
            for (const a of as_) for (const b of bs) { const k = round({ kind: 'Ident', rec: n.let }, a, b); if (mine.has(k)) continue; const l = newLocal(type); value(n.value, a, b); set(l); mine.set(k, l); }
            continue;
          }
          const sums = lines.map((l) => { const x = newLocal(type); address(n.place, ...at(l, turns[0])); load(); set(x); return x; });
          for (const k of turns) for (const { e, minus } of terms[i]) lines.forEach((l, i) => { get(sums[i]); value(e, ...at(l, k)); math(minus ? '-' : '+'); set(sums[i]); });
          lines.forEach((l, i) => { address(n.place, ...at(l, turns[0])); get(sums[i]); if (two) sd(11, 3, 0); else op(0x39, 3, 0); });
        }
        get(jb); op(0x41, two ? 16 : 8, 0x6a); set(jb); code = was; return body;
      };
      const was = code; code = first; for (const n of pairs.body) if (n.still) { const made = new Set(); for (const a of as_) for (const b of bs) { const k = round({ kind: 'Ident', rec: n.index.rec }, a, b); if (!made.has(k)) { made.add(k); being(a, b, () => stmt(n.index)); } } } code = was;
      const single = rounds(false), pair = rounds(true); for (const x of first) code.push(x);
      op(0x41, 0); set(jb); get(many); op(0x41, 3, 0x74); set(end_); get(many); op(0x41, 1, 0x71, 0x04, EMPTY); labels.push(null); for (const x of single) code.push(x); end();
      op(0x03, EMPTY); labels.push(null); for (const x of pair) code.push(x); get(jb); get(end_); op(0x49, 0x0d, 0); end();
    }
    // Code in a function of its own. It takes the locals it uses that are there already, and hands back those it changes, and `S`. Returns what calls it.
    function aside(S, write) {
      const out = { fn: f, index: env.outlinedBase + env.outlined.length, S, before: nlocal }, saved = { code, labels, fails, budget, outl }; env.outlined.push(out); mine.push(out);
      code = []; labels = []; fails = []; budget = null; outl = { S };
      try { write(); handOver(out, () => true); } finally { ({ code, labels, fails, budget, outl } = saved); }
      return () => callOut(out);
    }
    // Calls code that's in a function of its own: hands over what it uses, and takes back what it changed. Large results come over the stack (see `sent`).
    const callOut = (out) => { out.takes.forEach(get1); op(callTo(out.index)); [...out.state, out.S].map((l, i) => [l, out.wide[i]]).reverse().forEach(([l, wide]) => { if (wide) op(0xa7); put1(l); }); };
    function handOver(out, keeps) {
      const used = new Set(), changed = new Set(), up = (x, y) => x - y, { S, before } = out;
      for (const x of code) if (x.o) { used.add(x.i); if (x.o !== 0x20) changed.add(x.i); }
      out.state = [...changed].filter((i) => i < before && i !== S && keeps(i)).sort(up);
      out.takes = [...used].filter((i) => i < before && i !== S).sort(up);
      out.own = [...used].filter((i) => i >= before || i === S).sort(up);
      const back = [...out.state.map(kept), I32], wide = sent(back).map((t, i) => t !== back[i]); out.wide = wide; [...out.state, S].forEach((l, i) => { get1(l); if (wide[i]) op(0xad); });
      if (out.takes.length > MAX_SHARED_LOCALS) throw new TooManyLocals();
      out.code = code;
    }
    // Eight rounds of the loop at once, two to a vector (see lanes.js and wideLoop in llvm.js, which this
    // mirrors). Falls through to the ordinary round when there are too few rounds left, when the lanes
    // stop at such different times that it isn't worth it, or when an int leaves the exact range.
    function wideRounds(s, ctx, outer, again) {
      const W = LANES, H = W / 2, hs = Array.from({ length: H }, (_, i) => i), { plan, slots, home, fixed, pool, bad, last } = ctx.wide;
      const sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm);
      const AND = 78, ANDNOT = 79, OR = 80, NOT = 77, SELECT = 82, ANY = 83;
      const tmp = () => (pool.length ? pool.pop() : newLocal(V128)), tmps = () => hs.map(tmp), free = (ls) => { if (ls) pool.push(...ls); };
      // what is the same in every lane and every round is put in a vector once, before the lanes start
      const reads = new Set(), writes = new Set(), read = (l) => { reads.add(l); get(l); };
      const steady = (key, make) => { if (!fixed.has(key)) fixed.set(key, { l: newLocal(V128), make }); read(fixed.get(key).l); };
      const num = (v, t) => steady(t + ':' + v, () => twice(t, v)), floats = (near) => toFloats(near, (t, v) => num(v, t));
      const typeOfRec = (r) => T.tys(r.type)[0], recKeys = ctx.wide.keys = ctx.wide.keys || new Map(), idOf = (r) => { if (!recKeys.has(r)) recKeys.set(r, recKeys.size); return recKeys.get(r); };
      const slotOf = (rec, id) => { if (!slots.has(rec)) { slots.set(rec, { l: hs.map(() => newLocal(V128)), t: typeOfRec(rec) }); home.set(rec, id); } return slots.get(rec); };
      const only = (b) => (b.kind === 'If' ? b : b.stmts[0].expr);
      let checks = false, uneven = false, ids = 0;
      const even = new Map(), lets = new Map(), around = [];      // counters that are the same in every lane; what variables start as; the blocks being written, from the outside in
      const kind = (e) => T.tys(tyOf(e))[0];
      function vD(e, h, m) {          // as a float
        if (kind(e) === F64) { ve(e, h, m); return; }
        if (e.kind === 'Num') { num(Number(e.value), F64); return; }
        if (e.kind === 'Ident' && even.has(e.rec)) { get(even.get(e.rec)); sd(18); floats(nearly(e)); return; }
        if (e.kind === 'Ident' && e.rec === s.rec) { get(ctx.v); op(0xb9); sd(20); sd(12, ...f64(2 * h), ...f64(2 * h + 1)); sd(240); return; }     // exact: no int here is beyond 2^53
        if (e.kind === 'Ident' && !slots.has(e.rec)) { steady('f' + (e.rec ? idOf(e.rec) : e.name), () => { as(e, F64); sd(20); }); return; }
        ve(e, h, m); floats(nearly(e));
      }
      const checked = (r, m) => { get(r); sd(192); num(SAFE, I64); sd(217); if (m) { get(m); sd(AND); } get(bad); sd(OR); set(bad); checks = true; };
      function vInt(o, left, right, m) {
        const a = tmp(), b = tmp(), r = tmp(); left(); set(a); right(); set(b);
        if (o === '*') { get(a); sd(192); num(2 ** 31, I64); sd(217); get(b); sd(192); num(2 ** 31, I64); sd(217); sd(OR); if (m) { get(m); sd(AND); } get(bad); sd(OR); set(bad); }
        get(a); get(b); sd({ '+': 206, '-': 209, '*': 213 }[o]); set(r); checked(r, m); get(r); pool.push(a, b, r);
      }
      function ve(e, h, m) {           // push half h of the value; m: the mask it matters under (null: every lane)
        switch (e.kind) {
          case 'Num': num(Number(e.value), kind(e)); return;
          case 'Bool': steady('b:' + !!e.value, () => { op(0x42, ...sleb64(e.value ? -1 : 0)); sd(18); }); return;
          case 'Ident': {
            const sl = slots.get(e.rec); if (sl) { read(sl.l[h]); return; }
            if (even.has(e.rec)) { get(even.get(e.rec)); sd(18); return; }
            const t = kind(e); steady('v' + (e.rec ? idOf(e.rec) : e.name), () => { if (t === I32) op(0x42, 0); expr(e); if (t === I32) { op(0xad, 0x7d); sd(18); } else sd(t === F64 ? 20 : 18); }); return;
          }
          case 'Unary': if (e.op === '-' && e.e.kind === 'Num') { num(-Number(e.e.value), kind(e)); return; } ve(e.e, h, m); sd(e.op === '!' ? NOT : 237); return;
          case 'Call': vD(e.args[0], h, m); if (e.callee.name !== 'float') sd(e.callee.name === 'sqrt' ? 239 : 236); return;
          case 'If': { const f = kind(e) === F64, v = f ? vD : ve; v(only(e.then), h, m); v(only(e.else), h, m); ve(e.cond, h, m); sd(SELECT); return; }
        }
        const o = e.op; if (o === '&&' || o === '||') { ve(e.l, h, m); ve(e.r, h, m); sd(o === '&&' ? AND : OR); return; }
        const isF = kind(e.l) === F64 || kind(e.r) === F64, cmp = { '==': [214, 71], '!=': [215, 72], '<': [216, 73], '>': [217, 74], '<=': [218, 75], '>=': [219, 76] }[o];
        if (cmp || isF) { const v = isF ? vD : ve; v(e.l, h, m); v(e.r, h, m); sd(cmp ? cmp[isF ? 1 : 0] : { '+': 240, '-': 241, '*': 242, '/': 243 }[o]); return; }
        vInt(o, () => ve(e.l, h, m), () => ve(e.r, h, m), m);
      }
      // Lanes that don't take part keep their value, if it matters where they go on (see laneWants).
      const store = (rec, h, m) => {
        const l = slots.get(rec).l[h]; writes.add(l);
        if (m) for (let i = around.length - 1; i >= 0 && around[i].id !== home.get(rec); i--) if (around[i].wants.has(rec)) { get(l); get(m[h]); sd(SELECT); break; }
        set(l);
      };
      function vb(b, m, lp) {
        const id = ++ids, mine = []; around.push({ id, wants: plan.wants.get(b) });
        for (const n of b.stmts) {
          vs(n, m, lp, id);
          if (lp && V.laneBreaks(n)) { const m2 = tmps(); hs.forEach((h) => { get(m[h]); get(lp.brk[h]); sd(ANDNOT); set(m2[h]); }); mine.push(m2); m = m2; }
        }
        around.pop(); return [m, () => mine.forEach(free)];
      }
      const inner = (b, m, lp) => vb(b, m, lp)[1](), any = (m) => { hs.forEach((h, i) => { get(m[h]); if (i) sd(OR); }); sd(ANY); };
      function vs(n, m, lp, id) {
        switch (n.kind) {
          case 'Let': {
            lets.set(n.rec, n.value);
            if (plan.same(n.value) && !plan.sets(n.rec)) { if (!slots.has(n.rec)) { slots.set(n.rec, { l: Array(H).fill(newLocal(V128)), t: typeOfRec(n.rec) }); home.set(n.rec, id); } (typeOfRec(n.rec) === F64 ? vD : ve)(n.value, 0, null); store(n.rec, 0, null); return; }     // the same in every lane
            const sl = slotOf(n.rec, id); hs.forEach((h) => { (sl.t === F64 ? vD : ve)(n.value, h, m && m[h]); store(n.rec, h, m); }); return; }
          case 'Assign': {
            const rec = n.target.rec, sl = slots.get(rec);
            hs.forEach((h) => {
              const mh = m && m[h], old = () => get(sl.l[h]);
              if (lp && lp.free === n) { old(); if (m) get(mh); else num(-1, I64); sd(209); set(sl.l[h]); writes.add(sl.l[h]); return; }      // a mask is -1 in the lanes still going
              if (n.op === '=') (sl.t === F64 ? vD : ve)(n.value, h, mh);
              else if (sl.t === F64) { old(); vD(n.value, h, mh); sd({ '+': 240, '-': 241, '*': 242 }[n.op[0]]); }
              else vInt(n.op[0], old, () => ve(n.value, h, mh), mh);
              store(rec, h, m);
            }); return;
          }
          case 'Break': hs.forEach((h) => { get(lp.brk[h]); get(m[h]); sd(OR); set(lp.brk[h]); }); return;
          case 'ExprStmt': {
            const e = n.expr, c = tmps(), c2 = e.else && tmps();
            hs.forEach((h) => { ve(e.cond, h, m && m[h]); if (e.else) { tee(c[h]); sd(NOT); if (m) { get(m[h]); sd(AND); } set(c2[h]); if (m) { get(c[h]); get(m[h]); sd(AND); set(c[h]); } } else { if (m) { get(m[h]); sd(AND); } set(c[h]); } });
            inner(e.then, c, lp); if (e.else) { if (e.else.kind === 'If') vs({ kind: 'ExprStmt', expr: e.else }, c2, lp, id); else inner(e.else, c2, lp); }
            free(c); free(c2); return;
          }
          case 'While': case 'For': {
            const isFor = n.kind === 'For', leaves = V.laneBreaks(n.body.stmts), free1 = isFor ? null : V.laneFreeStep(n), k = isFor ? n.rec : free1 && free1.target.rec, out = {};
            const split = (c) => (c.kind === 'Bin' && c.op === '&&' ? [...split(c.l), ...split(c.r)] : [c]);
            // A limit that every lane comes to in the same round: one ordinary counter does for all of them.
            const limit = isFor ? plan.same(n.iter.lo) && plan.same(n.iter.hi) && n.iter.hi : free1 && home.get(k) === id && plan.same(lets.get(k)) && plan.sets(k) === 1 && split(n.cond).map((c) => (c.op === '<' && c.l.kind === 'Ident' && c.l.rec === k && plan.same(c.r) ? c.r : null)).find((e) => e);
            const tests = isFor ? [] : split(n.cond).filter((c) => !limit || c.r !== limit), masks = leaves || (isFor ? !limit : tests.length > 0);
            const act = masks && tmps(), brk = leaves && tmps(), on = act || m; let top, iv, count, last1;
            if (masks) { uneven = true; hs.forEach((h) => { if (m) get(m[h]); else steady('b:true', () => { op(0x42, ...sleb64(-1)); sd(18); }); set(act[h]); if (leaves) { get(act[h]); get(act[h]); sd(81); set(brk[h]); } }); }
            if (limit) {
              count = newLocal(I64); last1 = newLocal(I64);
              if (isFor) { ve(n.iter.lo, 0, null); even.set(k, count); } else get(slots.get(k).l[0]); sd(29, 0); set(count); ve(limit, 0, null); sd(29, 0); set(last1);
            } else if (isFor) { top = tmps(); const lo = tmps(); hs.forEach((h) => { ve(n.iter.lo, h, m && m[h]); set(lo[h]); ve(n.iter.hi, h, m && m[h]); set(top[h]); }); iv = slotOf(k, -1); hs.forEach((h) => { get(lo[h]); set(iv.l[h]); }); free(lo); }
            // The test comes at the end of a round (and once before the first): V8 moves what's the same in every round out
            // of a loop only if each round is sure to come to it.
            block([], out); const leave = () => op(0x0d, ...uleb(depthTo(out)));
            const test = () => {
              if (limit) { get(count); get(last1); op(0x59); leave(); }
              if (!masks) return;
              hs.forEach((h) => { if (isFor && !limit) { get(iv.l[h]); get(top[h]); sd(216); get(act[h]); sd(AND); set(act[h]); } tests.forEach((c) => { ve(c, h, act[h]); get(act[h]); sd(AND); set(act[h]); }); });
              any(act); op(0x45); leave();
            };
            const stop = () => { get(bad); sd(ANY); leave(); }, before1 = checks;      // a made-up number: stop, rather than loop on it
            if (m && !masks) { any(m); op(0x45); leave(); }
            test(); if (checks) stop(); checks = false;
            // A loop with others in it counts its own 64 rounds: with one count for all, its turn might never come.
            let tick = ctx.tick; if (masks) V.laneWalk(n.body, (x) => { if ((x.kind === 'While' || x.kind === 'For') && tick === ctx.tick) tick = newLocal(I32); }); if (tick !== ctx.tick) { op(0x41, 0); set(tick); }
            // A lane that never ends: whatever could end it is as it was 64 rounds ago. Then the ordinary loop does this group, and says so.
            const deciding = masks && !isFor ? V.stuckVars(n, T.decls) : null, was = deciding && deciding.map((r) => { const l = tmps(); hs.forEach((h) => { get(slots.get(r).l[h]); set(l[h]); }); return { r, l }; });
            // Lanes that may stop at different times: every 64 rounds, count how many are busy. The count sits in a
            // loop around the hot one, because V8 makes much worse code for a loop that has it inside.
            if (masks) { op(0x03, EMPTY); labels.push(null); } op(0x03, EMPTY); labels.push(null); const r0 = [...reads], w0 = [...writes]; reads.clear(); writes.clear();
            const [e2, done] = vb(n.body, on, { brk, free: free1 });
            if (isFor && !limit) hs.forEach((h) => { get(iv.l[h]); get(act[h]); sd(209); set(iv.l[h]); });
            if (limit) { get(count); op(0x42, 1, 0x7c); set(count); }
            if (e2 !== on) hs.forEach((h) => { get(e2[h]); set(act[h]); }); done();
            const at = code.length; test(); if (checks) { const rest = code.splice(at); stop(); for (const x of rest) code.push(x); } checks = checks || before1;
            backEdge(false);
            if (masks) {
              get(tick); op(0x41, 1, 0x6a); tee(tick); op(0x41, ...sleb(63), 0x71, 0x0d, 0); end();
              hs.forEach((h, i) => { get(act[h]); sd(196); op(0x69); if (i) op(0x6a); });
              op(0x41, 4, 0x6b, 0x41, 6, 0x74); get(ctx.credit); op(0x6a); set(ctx.credit);
              if (deciding) {
                op(0x41, ...sleb(-(2 ** 30))); get(ctx.credit);
                hs.forEach((h, i) => { get(act[h]); for (const { r, l } of was) { get(slots.get(r).l[h]); get(l[h]); sd(214); sd(AND); get(slots.get(r).l[h]); set(l[h]); } if (i) sd(OR); });
                sd(ANY); op(0x1b); set(ctx.credit);
              }
              // V8 works out a value that never changes where it's used, even inside a loop. So these seem to change here
              // (the credit isn't negative if the loop goes on, so what's added is nothing).
              const pins = [...reads].filter((l) => !writes.has(l)); if (pins.length) { const z = tmp(); get(ctx.credit); op(0x41, 31, 0x75); sd(17); set(z); pins.forEach((l) => { get(l); get(z); sd(OR); set(l); }); pool.push(z); }
              get(ctx.credit); op(0x41, 0, 0x4e, 0x0d, 0);
              op(0x41, ...sleb(-(2 ** 30))); set(ctx.credit); end();
            } else { op(0x0c, 0); end(); }
            end();
            free(act); free(brk); free(top); if (was) was.forEach((x) => free(x.l)); r0.forEach((l) => reads.add(l)); w0.forEach((l) => writes.add(l)); return;
          }
        }
      }
      env.wide = (env.wide || 0) + 1;
      const skip = {}; block([], skip); const toSkip = () => op(0x0d, ...uleb(depthTo(skip)));
      get(ctx.v); get(ctx.lim); op(0x53); toSkip();
      get(ctx.v); op(0x42, ...sleb64(W), 0x7c); tee(last); get(ctx.h); op(0x55, 0x04, EMPTY); labels.push(null); get(ctx.h); set(ctx.lim); op(0x0c, ...uleb(depthTo(skip))); end();
      const saved = code; code = [];
      const pv = slotOf(s.rec, 0); hs.forEach((h) => { get(ctx.v); sd(18); sd(12, ...[2 * h, 2 * h + 1].flatMap((x) => [x, 0, 0, 0, 0, 0, 0, 0])); sd(206); set(pv.l[h]); });
      inner({ stmts: plan.start }, null, null);
      const wide = code; code = saved;
      for (const { l, make } of fixed.values()) { make(); set(l); }
      if (checks) { sd(12, ...Array(16).fill(0)); set(bad); }
      for (const x of wide) code.push(x);
      if (checks || uneven) {
        get(ctx.credit); op(0x41, 0, 0x48); if (checks) { get(bad); sd(ANY); op(0x72); }
        op(0x04, EMPTY); labels.push(null);
        op(0x41, ...sleb(64)); set(ctx.credit); get(last); get(ctx.skip); op(0x7c); set(ctx.lim);
        get(ctx.skip); op(0x42, ...sleb64(2 ** 20), 0x53, 0x04, EMPTY); labels.push(null); get(ctx.skip); op(0x42, 1, 0x86, 0x42, ...sleb64(W), 0x7c); set(ctx.skip); end();
        op(0x0c, ...uleb(depthTo(skip))); end();
        if (uneven) { op(0x41, ...sleb(2048)); get(ctx.credit); get(ctx.credit); op(0x41, ...sleb(2048), 0x4a, 0x1b); set(ctx.credit); }
      }
      if (plan.rest.length) for (let i = 0; i < W; i++) {      // the rest of each round, in order
        for (const rec of plan.used) { const sl = slots.get(rec); get(sl.l[i >> 1]); sd(sl.t === F64 ? 33 : 29, i & 1); if (sl.t === I32) op(0xa7, 0x41, 1, 0x71); set(recSlot(rec).locals[0]); }
        get(last); op(0x42, ...sleb64(W - i), 0x7d); set(ctx.v);
        block([], 'cont'); loopCtx.push([jsDepth, memDepth]); stmts({ stmts: plan.rest }); loopCtx.pop(); end();
      }
      get(last); set(ctx.v); backEdge(outer); op(0x0c, ...uleb(depthTo(again)));
      end();
    }
    // Every back-edge inside a chunked loop spends one round of the budget; a chunk ends at a back-edge of the
    // loop it's for (between rounds, so everything is in locals).
    function backEdge(outer) {
      if (!budget) return;
      get(budget.B); op(0x41, 1, 0x6b);
      if (!outer) { set(budget.B); return; }
      tee(budget.B); op(0x41, 0, 0x48, 0x0d, ...uleb(depthTo(budget.out)));
    }
    let budget = null, retLocals = null;   // budget.over: while on the inline rounds, the outlined copies of the loops around this place
    // A loop inside another gets an outlined copy too, or the first round of the outer one could take millions of
    // slow ones. Not when it's known to be short, nor in the copy with every check when there's another.
    const known = (e) => e.kind === 'Num' ? Number(e.value) : e.kind === 'Ident' && e.rec && e.rec.wasmConst ? Number(e.rec.wasmConst.value) : NaN;
    // It can be told to leave between any two rounds ('any'), or, if it holds no loop itself, only be asked before
    // it starts ('ahead'), so that its rounds stay as quick as they were.
    function mayBeLong(s) {
      if (s.edge || s.blocks || (nest && nest.second) || (s.kind === 'For' && s.iter.kind === 'Range' && known(s.iter.hi) - known(s.iter.lo) < 4096)) return null;
      let loops = 0, size = 0; V.laneWalk(s.body, (n) => { size++; if (n.kind === 'While' || n.kind === 'For') loops++; });
      if (loops) return 'any';
      return s.kind === 'For' || climb(s) ? 'ahead' : size > 60 ? 'any' : null;
    }
    // `while v < limit { ...; v += step }`, in any direction: what tells how many rounds there will be, if nothing else changes
    // them. It's only a guess, for choosing between two copies that do the same.
    function climb(s) {
      let c = s.cond; while (c.kind === 'Bin' && c.op === 'and') c = c.l;
      if (c.kind !== 'Bin' || !['<', '<=', '>', '>='].includes(c.op)) return null;
      const here = (e) => e.kind === 'Ident' && e.rec && !e.rec.wasmConst && T.tys(e.rec.type)[0] === I64 && slot.has(e.rec) && !!slot.get(e.rec).locals;
      const long = (e) => e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident' && !!e.args[0].rec && (T.isArr(e.args[0].rec.type) || isBytes(e.args[0].rec.type)) && slot.has(e.args[0].rec) && !!slot.get(e.args[0].rec).locals;
      const plain = (e) => tyOf(e).k === 'int' && (known(e) >= 0 || here(e) || long(e));
      if (!plain(c.l) || !plain(c.r)) return null;
      for (const n of s.body.stmts) {
        if (n.kind !== 'Assign' || !['+=', '-='].includes(n.op) || n.target.kind !== 'Ident' || !plain(n.value)) continue;
        const up = n.op === '+=', v = n.target.rec, left = c.l.rec === v && here(c.l), right = c.r.rec === v && here(c.r);
        if (left === right || (left ? c.op[0] === '<' : c.op[0] === '>') !== up) continue;
        return { from: up === left ? c.l : c.r, to: up === left ? c.r : c.l, step: n.value };
      }
      return null;
    }
    // A large loop is there only once, in a function of its own that's called from the first round on: next to one of its rounds, a call is nothing.
    const large = (s) => { let n = 0; V.laneWalk(s.body, () => { n++; }); return n >= LARGE; };
    function chunkedLoop(s, ctx, ahead) {
      const around = budget, B = around ? around.B : newLocal(I32), S = newLocal(I32), alone = large(s);
      if (!retLocals) retLocals = temps(T.tys(f.sig.ret));
      const jsAt = jsDepth, outerFails = fails.slice();
      // What survives a round: variables that exist before the loop, the loop's own counters and the
      // return value. Everything else is a temporary, written before it's read within a round, so the
      // outlined copy doesn't hand it back (returning it would keep it alive across the whole loop).
      const keep = new Set([...retLocals, ...Object.values(ctx).filter(x => typeof x === 'number')]);
      for (const { a, len, end, stop, alone } of growing.values()) for (const l of [a, len, end, stop, alone]) if (l !== null) keep.add(l);
      for (const v of slot.values()) { (v.locals || []).forEach(l => { keep.add(l); const w = views.get(l); if (w) { keep.add(w.data); keep.add(w.len); } }); if (v.flags !== undefined) keep.add(v.flags); if (v.ref) { keep.add(v.ref.arr); keep.add(v.ref.idx); } }
      const out = { fn: f, index: env.outlinedBase + env.outlined.length, B, S, jsAt, outerFails, before: nlocal, keep: around ? null : keep };
      env.outlined.push(out); mine.push(out);
      block([], 'chunk.done');
      // 1. inline, for the first INLINE_ROUNDS back-edges: most loops end here
      const more = {}, over = around && !alone ? around.over : [];
      if (!alone) {
        block([], more);
        if (!around) { op(0x41, ...sleb(INLINE_ROUNDS)); set(B); }
        if (ahead) {
          if (s.kind === 'While') { const { from, to, step } = climb(s); expr(to); expr(from); op(0x7d); expr(step); op(0x42, ...sleb64(INLINE_ROUNDS), 0x7e, 0x55); }   // 2^53 times 2^14 may wrap: no matter
          else if (ctx.v !== undefined) { if (s.left) as(s.left, I64); else get(ctx.h); get(ctx.v); op(0x7d, 0x42, ...sleb64(INLINE_ROUNDS * (ctx.every ? ctx.every.by : 1)), 0x55); }
          else { if (ctx.text !== undefined) get(ctx.letters); else { get(ctx.map !== undefined ? ctx.map : ctx.a); op(0x28, 2, ctx.map !== undefined ? 4 : 0); } op(0x41, ...sleb(INLINE_ROUNDS), 0x4b); }
          op(0x0d, ...uleb(depthTo(more)));
        }
        budget = { B, out: more, over: [...over, out] };
        try { loopPart(s, ctx, !ahead); } finally { budget = around; }
        op(0x0c, ...uleb(depthTo('chunk.done')));
        end();
      }
      // 2. still going: the outlined copy, a chunk per call
      outline(s, ctx, out, alone);
      op(0x03, EMPTY); labels.push(null);
      const back = newLocal(I32); get(B); set(back); op(0x41, ...sleb(alone ? LARGE_ROUNDS : CHUNK_ROUNDS)); set(B);
      callOut(out); get(back); set(B);
      if (over.length) { get(S); op(0x41, ST_YIELD, 0x46, 0x04, EMPTY); labels.push(null); over.forEach(warm); op(0x0c, 1); end(); }
      else { get(S); op(0x41, ST_YIELD, 0x46, 0x0d, 0); }
      get(S); op(0x45, 0x0d, ...uleb(depthTo('chunk.done')));
      get(S); op(0x41, ST_BAIL, 0x46, 0x0d, ...uleb(depthTo('bail')));
      if (f.wasmInfo.soft && !outerFails.length) { get(S); op(0x41, ST_SOFT, 0x46, 0x04, EMPTY); labels.push(null); failNow(); end(); }
      outerFails.forEach((fl, k) => { get(S); op(0x41, ...sleb(ST_FAIL + k), 0x46, 0x0d, ...uleb(depthTo(fl))); });
      // what's left is a return from inside the loop
      if (outl) { for (let i = outl.jsAt; i < jsAt; i++) call(IMP.tx_ok); op(0x41, ST_RET); set(outl.S); op(0x0c, ...uleb(depthTo(outl.exit))); }
      else { pushFrom(retLocals); atReturn(); for (let i = 0; i < jsAt; i++) call(IMP.tx_ok); inoutOut(); giveBack(); }
      end();
      end();
    }
    // A long inner loop is under way, and the loop around it goes on in its outlined copy after this. Get V8 to
    // optimize that copy meanwhile: it does so once a function has run enough code, and counts all of the copy's
    // when a call with no budget comes back at once. Done once per module.
    function warm(out) {
      const cold = FIXED_GLOBALS + env.scans++, n = newLocal(I32);
      gget(cold); op(0x04, EMPTY); labels.push(null); op(0x41, 0); gset(cold); code.push({ calls: out }); set(n);
      op(0x03, EMPTY); labels.push(null); code.push({ idle: out }); get(n); op(0x41, 1, 0x6b); tee(n); op(0x0d, 0); end(); end();
    }
    // Emit the loop again as a function of its own. It takes the locals it uses that exist before the loop, and hands back those it changes.
    // `first`: it's the only copy, so loops in it may move to one of their own in the middle of its first round.
    function outline(s, ctx, out, first) {
      const saved = { code, labels, fails, budget, outl };
      code = []; labels = [];
      const exit = {}, yieldL = {}, proxies = out.outerFails.map(() => ({})), { B, S, before, keep } = out;
      fails = proxies.slice();
      outl = { S, exit, jsAt: out.jsAt, ret: retLocals, first };
      budget = { B, out: yieldL, over: [] };
      try {
        block([], exit);
        get(B); op(0x45, 0x0d, 0);   // no budget: see warm
        for (let k = proxies.length - 1; k >= 0; k--) block([], proxies[k]);
        block([], 'bail'); block([], yieldL);
        loopPart(s, ctx, true);
        op(0x41, ST_DONE); set(S); op(0x0c, ...uleb(depthTo(exit)));
        end();   // yield
        op(0x41, ST_YIELD); set(S); op(0x0c, ...uleb(depthTo(exit)));
        end();   // bail
        op(0x41, ST_BAIL); set(S); op(0x0c, ...uleb(depthTo(exit)));
        for (let k = 0; k < proxies.length; k++) { end(); op(0x41, ...sleb(ST_FAIL + k)); set(S); op(0x0c, ...uleb(depthTo(exit))); }
        end();   // exit
        handOver(out, (i) => i !== B && (!keep || keep.has(i)));
      } finally { ({ code, labels, fails, budget, outl } = saved); }
    }
    const mine = [];
    // inout parameters go back to the caller as extra results, after the return value
    // The results are there: `return`, with those that go over the stack made wide (see `sent`). `arrived`: the other way round, after a call.
    const throughStack = (from, to, how) => { const k = from.findIndex((t, i) => t !== to[i]); if (k < 0) return; const ls = from.slice(k).map((t) => newLocal(t)); popTo(ls); ls.forEach((l, i) => { get(l); if (from[k + i] !== to[k + i]) op(how); }); };
    const giveBack = () => { const ts = sigOf(f).results; throughStack(ts, sent(ts), 0xad); op(0x0f); }, arrived = (g) => { const ts = sigOf(g).results; throughStack(sent(ts), ts, 0xa7); };
    const inoutOut = () => f.params.forEach(p => { if (p.inout) pushFrom(slot.get(p.rec).locals); });

    const rt = T.tys(f.sig.ret);
    block([], 'bail'); f.params.forEach((p) => slot.get(p.rec).locals.forEach(refill));
    if (bopts.ask) {      // can the copy that can't fail run?
      const lens = new Map(), test = tester((rec) => { if (!lens.has(rec)) { const l = newLocal(I64); get(slot.get(rec).locals[0]); op(0x28, 2, 0, 0xad); set(l); lens.set(rec, l); } return lens.get(rec); });
      test.places(bopts.ask.known); get(test.done()); op(0x04, EMPTY); labels.push(null); f.params.forEach((p) => pushFrom(slot.get(p.rec).locals.filter((l) => l !== GONE))); call(bopts.ask.index); op(0x0f); end();
    }
    atStart();
    if (rt.length) valueBlockBody(f.body, rt); else stmts(f.body);
    atReturn(); inoutOut(); giveBack();
    end(); call(IMP.bail); op(0x00);
    const ZERO = { [I32]: [0x41, 0], [I64]: [0x42, 0], [F64]: [0x44, ...f64(0)], [EXT]: [0xd0, EXT], [V128]: [0xfd, 12, ...Array(16).fill(0)] };
    const group = (ts) => { const gs = []; ts.forEach(t => { const g = gs[gs.length - 1]; if (g && g[1] === t) g[0]++; else gs.push([1, t]); }); return vec(gs.map(([c, t]) => [...uleb(c), t])); };
    const calling = (x) => (x.calls ? [0x41, ...sleb(Math.ceil(WARM_BYTES / x.calls.bytes.length))] : [...x.idle.takes.flatMap(i => ZERO[kept(i)]), callTo(x.idle.index), ...Array(x.idle.state.length + 1).fill(0x1a)]);
    for (const o of mine.slice().reverse()) {      // from the inside out: `warm` asks how long a copy is
      const at = new Map([...o.takes, ...o.own].map((i, k) => [i, k]));
      o.type = typeOf(o.takes.map(kept), sent([...o.state.map(kept), I32]));
      o.bytes = [...group(o.own.map(kept)), ...o.code.flatMap(x => typeof x === 'number' ? [x] : x.o ? [x.o, ...uleb(at.get(x.i))] : calling(x)), 0x0b];
    }
    return [...group(locals), ...code.flatMap(x => typeof x === 'number' ? [x] : calling(x)), 0x0b];
  }

  // The exported shim speaks JavaScript's language: ints arrive and leave as doubles.
  function shim(f, env) {
    const { index, sigOf, needs } = env;
    const s = sigOf(f, true), code = [], locals = [], goes = f.params.flatMap((p, i) => { const only = needs(f, i); return f.wasmTypes.tys(p.type).map((_, k) => !only || only[k]); });
    s.params.forEach((t, i) => { if (goes[i]) { code.push(0x20, ...uleb(i)); if (t === I64) code.push(0xb0); } });
    code.push(callTo(index.get(f)));
    if (f.wasmInfo.soft) code.push(0x23, G_FAIL, 0x04, EMPTY, callTo(IMP.fail), 0x0b);
    if (s.results.length === 1) { if (s.results[0] === I64) code.push(0xb9); }
    else if (s.results.length > 1) {
      const base = s.params.length, came = sent(s.results);
      s.results.forEach(t => locals.push(t));
      for (let i = s.results.length - 1; i >= 0; i--) { if (came[i] !== s.results[i]) code.push(0xa7); code.push(0x21, ...uleb(base + i)); }
      s.results.forEach((t, i) => { code.push(0x20, ...uleb(base + i)); if (t === I64) code.push(0xb9); });
    }
    return [...vec(locals.map(t => [1, t])), ...code, 0x0b];
  }

  // (address of a[i], address of a[j], p, how many rounds of blocks) -> the two addresses then: the function behind splitAhead.
  // At least SPLIT_LEAST places from i to j. When neither search would stop on its side it gives back what it got.
  // Made once for each kind of number and pair of comparisons.
  const SPLIT_ROUNDS = 256;
  function splitter(type, left, right, env, typeOf) {
    const key = type + left + right, made = env.splitters || (env.splitters = new Map()), had = made.get(key);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const c = [], locals = [], labels = [], op = (...b) => { for (const x of b) c.push(x); }, local = (t) => { locals.push(t); return 3 + locals.length; };
    const get = (...l) => l.forEach((x) => op(0x20, ...uleb(x))), set = (l) => op(0x21, ...uleb(l)), tee = (l) => op(0x22, ...uleb(l)), i32 = (n) => op(0x41, ...sleb(n)), i64 = (n) => op(0x42, ...sleb64(n)), sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm);
    const open = (kind, f) => { const l = {}; op(kind, EMPTY); labels.push(l); f(l); labels.pop(); op(0x0b); }, block = (f) => open(0x02, f), loop = (f) => open(0x03, f), iff = (f) => open(0x04, f);
    const to = (l) => op(0x0c, labels.length - 1 - labels.lastIndexOf(l)), toIf = (l) => op(0x0d, labels.length - 1 - labels.lastIndexOf(l));
    const I = 0, J = 1, p = 2, rounds = 3, i = local(I32), j = local(I32), l0 = local(I32), r0 = local(I32), m = local(I32), k = local(I32), u = local(I32), v = local(I32), e = local(I32), bl = local(I64), br = local(I64), h = local(I64), x = local(I64), P = local(V128), at = [0, 1, 2, 3].map(() => local(V128));
    const VC = type === F64 ? { '<': 73, '>': 74, '<=': 75, '>=': 76 } : { '<': 216, '>': 217, '<=': 218, '>=': 219 };
    const EVEN = [0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27];
    // one bit for each of 8 places that lets the search go on, from four vectors
    const eight = (vec, o) => { for (const a of [0, 2]) { vec(a); get(P); sd(VC[o]); vec(a + 1); get(P); sd(VC[o]); sd(13, ...EVEN); } sd(133); sd(132); op(0xad); };
    const load = (l) => (n) => { get(l); sd(0, 3, ...uleb(16 * n)); };
    const stops = (from, o, out) => {            // one bit for each of the 64 places at `from` that stops it
      i64(0); set(out); get(from); i32(448); op(0x6a); set(k);
      loop((l) => { get(out); i64(8); op(0x86); eight(load(k), o); op(0x84); set(out); get(k); i32(64); op(0x6b); tee(k); get(from); op(0x4f); toIf(l); });
      get(out); i64(-1); op(0x85); set(out);
    };
    const first = (b, base) => { get(base, b); op(0x7a, 0xa7); i32(3); op(0x74, 0x6a); };                        // where the first bit's place is (just past the 64 if there's none)
    const last = (b, base) => { get(base); i64(63); get(b); op(0x79, 0x7d); tee(h); op(0xa7); i32(3); op(0x74, 0x6a); };  // ... the last one's (just before them)
    const swap = () => {
      get(u); op(0x29, 3, 0); set(x); get(u, v); op(0x29, 3, 0, 0x37, 3, 0); get(v, x); op(0x37, 3, 0);
      get(bl, bl); i64(1); op(0x7d, 0x83); set(bl); get(br); i64(1); get(h); op(0x86, 0x85); set(br);
    };
    const size = () => { get(j, i); op(0x6b); i32(8); op(0x6a); };       // bytes that haven't been looked at
    const pick = (b, yes, no) => { yes(); no(); get(b); i64(0); op(0x52, 0x1b); };
    const ends = () => { pick(bl, () => first(bl, l0), () => get(i)); pick(br, () => last(br, r0), () => get(j)); };
    const leave = (b, l) => {                    // no more blocks for this side: fewer than 64 places are left, and the other side has run out too or there are none
      get(m); i32(512); op(0x48); get(b); op(0x50); get(m); op(0x45, 0x72, 0x71); toIf(l);
    };
    const some = () => { get(m); i32(512); get(m); i32(512); op(0x48, 0x1b); set(e); };       // e: what this side takes, at most 64 places
    const spare = () => { i64(64); get(e); i32(3); op(0x76, 0xad, 0x7d); };
    get(p); sd(type === F64 ? 20 : 18); set(P); get(I); set(i); get(J); set(j);
    get(J, I); op(0x6b); i32(504); op(0x4a); iff(() => block((small) => loop((big) => {
      // Blocks of 64 from both ends, or what's left of the middle for the side that has run out. (Those reads reach
      // back into places the other side has looked at already, and leave them out.)
      size(); tee(m); i32(512); op(0x4e); iff(() => { get(rounds); op(0x45); iff(() => { ends(); op(0x0f); }); get(rounds); i32(1); op(0x6b); set(rounds); });
      get(bl); op(0x50); iff(() => { leave(br, small); some(); get(i); set(l0); stops(l0, left, bl); get(bl); i64(-1); spare(); op(0x88, 0x83); set(bl); get(i, e); op(0x6a); set(i); size(); set(m); });
      get(br); op(0x50); iff(() => { leave(bl, small); some(); get(j); i32(504); op(0x6b); set(r0); stops(r0, right, br); get(br); i64(-1); spare(); op(0x86, 0x83); set(br); get(j, e); op(0x6b); set(j); });
      loop((pair) => { get(bl); op(0x50); get(br); op(0x50, 0x72); toIf(big); first(bl, l0); set(u); last(br, r0); set(v); swap(); to(pair); });
    })));
    // At most 64 are left that could still stop a search: look at them from both sides.
    ends(); set(j); set(i); size(); set(m);
    get(i); set(l0); get(m); i32(64); op(0x48); iff(() => { get(i); get(J); i32(56); op(0x6b); tee(l0); get(i, l0); op(0x49, 0x1b); set(l0); });
    get(m); i32(64); op(0x6b); tee(e); i32(0); get(e); i32(0); op(0x4a, 0x1b); set(e);
    i64(0); set(bl); i64(0); set(br); i32(0); set(k);
    loop((more) => {
      get(l0, k); op(0x6a); set(u); at.forEach((l, n) => { load(u)(n); set(l); });
      for (const [b, o] of [[bl, left], [br, right]]) { get(b); eight((n) => get(at[n]), o); get(k); i32(3); op(0x76, 0xad, 0x86, 0x84); set(b); }
      get(k, e); op(0x49); iff(() => { get(k); i32(64); op(0x6a); tee(k); get(e, k, e); op(0x49, 0x1b); set(k); to(more); });
    });
    const inside = () => { get(m); op(0x45); iff(() => { i64(0); set(x); }); get(m); iff(() => { i64(-1); i64(64); get(m); i32(3); op(0x76, 0xad, 0x7d, 0x88); get(i, l0); op(0x6b); i32(3); op(0x76, 0xad, 0x86); set(x); }); };
    inside(); for (const b of [bl, br]) { get(b); i64(-1); op(0x85); get(x); op(0x83); set(b); }
    loop((look) => {
      first(bl, l0); set(u); last(br, l0); set(v);
      get(bl); i64(0); op(0x52); get(br); i64(0); op(0x52, 0x71); get(u, v); op(0x49, 0x71);
      iff(() => { swap(); get(u); i32(8); op(0x6a); set(i); get(v); i32(8); op(0x6b); set(j); to(look); });
    });
    // Where both searches would stop now. A place one of them has passed stops the other, and so does one that was swapped.
    get(bl); i64(0); op(0x52); get(j, J); op(0x49, 0x72); get(br); i64(0); op(0x52); get(i, I); op(0x4b, 0x72, 0x71);
    iff(() => { get(j); i32(8); op(0x6a); tee(k); get(u, k, u); op(0x49, 0x1b); get(i); i32(8); op(0x6b); tee(k); get(v, k, v); op(0x4b, 0x1b, 0x0f); });
    get(I, J);
    const o = { index: env.outlinedBase + env.outlined.length, type: typeOf([I32, I32, type, I32], [I32, I32]), bytes: [...vec(locals.map((t) => [1, t])), ...c, 0x0b] };
    env.outlined.push(o); made.set(key, o); return o.index;
  }

  // The two functions behind findHead (see planFind). `asker` makes (where each list is read first, what stays the same, how many
  // places) -> how many places come before the first that says yes, all of them if none does. At least FIND_LEAST places, all inside
  // the lists. It asks about 8 ints or floats at a time, or 16 bools; the last ones together with some it has had already.
  function asker(lists, same, ask, bits, env, typeOf) {
    const key = 'ask ' + JSON.stringify([lists, same, ask, bits]), made = env.splitters || (env.splitters = new Map()), had = made.get(key);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const c = [], locals = [], op = (...b) => { for (const x of b) c.push(x); }, params = [...Array(lists).fill(I32), ...same.map((t) => ({ int: I64, float: F64, bool: I32 }[t])), I32], local = (t) => { locals.push(t); return params.length + locals.length - 1; };
    const get = (l) => op(0x20, ...uleb(l)), set = (l) => op(0x21, ...uleb(l)), tee = (l) => op(0x22, ...uleb(l)), i32 = (n) => op(0x41, ...sleb(n)), sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm);
    const vecs = bits ? 1 : 4, each = 16 * vecs, size = bits ? 1 : 8, end = params.length - 1, at = local(I32), ps = Array.from({ length: lists }, () => local(I32)), ms = Array.from({ length: vecs }, () => local(V128)), wide = same.map(() => local(V128));
    same.forEach((t, n) => { if (t === 'bool') { i32(0); get(lists + n); op(0x6b); sd(15); } else { get(lists + n); sd(t === 'float' ? 20 : 18); } set(wide[n]); });
    get(end); if (size > 1) { i32(3); op(0x74); } i32(each); op(0x6b); set(end);             // where the last ones to ask start, in bytes
    const ONE = { neg: 237, abs: 236, sqrt: 239 }, TWO = { '+': 240, '-': 241, '*': 242, '/': 243 }, CMP = { float: { '==': 71, '!=': 72, '<': 73, '>': 74, '<=': 75, '>=': 76 }, int: { '==': 214, '!=': 215, '<': 216, '>': 217, '<=': 218, '>=': 219 } };
    const emit = ([o, ...x], j) => {
      if (o === 'el' || o === 'bit') { get(ps[x[0]]); sd(0, size > 1 ? 3 : 0, ...uleb(x[1] * size + 16 * j)); if (o === 'bit') sd(97); return; }        // a bool is 0 or 1: below 0, all its bits are on or off
      if (o === 'same' || o === 'flag') { get(wide[x[0]]); return; }
      const t = CMP.int[o] && x.shift(); x.forEach((y) => emit(y, j)); if (o === '!') sd(77); else sd(t ? CMP[t][o] : x.length === 1 ? ONE[o] : TWO[o] || { '&&': 78, '||': 80, '^': 81 }[o]);
    };
    op(0x03, EMPTY);
    ps.forEach((p, n) => { get(n); get(at); op(0x6a); set(p); });
    ms.forEach((m, j) => { emit(ask, j); set(m); }); ms.forEach((m, j) => { get(m); if (j) sd(80); }); sd(83);
    op(0x04, EMPTY); get(at); if (size > 1) { i32(3); op(0x76); } ms.forEach((m, j) => { get(m); sd(bits ? 100 : 196); if (j) { i32(2 * j); op(0x74, 0x72); } }); op(0x68, 0x6a, 0x0f, 0x0b);
    get(at); get(end); op(0x49, 0x04, EMPTY); get(at); i32(each); op(0x6a); tee(at); get(end); get(at); get(end); op(0x49, 0x1b); set(at); op(0x0c, 1, 0x0b, 0x0b);
    get(end); i32(each); op(0x6a); if (size > 1) { i32(3); op(0x76); }
    const o = { index: env.outlinedBase + env.outlined.length, type: typeOf(params, [I32]), bytes: [...vec(locals.map((t) => [1, t])), ...c, 0x0b] };
    env.outlined.push(o); made.set(key, o); return o.index;
  }
  // `finder` makes (each list's data and length, what stays the same, i, top) -> the first place from i on that says yes, or how far
  // it asked: up to top and the ends of the lists. i itself if there are too few places, or if some are before the lists.
  // near: how far from i each list is read, [low, high]. A stretch at a time, so that V8 can go over to its quick version of `asker`.
  const FIND_STRETCH = 4096;
  function finder(near, same, ask, bits, env, typeOf) {
    const inner = asker(near.length, same, ask, bits, env, typeOf), key = 'find ' + JSON.stringify([near, same, ask, bits]), made = env.splitters, had = made.get(key);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const c = [], op = (...b) => { for (const x of b) c.push(x); }, N = near.length, params = [...near.flatMap(() => [I32, I64]), ...same.map((t) => ({ int: I64, float: F64, bool: I32 }[t])), I64, I64], i = params.length - 2, top = i + 1, left = top + 1, x = top + 2, n = top + 3, r = top + 4;
    const get = (l) => op(0x20, ...uleb(l)), set = (l) => op(0x21, ...uleb(l)), tee = (l) => op(0x22, ...uleb(l)), bytes = () => { if (!bits) op(0x41, 3, 0x74); }, low = Math.min(...near.map(([l]) => l));
    get(top); get(i); op(0x7d); set(left);
    near.forEach(([, high], k) => { get(2 * k + 1); get(i); op(0x7d); if (high) op(0x42, ...sleb64(high), 0x7d); tee(x); get(left); get(x); get(left); op(0x53, 0x1b); set(left); });
    get(left); op(0x42, ...sleb64(V.FIND_LEAST), 0x53); get(i); op(0x42, ...sleb64(-low), 0x53, 0x72, 0x04, EMPTY); get(i); op(0x0f, 0x0b);
    near.forEach(([l], k) => { get(2 * k); get(i); op(0xa7); if (l) op(0x41, ...sleb(l), 0x6a); bytes(); op(0x6a); set(2 * k); });
    op(0x03, EMPTY); op(0x41, ...sleb(FIND_STRETCH)); get(left); op(0xa7); get(left); op(0x42, ...sleb64(2 * FIND_STRETCH), 0x59, 0x1b); set(n);
    near.forEach((_, k) => get(2 * k)); same.forEach((_, k) => get(2 * N + k)); get(n); op(callTo(inner)); set(r);
    get(i); get(r); op(0xad, 0x7c); set(i); get(left); get(r); op(0xad, 0x7d); set(left); near.forEach((_, k) => { get(2 * k); get(r); bytes(); op(0x6a); set(2 * k); });
    get(r); get(n); op(0x46); get(left); op(0x50, 0x45, 0x71, 0x0d, 0, 0x0b); get(i);
    const o = { index: env.outlinedBase + env.outlined.length, type: typeOf(params, [I64]), bytes: [2, 2, I64, 2, I32, ...c, 0x0b] };
    env.outlined.push(o); made.set(key, o); return o.index;
  }

  // (data, j, top, s) -> the last of j, j + s, j + 2s, ... below top, with all before it (it too, perhaps) switched on or
  // off: flags, 64 to a word. The same as bits_fill in the native runtime. Small steps go a word at a time (which flags of a
  // word are switched comes round again after s words, so 2 s of them are worked out once), big ones eight flags at a time
  // (together those move on by s bytes, so they keep their places in the bytes).
  function filler(on, simd, env, typeOf) {
    const key = `fill ${on}`, made = env.splitters || (env.splitters = new Map()), had = made.get(key);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const c = [], locals = [], labels = [], op = (...b) => { for (const x of b) c.push(x); }, local = (t) => { locals.push(t); return 3 + locals.length; };
    const get = (...l) => l.forEach((x) => op(0x20, ...uleb(x))), set = (l) => op(0x21, ...uleb(l)), tee = (l) => op(0x22, ...uleb(l)), i32 = (n) => op(0x41, ...sleb(n)), i64 = (n) => op(0x42, ...sleb64(n));
    const open = (kind, f) => { const l = {}; op(kind, EMPTY); labels.push(l); f(l); labels.pop(); op(0x0b); }, block = (f) => open(0x02, f), loop = (f) => open(0x03, f), iff = (f) => open(0x04, f);
    const toIf = (l) => op(0x0d, labels.length - 1 - labels.lastIndexOf(l)), to = (l) => op(0x0c, labels.length - 1 - labels.lastIndexOf(l));
    const data = 0, j = 1, top = 2, s = 3, w = local(I32), e = local(I32), t = local(I32), k = local(I32), size = local(I32), p = local(I64), o = local(I64), r = local(I64), at = Array.from({ length: 8 }, () => local(I32)), m = Array.from({ length: 8 }, () => local(I32));
    const step = simd ? 16 : 8;
    const mask = () => { get(p, o); op(0x86); if (!on) { i64(-1); op(0x85); } };                                // which of a word's flags: the first of them is flag o
    const word = () => { get(w, w); op(0x29, 3, 0); mask(); op(on ? 0x84 : 0x83, 0x37, 3, 0); get(w); i32(8); op(0x6a); set(w); };
    const next = () => { get(o, r); op(0x7d); tee(o); get(o); i64(63); op(0x87); get(s); op(0x83, 0x7c); set(o); };      // o -= r, and back up by s if that's below 0
    const one = (addr, m) => { addr(); addr(); op(0x2d, 0, 0); m(); op(on ? 0x72 : 0x71, 0x3a, 0, 0); };
    get(s); i64(32); op(0x57); op(0x04, EMPTY); labels.push(null);
    get(data, j); i64(6); op(0x88, 0xa7); i32(3); op(0x74, 0x6a); set(w); get(data, top); i64(6); op(0x88, 0xa7); i32(3); op(0x74, 0x6a); set(e);
    get(w, e); op(0x49); iff(() => {
      loop((l) => { get(p); i64(1); get(o); op(0x86, 0x84); set(p); get(o, s); op(0x7c); tee(o); i64(64); op(0x53); toIf(l); });
      i64(64); get(s); op(0x82); set(r); get(j); i64(63); op(0x83); set(o); word();
      get(o); i64(63); get(o); op(0x7d); get(s); op(0x80); i64(1); op(0x7c); get(s); op(0x7e, 0x7c); i64(64); op(0x7d); set(o);
      get(s); op(0xa7); i32(4); op(0x74); set(size);                                                             // 2 s words, in bytes
      get(e, w); op(0x6b); get(size); i32(1); op(0x74, 0x4e); iff(() => {
        op(0x23, ...uleb(G_HEAP)); set(k); get(size); op(callTo(env.H.alloc)); set(t); get(k); op(0x24, ...uleb(G_HEAP)); i32(0); set(k);     // (only for a moment)
        loop((l) => { get(t, k); op(0x6a); mask(); op(0x37, 3, 0); next(); get(k); i32(8); op(0x6a); tee(k); get(size); op(0x49); toIf(l); });
        loop((l) => {
          i32(0); set(k);
          loop((n) => {
            get(w, k); op(0x6a); tee(at[0]); get(at[0]); if (simd) op(0xfd, 0, 3, 0); else op(0x29, 3, 0); get(t, k); op(0x6a); if (simd) op(0xfd, 0, 3, 0, 0xfd, ...uleb(on ? 80 : 78), 0xfd, 11, 3, 0); else op(0x29, 3, 0, on ? 0x84 : 0x83, 0x37, 3, 0);
            get(k); i32(step); op(0x6a); tee(k); get(size); op(0x49); toIf(n);
          });
          get(w, size); op(0x6a); tee(w); get(size); op(0x6a); get(e); op(0x4d); toIf(l);
        });
      });
      block((done) => loop((l) => { get(w, e); op(0x4f); toIf(done); word(); next(); to(l); }));
      get(w, data); op(0x6b, 0xad); i64(3); op(0x86); get(o); op(0x7c); tee(j); get(top); op(0x59); iff(() => { get(j, s); op(0x7d, 0x0f); });
    });
    op(0x05);
    get(j, s); i64(3); op(0x86, 0x7c); get(top); op(0x53); iff(() => {
      get(j); i64(7); op(0x83); set(o);
      at.forEach((a, n) => { if (n) { get(o); i64(3); op(0x88, 0xa7); set(a); } i32(on ? 1 : -2); get(o); op(0xa7); i32(7); op(0x71, on ? 0x74 : 0x77); set(m[n]); if (n < 7) { get(o, s); op(0x7c); set(o); } });
      get(data, j); i64(3); op(0x88, 0xa7, 0x6a); set(w); get(s); op(0xa7); set(size);
      get(top); i64(1); op(0x7d); get(j); op(0x7d); get(s); i64(3); op(0x86, 0x80); set(o);                     // rounds: that leaves at least one for below
      get(j, o); get(s); op(0x7e); i64(3); op(0x86, 0x7c); set(j); get(w, o); op(0xa7); get(size); op(0x6c, 0x6a); set(e);
      loop((l) => { at.forEach((a, n) => one(() => { get(w); if (n) { get(a); op(0x6a); } }, () => get(m[n]))); get(w, size); op(0x6a); tee(w); get(e); op(0x47); toIf(l); });
    });
    labels.pop(); op(0x0b);
    loop((l) => {
      get(data, j); i64(3); op(0x88, 0xa7, 0x6a); set(w); one(() => get(w), () => { i32(on ? 1 : -2); get(j); op(0xa7); i32(7); op(0x71, on ? 0x74 : 0x77); });
      get(top, j); op(0x7d); get(s); op(0x57); iff(() => { get(j); op(0x0f); });
      get(j, s); op(0x7c); set(j); to(l);
    });
    op(0x00);
    const o2 = { index: env.outlinedBase + env.outlined.length, type: typeOf([I32, I64, I64, I64], [I64]), bytes: [...vec(locals.map((x) => [1, x])), ...c, 0x0b] };
    env.outlined.push(o2); made.set(key, o2); return o2.index;
  }

  // (where each list's elements are, the variables that stay the same, the ones that change, rounds, the counter if a round uses it) -> the
  // variables that change: `rounds` rounds of a loop over small lists (see small.js), everything in registers.
  const SMALL_ROUNDS = 1024;
  function smaller(s, plan, env, typeOf) {
    const { nodes, cells, inputs, lists, steady, used, before, state, steps, ends, pairs } = plan, vars = cells.filter((c) => c.index === undefined), counts = steps.some((x) => x.op === 'count');
    const made = env.small || (env.small = new Map()), had = made.get(s);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had;
    const c = [], locals = [], op = (...b) => { for (const x of b) c.push(x); }, sd = (n, ...imm) => op(0xfd, ...uleb(n), ...imm), get = (l) => op(0x20, ...uleb(l)), set = (l) => op(0x21, ...uleb(l));
    const params = [...lists.map(() => I32), ...inputs.map(() => F64), ...vars.map(() => F64), I32, ...(counts ? [I64] : [])], rounds = lists.length + inputs.length + vars.length, count = rounds + 1;
    const local = (t) => { locals.push(t); return params.length + locals.length - 1; }, wide = pairs > 0, type = wide ? V128 : F64;
    // before the loop: the numbers that stay the same, and what the cells start with
    const val = new Map(), place = (x) => get(lists.findIndex((l) => l.rec === x.rec));
    const start = new Set(state.flatMap((x) => x.cells).filter((i) => i >= 0).map((i) => cells[i].node));
    const num = (n) => { const x = nodes[n]; if (x.op === 'const') op(0x44, ...f64(x.v)); else if (x.op === 'input') get(lists.length + x.v); else get(val.get(n)); };
    const ONE = { '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3, sqrt: 0x9f, abs: 0x99, neg: 0x9a }, TWO = { '+': 240, '-': 241, '*': 242, '/': 243, sqrt: 239, abs: 236, neg: 237 };
    nodes.forEach((x, n) => {
      if (!((used[n] && steady[n]) || start.has(n)) || x.op === 'const' || x.op === 'input') return;
      if (x.op === 'cell') { const y = cells[x.v]; if (y.index === undefined) get(lists.length + inputs.length + vars.indexOf(y)); else { place(y); op(0x2b, 3, ...uleb(8 * y.index)); } }
      else { num(x.a); if (x.b >= 0) num(x.b); op(ONE[x.op]); }
      val.set(n, local(F64)); set(val.get(n));
    });
    const reg = new Map(), at = (r) => { if (!reg.has(r)) reg.set(r, local(type)); return reg.get(r); };
    const fill = (r, a, b) => { num(a); if (wide) { sd(20); if (b !== a) { num(b); sd(34, 1); } } set(at(r)); };
    before.forEach((x) => fill(x.r, x.a, x.b)); state.forEach((x) => fill(x.r, cells[x.cells[0]].node, cells[x.cells[x.cells[1] < 0 ? 0 : 1]].node));
    op(0x03, EMPTY);
    for (const x of steps) {
      if (x.op === 'mix') { get(at(x.a)); get(at(x.b)); sd(13, ...[x.i, x.j + 2].flatMap((h) => [0, 1, 2, 3, 4, 5, 6, 7].map((b) => 8 * h + b))); }
      else if (x.op === 'count') { get(count); op(0xb9); if (wide) sd(20); }
      else {
        const alone = wide && x.one && (x.op === 'sqrt' || x.op === '/'), arg = (r) => { get(at(r)); if (alone) sd(33, 0); };
        arg(x.a); if (x.b !== undefined) arg(x.b); if (wide && !alone) sd(TWO[x.op]); else op(ONE[x.op]); if (alone) sd(20);
      }
      set(at(x.r));
    }
    state.forEach((x) => get(at(x.next))); state.slice().reverse().forEach((x) => set(at(x.r)));
    if (counts) { get(count); op(0x42, 1, 0x7c); set(count); }
    get(rounds); op(0x41, 1, 0x6b); op(0x22, ...uleb(rounds)); op(0x0d, 0, 0x0b);
    const half = (e) => { get(at(e.r)); if (wide) sd(33, e.half); };
    for (const e of ends) if (e.c.index !== undefined) { place(e.c); half(e); op(0x39, 3, ...uleb(8 * e.c.index)); }
    vars.forEach((x) => { const e = ends.find((y) => y.c === x); if (e) half(e); else get(lists.length + inputs.length + vars.indexOf(x)); });
    const o = { index: env.outlinedBase + env.outlined.length, type: typeOf(params, vars.map(() => F64)), bytes: [...vec(locals.map((x) => [1, x])), ...c, 0x0b], counts };
    env.outlined.push(o); made.set(s, o); return o;
  }

  // (words, n) -> an ordinary list of the n flags in them, a byte each. Eight at a time; what's past the end is in the room `alloc` rounds up to.
  function opener(env, typeOf) {
    const made = env.splitters || (env.splitters = new Map()), had = made.get('open');
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const c = [], op = (...b) => { for (const x of b) c.push(x); }, get = (l) => op(0x20, l), set = (l) => op(0x21, l), ONES = sleb64('72340172838076673');
    get(1); op(0x41, 1, callTo(env.H.newarr)); set(2); get(2); op(0x28, 2, 8); set(3); get(3); get(1); op(0x6a); set(4);
    op(0x02, EMPTY, 0x03, EMPTY); get(3); get(4); op(0x4f, 0x0d, 1);
    get(3); get(0); op(0x31, 0, 0, 0x42, ...ONES, 0x7e, 0x42, ...sleb64('-9205322385119247871'), 0x83, 0x42, ...sleb64('9187201950435737471'), 0x7c, 0x42, 7, 0x88, 0x42, ...ONES, 0x83, 0x37, 0, 0);
    get(3); op(0x41, 8, 0x6a); set(3); get(0); op(0x41, 1, 0x6a); set(0); op(0x0c, 0, 0x0b, 0x0b); get(2);
    const o = { index: env.outlinedBase + env.outlined.length, type: typeOf([I32, I32], [I32]), bytes: [1, 3, I32, ...c, 0x0b] };
    env.outlined.push(o); made.set('open', o); return o.index;
  }

  // Are two values of an enum that holds itself the same? A function for each such enum. A long row of them (a list, whose last field is
  // the rest of it) is walked in a loop: calls inside calls would run out of stack.
  function sameBox(name, T, env) {
    const made = env.splitters || (env.splitters = new Map()), key = 'same ' + name, had = made.get(key);
    if (had && env.outlined[had.index - env.outlinedBase] === had) return had.index;
    const o = { index: env.outlinedBase + env.outlined.length, type: env.typeOf([I32, I32], [I32]) }; env.outlined.push(o); made.set(key, o);
    const vs = T.edecls.get(name).variants, n = vs.length, full = vs.map((_, i) => i).filter((i) => T.boxCase(name, i).all.length), known = { teq: [[I32, I32], [I32]] }, H = { teq: env.H.teq };
    const nan = V.holdsFloat({ k: 'enum', name }, T.decls, T.edecls), rank = { int: 0, bool: 0, float: 0, str: 1, box: 2 };     // with a NaN in it, it isn't even the same as itself
    const src = ['fn same(a, b) -> i32 {', 'while 1 {', `if a == b${nan ? ` && a < ${n}` : ''} { return 1 }`, `if a < ${n} || b < ${n} { return 0 }`];
    if (full.length > 1) src.push('if u32[a] != u32[b] { return 0 }');
    for (const i of full) {
      const all = [...T.boxCase(name, i).all].map((l, j) => ({ l, j })).sort((x, y) => rank[x.l.k] - rank[y.l.k] || x.j - y.j).map((x) => x.l), last = all[all.length - 1], rest = last.k === 'box' && last.t.name === name ? all.pop() : null;
      if (full.length > 1) src.push(`if u32[a] == ${i} {`);
      for (const l of all) {
        const [x, y] = ['a', 'b'].map((v) => `${l.k === 'int' ? 'i64' : l.k === 'float' ? 'f64' : 'u32'}[${v}, ${l.off}]`);
        if (l.k === 'box') { const f = 'same' + [...T.edecls.keys()].indexOf(l.t.name); H[f] = l.t.name === name ? o.index : sameBox(l.t.name, T, env); known[f] = [[I32, I32], [I32]]; src.push(`if ${f}(${x}, ${y}) == 0 { return 0 }`); }
        else if (l.k === 'str') src.push(`if teq(${x}, ${y}) == 0 { return 0 }`); else src.push(`if ${x} != ${y} { return 0 }`);
      }
      src.push(rest ? `a = u32[a, ${rest.off}]; b = u32[b, ${rest.off}]; continue` : 'return 1'); if (full.length > 1) src.push('}');
    }
    src.push('return 0', '}', '}');
    const c = [], locals = V.low(src.join('\n'), known, {})('same', { op: (...b) => c.push(...b), call: (fi) => c.push(callTo(fi)), H, IMP, GLOBALS: {} });
    o.bytes = [...vec(locals.map((x) => [1, x])), ...c, 0x0b]; return o.index;
  }

  // What an address leads to, for cleaning up (tidy.js): a number for each sort of piece. root: a variable has it
  function sortOf(leaf, T, env, root = false) {
    const made = env.tidy || (env.tidy = { at: new Map(), sorts: [] }), name = (t) => t.k === 'arr' ? `[${name(t.of)}]` : `${t.k} ${t.name || ''}`, key = leaf.t ? name(leaf.t) : leaf.k;
    if (!made.at.has(key)) {
      const s = { k: leaf.k }, parts = (ls) => ls.filter((l) => ADDRESS.has(l.k)).map((l) => ({ off: l.off, sort: sortOf(l, T, env) })); made.at.set(key, made.sorts.length); made.sorts.push(s);
      if (s.k === 'arr') { const ls = leaf.t.of.k === 'bool' ? [] : T.flat(leaf.t.of).map((l, i) => ({ ...l, off: 8 * i })); s.stride = leaf.t.of.k === 'bool' ? 1 : 8 * ls.length; s.parts = parts(ls); }
      if (s.k === 'box') { s.cases = T.edecls.get(leaf.t.name).variants.map((_, i) => { const c = T.boxCase(leaf.t.name, i); return { size: c.all.length ? c.size : 0, parts: parts(c.all) }; }); s.several = s.cases.filter((c) => c.size).length > 1; }
    }
    const i = made.at.get(key); if (root) made.sorts[i].root = true; return i;
  }
  function tidyHelper(name, env) {
    const t = env.tidy; if (!t) return [0, 0x00, 0x0b];
    if (!t.write) {
      const { source, shared } = V.tidySource(t.sorts), known = { bail: [[], []] }; t.GLOBALS = { HEAP: G_HEAP, KEEP: G_KEEP }; t.H = {};
      for (const g of shared) t.GLOBALS[g] = FIXED_GLOBALS + env.scans++;
      t.write = V.low(source, known, V.tidyNumbers(V.TIDY_LEAST));
      t.code = (n) => { const c = [], locals = t.write(n, { op: (...b) => c.push(...b), call: (fi) => c.push(callTo(fi)), H: t.H, IMP, GLOBALS: t.GLOBALS }); return [...vec(locals.map((x) => [1, x])), ...c, 0x0b]; };
      const own = t.write.names.filter((n) => env.H[n] === undefined).map((n) => { const o = { index: env.outlinedBase + env.outlined.length, type: env.typeOf(...known[n]), n }; env.outlined.push(o); t.H[n] = o.index; return o; });
      own.forEach((o) => { o.bytes = t.code(o.n); });
    }
    return t.code(name);
  }

  // Runtime helpers, written as wasm. Locals: params first.
  function helper(name, env) {
    if (name.startsWith('tidy')) return tidyHelper(name, env);
    const { H } = env;
    const c = [];
    const op = (...b) => c.push(...b);
    const get = (i) => op(0x20, ...uleb(i)), set = (i) => op(0x21, ...uleb(i)), tee = (i) => op(0x22, ...uleb(i));
    const gget = (g) => op(0x23, ...uleb(g)), gset = (g) => op(0x24, ...uleb(g));
    const i32 = (v) => op(0x41, ...sleb(v));
    const call = (fi) => op(callTo(fi));
    // for (; p < end; p += step) body
    const each = (p, end, step, body) => { op(0x02, EMPTY, 0x03, EMPTY); get(p); get(end); op(0x4f, 0x0d, 1); body(); if (step) { get(p); i32(step); op(0x6a); set(p); } op(0x0c, 0, 0x0b, 0x0b); };
    const lost = () => { if (env.anyText) { i32(0); gset(G_KEEP); } };   // the undo log moved to the end of memory: nothing there can go
    // in `ahead` and `added`: note what's in so many places (n) from the one after the last (4) on. A pop may have left it there, for a failure to bring back
    const old = (n) => { get(3); get(0); op(0x28, 2, 8); gget(G_NEW); op(0x49, 0x71, 0x04, EMPTY); get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); tee(6); get(n); i32(3); op(0x74, 0x6a); set(5); each(6, 5, 8, () => { get(6); call(H.log64); }); op(0x0b); };
    let locals = V.wasmText.helper(name, { op, get, set, tee, i32, call, H, IMP, gget, gset, G_HEAP, G_NEW, G_KEEP, GLOBALS: { HEAP: G_HEAP, NEW: G_NEW, KEEP: G_KEEP }, sleb64, uleb }) || [];
    switch (name) {
      case 'sine': case 'cosine': {      // (x) -> x's sine: the steps of sines.js. Far out, JavaScript's
        const cos = name === 'cosine', { FAR, FIRST, SINE, COSINE, follow } = V.SINES, at = new Map(), num = (x) => () => op(0x44, ...f64(x)); locals = [];
        const run = (steps) => { for (const s of steps) { let l = at.get(s.to); if (l === undefined) { at.set(s.to, l = 1 + locals.length); locals.push(F64); } follow([s], Object.fromEntries([['x', 0], ...at].map(([k, v]) => [k, () => get(v)])), num, (o, a, b) => { a(); b(); op({ '+': 0xa0, '-': 0xa1, '*': 0xa2 }[o]); set(l); }); } };
        const give = (v, up) => { get(at.get('t')); op(0xbd); if (up) op(0x42, 1, 0x7c); op(0x42, 2, 0x83, 0x42, 62, 0x86); get(at.get(v)); op(0xbd, 0x85, 0xbf); };      // (with the sign that quarter turn has)
        get(0); op(0x99, 0x44, ...f64(FAR), 0x63, 0x45, 0x04, EMPTY); get(0); call(IMP[cos ? 'cos' : 'sin']); op(0x0f, 0x0b); run(FIRST);
        get(at.get('t')); op(0xbd, 0xa7, 0x41, 1, 0x71); if (cos) op(0x45); op(0x04, F64); run(COSINE); give('cos', false); op(0x05); run(SINE); give('sin', cos); op(0x0b); break;
      }
      case 'alloc': {   // (bytes) -> address, 8-aligned; grows memory, or reruns on JavaScript when it can't
        locals = [I32];   // 1: result
        gget(G_HEAP); set(1);
        gget(G_HEAP); get(0); op(0x6a); i32(7); op(0x6a); i32(-8); op(0x71); gset(G_HEAP);
        gget(G_HEAP); get(1); op(0x49);           // wrapped around: too big
        op(0x04, EMPTY); call(IMP.bail); op(0x00, 0x0b);
        gget(G_HEAP); i32(16); op(0x6a, 0x3f, 0); i32(16); op(0x74, 0x4b);   // heap > memory size? (with a little to spare: copying text runs past its end)
        op(0x04, EMPTY);
        gget(G_HEAP); i32(16); op(0x6a, 0x3f, 0); i32(16); op(0x74, 0x6b); i32(65535); op(0x6a); i32(16); op(0x76);
        op(0x3f, 0); i32(2); op(0x76); op(0x6a);                 // grow by what's missing plus a quarter
        op(0x40, 0); i32(-1); op(0x46);
        op(0x04, EMPTY); call(IMP.bail); op(0x00, 0x0b);
        op(0x0b);
        get(1); break;
      }
      case 'room': {    // () : memory for what was taken just now, up to G_HEAP
        gget(G_HEAP); i32(16); op(0x6a, 0x3f, 0); i32(16); op(0x74, 0x6b); i32(65535); op(0x6a); i32(16); op(0x76, 0x3f, 0); i32(2); op(0x76, 0x6a, 0x40, 0); i32(-1); op(0x46, 0x04, EMPTY); call(IMP.bail); op(0x00, 0x0b); break;
      }
      case 'newarr': {  // (len, stride) -> header with room for len elements
        locals = [I32];
        i32(16); call(H.alloc); set(2);
        get(2); get(0); op(0x36, 2, 0); get(2); get(0); op(0x36, 2, 4);
        get(2); get(0); get(1); op(0x6c); call(H.alloc); op(0x36, 2, 8); get(2); i32(0); op(0x36, 2, NOTED);
        get(2); break;
      }
      case 'newzero':   // (len, stride) -> header, with every element 0. Memory that had to be added for it holds zeros already
        locals = [I32, I32, I32];   // 2: pages before, then where the new ones start, 3: header, 4: data
        op(0x3f, 0); set(2); get(0); get(1); call(H.newarr); tee(3); op(0x28, 2, 8); set(4);
        get(2); i32(16); op(0x74); set(2); get(4); get(0); get(1); op(0x6c, 0x6a); tee(0); get(2); get(0); get(2); op(0x49, 0x1b); set(0);       // 0: where to stop
        get(0); get(4); op(0x4b, 0x04, EMPTY); get(0); get(4); op(0x6b); i32(128); op(0x4b, 0x04, EMPTY);
        get(4); i32(0); get(0); get(4); op(0x6b, 0xfc, 11, 0); op(0x05); each(4, 0, 8, () => { get(4); op(0x42, 0, 0x37, 3, 0); }); op(0x0b, 0x0b);
        get(3); break;
      case 'refill':    // (data, len, stride): every element from the second on is a copy of the first
        locals = [I32, I32, I32, I64];   // 3: here, 4: end, 5: how much there is to copy from, 6: value
        get(0); get(1); get(2); op(0x6c, 0x6a); set(4); get(0); get(2); op(0x6a); set(3);
        i32(1024); get(2); i32(5); op(0x74); get(2); i32(8); op(0x46, 0x1b); set(5);
        get(4); get(0); get(5); op(0x6a, 0x4d, 0x04, I32); get(4); op(0x05); get(0); get(5); op(0x6a, 0x0b); set(1);         // 1: up to here, one by one
        get(2); i32(8); op(0x46, 0x04, EMPTY); get(0); op(0x29, 3, 0); set(6); each(3, 1, 8, () => { get(3); get(6); op(0x37, 3, 0); });
        op(0x05); each(3, 1, 8, () => { get(3); get(3); get(2); op(0x6b, 0x29, 3, 0, 0x37, 3, 0); }); op(0x0b);
        each(3, 4, 0, () => { get(3); get(0); get(5); get(4); get(3); op(0x6b); tee(1); get(5); get(1); op(0x49, 0x1b); tee(1); op(0xfc, 10, 0, 0);
          get(3); get(1); op(0x6a); set(3); get(5); get(5); i32(32768); op(0x49, 0x74); set(5); }); break;
      case 'grow': {    // (header, stride) -> address of a new last element (len += 1, logged)
        locals = [I32, I32, I32];   // 2: len, 3: cap, 4: new data
        get(0); op(0x28, 2, 0); set(2); get(0); op(0x28, 2, 4); set(3);
        get(2); get(3); op(0x4f);
        op(0x04, EMPTY);
        get(3); get(3); op(0x6a); i32(4); get(3); i32(4); op(0x4f, 0x1b); set(3);   // cap = max(4, 2 cap)
        if (env.anyText) { get(0); gget(G_KEEP); op(0x49, 0x04, EMPTY); get(0); gset(G_KEEP); op(0x0b); }
        get(3); get(1); op(0x6c); call(H.alloc); set(4);
        get(4); get(0); op(0x28, 2, 8); get(2); get(1); op(0x6c); op(0xfc, 10, 0, 0);   // memory.copy
        get(0); gget(G_NEW); op(0x49, 0x04, EMPTY); get(0); i32(4); op(0x6a); call(H.log32); get(0); i32(8); op(0x6a); call(H.log32); op(0x0b);
        get(0); get(3); op(0x36, 2, 4); get(0); get(4); op(0x36, 2, 8);
        op(0x0b);
        get(0); gget(G_NEW); op(0x49, 0x04, EMPTY); get(0); call(H.log32); op(0x0b);
        get(0); get(2); i32(1); op(0x6a); op(0x36, 2, 0);
        get(0); op(0x28, 2, 8); get(2); get(1); op(0x6c); op(0x6a);
        break;
      }
      case 'widen':     // (header, how many): room for that many numbers in all, or more
        locals = [I32, I32];        // 2: twice the room there was, 3: new data
        get(0); op(0x28, 2, 4); i32(1); op(0x74); tee(2); i32(4); get(2); i32(4); op(0x4f, 0x1b); tee(2); get(1); get(2); get(1); op(0x4f, 0x1b); set(1);
        if (env.anyText) { get(0); gget(G_KEEP); op(0x49, 0x04, EMPTY); get(0); gset(G_KEEP); op(0x0b); }
        get(1); i32(3); op(0x74); call(H.alloc); tee(3); get(0); op(0x28, 2, 8); get(0); op(0x28, 2, 0); i32(3); op(0x74, 0xfc, 10, 0, 0);
        get(0); gget(G_NEW); op(0x49, 0x04, EMPTY); get(0); i32(4); op(0x6a); call(H.log32); get(0); i32(8); op(0x6a); call(H.log32); op(0x0b);
        get(0); get(1); op(0x36, 2, 4); get(0); get(3); op(0x36, 2, 8); break;
      case 'ahead':     // (header, n, a place apart or 0, does a failure have to put something back?) -> where the next n numbers of this list go (see longer.js)
        locals = [I32, I32, I32];   // 4: its length, 5: is there room?, 6: here
        get(0); op(0x28, 2, 0); set(4); get(0); op(0x28, 2, 4); get(4); op(0x6b); get(1); op(0x4f); set(5); get(3); get(0); gget(G_NEW); op(0x49, 0x71); set(3);
        get(2); op(0x04, EMPTY); get(3); get(5); op(0x45, 0x72, 0x04, EMPTY); get(2); op(0x0f, 0x0b, 0x0b);
        get(5); op(0x45, 0x04, EMPTY); get(0); get(4); get(1); op(0x6a); call(H.widen);
        op(0x05); old(1); op(0x0b); get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); break;
      case 'added': {   // (header, where they are, n, does a failure have to put something back?): the list has these now
        locals = [I32, I32, I32];   // as in `ahead`
        get(2); op(0x45, 0x04, EMPTY, 0x0f, 0x0b); get(0); op(0x28, 2, 0); set(4); get(3); get(0); gget(G_NEW); op(0x49, 0x71); set(3);
        const next = () => { get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); }; get(1); next(); op(0x47, 0x04, EMPTY);
        get(0); op(0x28, 2, 4); get(4); op(0x6b); get(2); op(0x49, 0x04, EMPTY); get(0); get(4); get(2); op(0x6a); call(H.widen); op(0x05); old(2); op(0x0b);
        next(); get(1); get(2); i32(3); op(0x74, 0xfc, 10, 0, 0, 0x0b);
        get(3); op(0x04, EMPTY); get(0); call(H.log32); op(0x0b); get(0); get(4); get(2); op(0x6a, 0x36, 2, 0); break;
      }
      case 'note64': case 'note8':      // (header, address, stride): something in this list changes for the first time since the innermost context began, or nearly. Many notes, and all of it is remembered
        locals = [I32];                  // 3: NOTED, one less from now on
        get(0); op(0x28, 2, NOTED); tee(3); i32(0); get(3); i32(0); op(0x48, 0x1b); i32(1); op(0x6b); tee(3); i32(-NOTES_MOST); get(3); i32(-NOTES_MOST); op(0x4a, 0x1b); set(3); get(0); get(3); op(0x36, 2, NOTED);
        get(3); i32(-NOTES_LEAST); op(0x4c, 0x04, EMPTY); get(0); op(0x28, 2, 0); get(2); op(0x6c); tee(2); i32(0); get(3); op(0x6b); i32(NOTES_WORTH); op(0x74, 0x4d); get(2); i32(WHOLE_MOST); op(0x4d, 0x71, 0x04, EMPTY);
        get(0); get(2); get(0); op(0x28, 2, 0, 0x6e); call(H.logall); op(0x0f, 0x0b, 0x0b);
        get(1); call(name === 'note8' ? H.log8 : H.log64); break;
      case 'notes8':    // (header of bytes, address, how many): the same for some of them, eight in a note. Once all are remembered, no more notes are needed
        // (slices share the header of the bytes they're of, so what's remembered is always the whole of it: never only a part of the eight)
        locals = [I32];   // 3: how many this time
        op(0x02, EMPTY, 0x03, EMPTY); get(2); op(0x45, 0x0d, 1); get(0); op(0x28, 2, NOTED); gget(G_SINCE); op(0x4e, 0x0d, 1);
        get(2); i32(8); op(0x4f, 0x04, I32); get(0); get(1); i32(1); call(H.note64); i32(8); op(0x05); get(0); get(1); i32(1); call(H.note8); i32(1); op(0x0b); set(3);
        get(1); get(3); op(0x6a); set(1); get(2); get(3); op(0x6b); set(2); op(0x0c, 0, 0x0b, 0x0b); break;
      case 'log64': case 'log32': case 'log8': {   // (address): remember what's there before it changes
        get(0); i32(0); op(0x28, 2, HELD, 0x6b); i32(0); op(0x28, 2, HELD_LEN, 0x49, 0x04, EMPTY, 0x0f, 0x0b);
        gget(G_LOG); i32(0); op(0x28, 2, LOG_TO, 0x4f, 0x04, EMPTY); gget(G_LOG); gget(G_NEW); call(IMP.full); gset(G_LOG); lost(); op(0x0b);
        gget(G_LOG); get(0); op(0x36, 2, 0);
        gget(G_LOG); i32({ log64: 0, log32: 1, log8: 2 }[name]); op(0x36, 2, 4);
        gget(G_LOG); get(0);
        if (name === 'log64') op(0x2b, 3, 0); else if (name === 'log8') op(0x2d, 0, 0, 0xb8); else op(0x28, 2, 0, 0xb8);
        op(0x39, 3, 8);
        gget(G_LOG); i32(16); op(0x6a); gset(G_LOG);
        break;
      }
      case 'logall': {  // (header, stride): remember a whole array, as one block. Writes to it then need no log. The block's first entry says which list it is, the last one what NOTED was
        locals = [I32, I32, I32];   // 2: data, 3: bytes, 4: bytes rounded up to whole entries
        get(0); op(0x28, 2, 8); set(2); get(0); op(0x28, 2, 0); get(1); op(0x6c); tee(3); op(0x45, 0x04, EMPTY, 0x0f, 0x0b);
        get(3); i32(15); op(0x6a); i32(-16); op(0x71); set(4);
        i32(0); op(0x28, 2, LOG_TO); gget(G_LOG); op(0x6b); get(4); i32(32); op(0x6a); op(0x49, 0x04, EMPTY);
        i32(0); get(4); i32(32); op(0x6a); op(0x36, 2, LOG_NEED); gget(G_LOG); gget(G_NEW); call(IMP.full); gset(G_LOG); lost(); op(0x0b);
        const mark = (more) => { gget(G_LOG); get(2); op(0x36, 2, 0); gget(G_LOG); i32(BLOCK); op(0x36, 2, 4); gget(G_LOG); get(3); op(0x36, 2, 8); gget(G_LOG); more(); op(0x36, 2, 12); gget(G_LOG); i32(16); op(0x6a); gset(G_LOG); };
        mark(() => get(0)); gget(G_LOG); get(2); get(3); op(0xfc, 10, 0, 0); gget(G_LOG); get(4); op(0x6a); gset(G_LOG); mark(() => { get(0); op(0x28, 2, NOTED); });
        get(0); gget(G_CLOCK); i32(2 ** 31 - 2); op(0x48, 0x04, I32); gget(G_CLOCK); i32(1); op(0x6a); gset(G_CLOCK); gget(G_CLOCK); op(0x05); i32(0); op(0x0b, 0x36, 2, NOTED);      // (no more numbers left: notes will do)
        i32(0); get(2); op(0x36, 2, HELD); i32(0); get(3); op(0x36, 2, HELD_LEN);
        break;
      }
      case 'least':     // (address): the oldest place that got an address is no newer than this one
        get(0); gget(G_KEEP); op(0x49, 0x04, EMPTY); get(0); gset(G_KEEP); op(0x0b); break;
      case 'hold':      // (header of a list of ints or floats, how many are about to change) -> can they be written without a log? If they're a good part of it, remembers all of it first
        locals = [I32];   // 2: bytes
        get(0); op(0x28, 2, 8); gget(G_NEW); op(0x4f); get(0); op(0x28, 2, NOTED); gget(G_SINCE); op(0x4e, 0x72, 0x04, EMPTY); i32(1); op(0x0f, 0x0b);
        get(0); op(0x28, 2, 0); i32(3); op(0x74); set(2);
        get(1); i32(NOTES_WORTH); op(0x74); get(2); op(0x49); get(2); i32(WHOLE_MOST); op(0x4b, 0x72, 0x04, EMPTY); i32(0); op(0x0f, 0x0b);
        get(0); i32(8); call(H.logall); i32(1); break;
      case 'unwind': {  // (mark, counted from the log's start): undo logged writes back to it
        locals = [I32, I32, I32];
        get(0); i32(0); op(0x28, 2, LOG_AT, 0x6a); set(0);
        op(0x02, EMPTY, 0x03, EMPTY);
        gget(G_LOG); get(0); op(0x4d, 0x0d, 1);
        gget(G_LOG); i32(16); op(0x6b); tee(1); gset(G_LOG);
        get(1); op(0x28, 2, 4); i32(BLOCK); op(0x46, 0x04, EMPTY);   // a block: from its second mark back to its first
        get(1); get(1); op(0x28, 2, 8); tee(2); i32(15); op(0x6a); i32(-16); op(0x71, 0x6b); set(3);
        get(1); op(0x28, 2, 0); get(3); get(2); op(0xfc, 10, 0, 0); get(3); i32(16); op(0x6b); tee(3); gset(G_LOG); get(3); op(0x28, 2, 12); get(1); op(0x28, 2, 12, 0x36, 2, NOTED, 0x0c, 1, 0x0b);
        get(1); op(0x28, 2, 4);
        op(0x04, EMPTY);
        get(1); op(0x28, 2, 4); i32(2); op(0x46, 0x04, EMPTY);
        get(1); op(0x28, 2, 0); get(1); op(0x2b, 3, 8, 0xab); op(0x3a, 0, 0);
        op(0x05);
        get(1); op(0x28, 2, 0); get(1); op(0x2b, 3, 8, 0xab); op(0x36, 2, 0);
        op(0x0b);
        op(0x05);
        get(1); op(0x28, 2, 0); get(1); op(0x2b, 3, 8); op(0x39, 3, 0);
        op(0x0b);
        op(0x0c, 0, 0x0b, 0x0b);
        break;
      }
      case 'enter': {   // (heap start): called by JavaScript before each call in
        get(0); i32(7); op(0x6a); i32(-8); op(0x71); gset(G_HEAP);
        i32(0); gset(G_D); i32(0); gset(G_NEW); i32(LOG0); gset(G_LOG); i32(0); gset(G_FAIL);
        [[LOG_AT, LOG0], [LOG_TO, LOG_END], [LOG_MARK, 0], [HELD_LEN, 0]].forEach(([a, v]) => { i32(0); i32(v); op(0x36, 2, a); });
        break;
      }
      // Sorting ints that lie within 2^32 of each other. 4 bytes each are enough then, so they're squeezed into the front half
      // of the list itself, and its other half is the room to sort them in. A long list is first shared out by its highest
      // bits, so that each share fits the processor's cache. A share is sorted by 8 to 12 bits at a time, the lowest first,
      // and the last round writes whole ints back to the front. The long loops are functions called for a stretch at a time,
      // because V8 runs a function slowly until its next call after it noticed that it's busy.
      case 'sortfit':     // (from, to, out, base, range) -> where it stopped: ints less `base` to 4 bytes while they fit, and the smallest and largest of them at `range` (four of each)
        if (env.simd) {   // four at a time. The last ones start early enough to end at `to`; what's taken twice is still there
          locals = [V128, V128, V128, V128, V128, I32]; const lower = [0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27], less = () => { get(5); op(0xfd, 0xd1, 0x01); };
          get(3); op(0xfd, 0x12); set(5); get(4); op(0xfd, 0, 3, 0); set(6); get(4); op(0xfd, 0, 3, 16); set(7);
          op(0x02, EMPTY, 0x03, EMPTY);
          get(0); i32(32); op(0x6a); get(1); op(0x6b); tee(10); i32(0); op(0x4a, 0x04, EMPTY); get(0); get(10); op(0x6b); set(0); get(2); get(10); i32(1); op(0x76, 0x6b); set(2); op(0x0b);
          get(0); op(0xfd, 0, 3, 0); less(); tee(8); get(0); op(0xfd, 0, 3, 16); less(); tee(9);
          op(0xfd, 0x50, 0xfd, 12, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0xfd, 0x4e, 0xfd, 0x53, 0x0d, 1);
          get(2); get(8); get(9); op(0xfd, 13, ...lower); tee(8); op(0xfd, 11, 2, 0);
          get(6); get(8); op(0xfd, 0xb7, 0x01); set(6); get(7); get(8); op(0xfd, 0xb9, 0x01); set(7);
          get(2); i32(16); op(0x6a); set(2); get(0); i32(32); op(0x6a); tee(0); get(1); op(0x49, 0x0d, 0, 0x0b, 0x0b);
          get(4); get(6); op(0xfd, 11, 3, 0); get(4); get(7); op(0xfd, 11, 3, 16); get(0); break;
        }
        locals = [I32, I32, I64]; get(4); op(0x28, 2, 0); set(5); get(4); op(0x28, 2, 16); set(6);
        each(0, 1, 8, () => { get(0); op(0x29, 3, 0); get(3); op(0x7d); tee(7); op(0x42, 32, 0x88, 0x50, 0x45, 0x0d, 1); get(2); get(7); op(0x3e, 2, 0); get(2); i32(4); op(0x6a); set(2);
          get(7); op(0xa7); get(5); get(7); op(0xa7); get(5); op(0x49, 0x1b); set(5); get(7); op(0xa7); get(6); get(7); op(0xa7); get(6); op(0x4b, 0x1b); set(6); });
        get(4); get(5); op(0x36, 2, 0); get(4); get(6); op(0x36, 2, 16); get(0); break;
      case 'sortback':    // (list, how many, base): makes ints of the first ones again
        op(0x02, EMPTY, 0x03, EMPTY); get(1); op(0x45, 0x0d, 1); get(1); i32(1); op(0x6b); set(1);
        get(0); get(1); i32(3); op(0x74, 0x6a); get(0); get(1); i32(2); op(0x74, 0x6a, 0x35, 2, 0); get(2); op(0x7c, 0x37, 3, 0); op(0x0c, 0, 0x0b, 0x0b); break;
      case 'sortrange':   // (from, to, where): the smallest and largest so far, at `where` and 8 further
        locals = [I64, I64, I64]; get(2); op(0x29, 3, 0); set(3); get(2); op(0x29, 3, 8); set(4);
        each(0, 1, 8, () => { get(0); op(0x29, 3, 0); set(5); get(5); get(3); get(5); get(3); op(0x53, 0x1b); set(3); get(5); get(4); get(5); get(4); op(0x55, 0x1b); set(4); });
        get(2); get(3); op(0x37, 3, 0); get(2); get(4); op(0x37, 3, 8); break;
      case 'sorted':      // (from, to) -> 1 if none of these is larger than the one after it
        each(0, 1, 8, () => { get(0); op(0x29, 3, 0); get(0); op(0x29, 3, 8, 0x55, 0x04, EMPTY); i32(0); op(0x0f, 0x0b); }); i32(1); break;
      case 'sortcount':   // (from, to, counts, less, shift, mask): how many there are of each digit
        locals = [I32]; each(0, 1, 4, () => { get(2); get(0); op(0x28, 2, 0); get(3); op(0x6b); get(4); op(0x76); get(5); op(0x71); i32(2); op(0x74, 0x6a); tee(6); get(6); op(0x28, 2, 0); i32(1); op(0x6a, 0x36, 2, 0); }); break;
      case 'sortstarts':  // (counts, their end, place, shift): from how many there are to where each digit's first one goes
        locals = [I32]; each(0, 1, 4, () => { get(0); op(0x28, 2, 0); set(4); get(0); get(2); op(0x36, 2, 0); get(2); get(4); get(3); op(0x74, 0x6a); set(2); }); break;
      case 'sortdeal':    // (from, to, places, less, shift): each to its share
        locals = [I32, I32, I32]; each(0, 1, 4, () => { get(2); get(0); op(0x28, 2, 0); get(3); op(0x6b); tee(5); get(4); op(0x76); i32(2); op(0x74, 0x6a); tee(6); op(0x28, 2, 0); tee(7); get(5); op(0x36, 2, 0); get(6); get(7); i32(4); op(0x6a, 0x36, 2, 0); }); break;
      case 'sortless':    // (from, to, out, less)
        each(0, 1, 4, () => { get(2); get(0); op(0x28, 2, 0); get(3); op(0x6b, 0x36, 2, 0); get(2); i32(4); op(0x6a); set(2); }); break;
      case 'sortnext':    // (from, to, places, shift, mask, counts, next shift): each to its place by one digit, counting the next digit
        locals = [I32, I32, I32]; each(0, 1, 4, () => { get(2); get(0); op(0x28, 2, 0); tee(7); get(3); op(0x76); get(4); op(0x71); i32(2); op(0x74, 0x6a); tee(8); op(0x28, 2, 0); tee(9); get(7); op(0x36, 2, 0); get(8); get(9); i32(4); op(0x6a, 0x36, 2, 0);
          get(5); get(7); get(6); op(0x76); get(4); op(0x71); i32(2); op(0x74, 0x6a); tee(8); get(8); op(0x28, 2, 0); i32(1); op(0x6a, 0x36, 2, 0); }); break;
      case 'sortout':     // (from, to, places, shift, mask, base): each to its place by the last digit, as a whole int
        locals = [I32, I32, I32]; each(0, 1, 4, () => { get(2); get(0); op(0x28, 2, 0); tee(6); get(3); op(0x76); get(4); op(0x71); i32(2); op(0x74, 0x6a); tee(7); op(0x28, 2, 0); tee(8); get(6); op(0xad); get(5); op(0x7c, 0x37, 3, 0); get(7); get(8); i32(8); op(0x6a, 0x36, 2, 0); }); break;
      case 'sortshare': { // (from, how many, room for as many, counts, out, base, bits)
        locals = [I32, I32, I32, I32, I32];   // 7: bits in a digit, 8: mask, 9: shift, 10: rounds to go, 11: the next digit's counts
        const size = () => { i32(4); get(7); op(0x74); }, all = () => { get(0); get(0); get(1); i32(2); op(0x74, 0x6a); }, swap = (a, b) => { get(a); get(b); set(a); set(b); }, up = () => { get(6); op(0x6a); i32(1); op(0x6b); };
        const starts = (to, shift) => { get(3); get(3); size(); op(0x6a); get(to); i32(shift); call(H.sortstarts); };
        get(6); get(6); op(0x45, 0x72); set(6);                                                   // at least one bit
        i32(8); i32(12); get(1); i32(3000); op(0x49, 0x1b); tee(7); up(); get(7); op(0x6e); tee(10);   // fewer at a time for a short one: adding up the counts takes time too
        up(); get(10); op(0x6e); set(7); i32(1); get(7); op(0x74); i32(1); op(0x6b); set(8);
        get(10); i32(1); op(0x71, 0x04, EMPTY); get(2); get(0); get(1); i32(2); op(0x74, 0xfc, 10, 0, 0); swap(0, 2); op(0x0b);   // the last round starts from `room`, because `out` can lie over `from`
        get(3); size(); op(0x6a); set(11); get(3); i32(0); size(); op(0xfc, 11, 0); all(); get(3); i32(0); i32(0); get(8); call(H.sortcount);
        op(0x02, EMPTY, 0x03, EMPTY); get(10); i32(1); op(0x6b); tee(10); op(0x45, 0x0d, 1);
        starts(2, 2); get(11); i32(0); size(); op(0xfc, 11, 0); all(); get(3); get(9); get(8); get(11); get(9); get(7); op(0x6a); tee(9); call(H.sortnext); swap(0, 2); swap(3, 11); op(0x0c, 0, 0x0b, 0x0b);
        starts(4, 3); all(); get(3); get(9); get(8); get(5); call(H.sortout); break;
      }
      case 'sortints': {  // (data, count) -> 1 if it sorted them, 0 if they lie too far apart
        locals = [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I64, I64, I32];   // 2: end, 3: here, 4: stop, 5: tables, 6: old heap, 7: bits, 8: how many of them share the list out, 9: next share, 10: the largest one, and then room for it, 11: smallest, 12: largest, and then out, 13: base, 14: number, 15: count
        const COUNTS = 32, PLACES = COUNTS + 32768, HOWMANY = PLACES + 4096, plus = (n) => { get(5); i32(n); op(0x6a); }, after = (p, n, shift) => { get(p); get(n); i32(shift); op(0x74, 0x6a); };
        const stretch = (more) => { get(0); set(3); each(3, 2, 0, () => { get(3); i32(131072); op(0x6a); get(2); get(2); get(3); op(0x6b); i32(131072); op(0x4b, 0x1b); set(4); get(3); get(4); more(); get(4); set(3); }); };
        const shares = (at) => { plus(at); tee(3); i32(4); get(8); op(0x74, 0x6a); set(4); }, answer = (x) => { i32(x); op(0x0f, 0x0b); };
        after(0, 1, 3); set(2);
        get(1); i32(48); op(0x49, 0x04, EMPTY);        // a few: each to its place among the ones before it
        get(0); i32(8); op(0x6a); set(3); each(3, 2, 8, () => { get(3); op(0x29, 3, 0); set(14); get(3); i32(8); op(0x6b); set(4);
          op(0x02, EMPTY, 0x03, EMPTY); get(4); get(0); op(0x49, 0x0d, 1); get(4); op(0x29, 3, 0); tee(13); get(14); op(0x57, 0x0d, 1); get(4); get(13); op(0x37, 3, 8); get(4); i32(8); op(0x6b); set(4); op(0x0c, 0, 0x0b, 0x0b);
          get(4); get(14); op(0x37, 3, 8); });
        answer(1);
        get(2); i32(8); op(0x6b); set(2); stretch(() => { call(H.sorted); op(0x45, 0x0d, 1); }); get(3); get(2); op(0x4f, 0x04, EMPTY); answer(1);   // in order already
        after(0, 1, 3); set(2); gget(G_HEAP); set(6); i32(HOWMANY + 4096); call(H.alloc); set(5); op(0x42, ...sleb64(-(2 ** 31))); set(13);
        op(0x02, EMPTY, 0x03, EMPTY);
        get(5); i32(255); i32(16); op(0xfc, 11, 0); plus(16); i32(0); i32(16); op(0xfc, 11, 0);
        stretch(() => { get(0); get(3); get(0); op(0x6b); i32(1); op(0x76, 0x6a); get(13); get(5); call(H.sortfit); tee(7); get(4); op(0x47, 0x0d, 1); });
        get(3); get(2); op(0x4f, 0x0d, 1);             // all of them fit
        get(0); get(7); get(0); op(0x6b); i32(3); op(0x76); get(13); call(H.sortback);          // one doesn't: how far apart are they?
        get(5); get(0); op(0x29, 3, 0, 0x37, 3, 0); get(5); get(0); op(0x29, 3, 0, 0x37, 3, 8); stretch(() => { get(5); call(H.sortrange); });
        get(5); op(0x29, 3, 8); get(5); op(0x29, 3, 0); tee(13); op(0x7d, 0x42, 32, 0x88, 0x50, 0x0d, 0); get(6); gset(G_HEAP); i32(0); op(0x0f, 0x0b, 0x0b);
        i32(-1); set(11); get(5); set(3); plus(16); set(4);
        each(3, 4, 4, () => { get(3); op(0x28, 2, 0); tee(7); get(11); get(7); get(11); op(0x49, 0x1b); set(11); get(3); op(0x28, 2, 16); tee(7); get(12); get(7); get(12); op(0x4b, 0x1b); set(12); });
        i32(32); get(12); get(11); op(0x6b); i32(1); op(0x72, 0x67, 0x6b); set(7); get(13); get(11); op(0xad, 0x7c); set(13);
        after(0, 1, 2); tee(2); set(9); get(1); i32(131072); op(0x4f, 0x04, EMPTY);             // many: shares of 4096 to 8191 on average, but at most 1024 of them, and with at most 24 bits to go
        const pick = (less) => { set(15); get(8); get(15); get(8); get(15); op(less, 0x1b); set(8); };
        i32(19); get(1); op(0x67, 0x6b); set(8); i32(10); pick(0x48); get(7); i32(24); op(0x6b); pick(0x4a); get(7); pick(0x48); get(7); get(8); op(0x6b); set(7);
        plus(HOWMANY); i32(0); i32(4); get(8); op(0x74, 0xfc, 11, 0); stretch(() => { plus(HOWMANY); get(11); get(7); i32(-1); call(H.sortcount); });
        get(9); set(12); shares(PLACES); each(3, 4, 4, () => { get(3); get(12); op(0x36, 2, 0); get(3); op(0x28, 2, ...uleb(4096)); tee(15); get(10); get(15); get(10); op(0x4b, 0x1b); set(10); after(12, 15, 2); set(12); });
        stretch(() => { plus(PLACES); get(11); get(7); call(H.sortdeal); });
        op(0x05); plus(HOWMANY); get(1); tee(10); op(0x36, 2, 0); get(0); get(9); get(9); get(11); call(H.sortless); op(0x0b);
        get(10); i32(2); op(0x74); call(H.alloc); set(10); get(0); set(12); shares(HOWMANY);
        each(3, 4, 4, () => { get(3); op(0x28, 2, 0); tee(15); op(0x04, EMPTY); get(9); get(15); get(10); plus(COUNTS); get(12); get(13); get(7); call(H.sortshare); after(9, 15, 2); set(9); after(12, 15, 3); set(12); op(0x0b); });
        get(6); gset(G_HEAP); i32(1); break;
      }
      case 'top': gget(G_HEAP); break;            // where the heap ends now
      case 'guard': i32(1); gset(G_D); gget(G_HEAP); gset(G_NEW); gget(G_CLOCK); i32(1); op(0x6a); gset(G_SINCE); break;     // after `enter`: record writes, so JavaScript can undo a call that fails
      case 'chk': {     // (data, count) -> 1 if every float there is a whole number JavaScript keeps exact; they become ints, in place
        locals = [I32, F64];
        get(0); get(1); i32(8); op(0x6c, 0x6a); set(2);
        op(0x02, EMPTY, 0x03, EMPTY);
        get(0); get(2); op(0x4f, 0x0d, 1);
        get(0); op(0x2b, 3, 0); tee(3); get(3); op(0x9d, 0x62);          // not whole (or NaN)
        get(3); op(0x99); op(0x44, ...f64(SAFE), 0x64, 0x72);             // or too big
        op(0x04, EMPTY); i32(0); op(0x0f, 0x0b);
        get(0); get(3); op(0xb0, 0x37, 3, 0);
        get(0); i32(8); op(0x6a); set(0); op(0x0c, 0, 0x0b, 0x0b);
        i32(1); break;
      }
    }
    const groups = [];
    locals.forEach(t => { const g = groups[groups.length - 1]; if (g && g[1] === t) g[0]++; else groups.push([1, t]); });
    return [...vec(groups.map(([n, t]) => [...uleb(n), t])), ...c, 0x0b];
  }

  // ---- 3. the JavaScript side ----
  // The wrapper that replaces a compiled function in the JS output. Arguments that don't have the
  // declared shape (untyped callers can pass anything) go to the JavaScript version.
  function wrapper(f, name) {
    const T = f.wasmTypes;
    const ps = f.params.map((p, i) => `a${i}`);
    const checks = [], pre = [], argv = [], post = [];
    const leafExpr = (v, l) => v + l.path.map(p => '.' + p).join('');
    const scalarCheck = (x, k) => k === 'bool' ? `typeof ${x} === 'boolean'` : k === 'int' ? `Number.isSafeInteger(${x})` : `typeof ${x} === 'number'`;
    const arrays = [], same = (i, j) => V.showType(f.params[i].type) === V.showType(f.params[j].type);
    // Arrays below the top somewhere: every array goes through $wa.put, which knows the ones it has seen.
    const deep = T.deep(f.sig.ret) || f.params.some(p => T.deep(p.type));
    f.params.forEach((p, i) => {
      const a = ps[i], t = p.type;
      if (sc(t)) { checks.push(scalarCheck(a, t.k)); argv.push(a); return; }
      if (T.isText(t)) { checks.push(`typeof ${a} === 'string'`); pre.push(`const p${i} = $wa.text(${a}); if (p${i} < 0) break w;`); argv.push(`p${i}`); return; }
      if (isBytes(t)) { pre.push(`const p${i} = $wa.blob(${a}); if (p${i} < 0) break w;`); argv.push(`p${i}`); return; }
      if (isRef(t)) { checks.push(t.k === 'str' ? `typeof ${a} === 'string'` : `${a} instanceof Map`); argv.push(a); return; }
      if (T.named(t) && T.hasEnum(t)) {   // holds an enum: flattened by a helper that checks the shape too
        pre.push(`const f${i} = []; if (!${flatFn(t, T)}(${a}, f${i})) break w;`); argv.push(`...f${i}`);
        return;
      }
      if (T.isStruct(t)) {
        checks.push(`${a} !== null && typeof ${a} === 'object' && ${a}.$s === ${JSON.stringify(t.name)}`);
        T.leaves(t.name).forEach((l, j) => { const x = leafExpr(a, l); if (l.k === 'arr') { pre.push(`const p${i}_${j} = $wa.put(${x}, ${layoutJS(l.t.of, T)}); if (p${i}_${j} < 0) break w;`); argv.push(`p${i}_${j}`); return; } if (l.k === 'bytes') { pre.push(`const p${i}_${j} = $wa.blob(${x}); if (p${i}_${j} < 0) break w;`); argv.push(`p${i}_${j}`); return; } if (l.k === 'str') { pre.push(`if (typeof ${x} !== 'string') break w; const p${i}_${j} = $wa.text(${x}); if (p${i}_${j} < 0) break w;`); argv.push(`p${i}_${j}`); return; } pre.push(`if (!(${scalarCheck(x, l.k)})) break w;`); argv.push(l.k === 'bool' ? `(${x} ? 1 : 0)` : x); });
        return;
      }
      checks.push(`Array.isArray(${a})`);
      if (deep) { pre.push(`const p${i} = $wa.put(${a}, ${layoutJS(t.of, T)}); if (p${i} < 0) break w;`); argv.push(`p${i}`); return; }
      const twin = arrays.filter(j => same(i, j));   // the same array passed twice is one array in WebAssembly too
      arrays.push(i);
      if (twin.length) pre.push(`let p${i} = ${twin.map(j => `${a} === a${j} ? p${j} : `).join('')}-1; if (p${i} < 0) { p${i} = h; h = $wa.copyIn(${a}, h, ${layoutJS(t.of, T)}); if (h < 0) break w; }`);
      else pre.push(`const p${i} = h; h = $wa.copyIn(${a}, h, ${layoutJS(t.of, T)}); if (h < 0) break w;`);
      argv.push(`p${i}`);
    });
    // one array passed as two types (untyped code can): let JavaScript run that call
    for (let x = 0; x < arrays.length; x++) for (let y = x + 1; y < arrays.length; y++) if (!same(arrays[x], arrays[y])) checks.push(`${ps[arrays[x]]} !== ${ps[arrays[y]]}`);
    // an inout struct that is also inside another argument: JavaScript runs that call
    f.params.forEach((p, i) => {
      if (!p.inout) return;
      f.params.forEach((q, j) => {
        if (j === i) return;
        if (q.inout) T.within(q.type, p.type).forEach(path => { if (j < i || path) checks.push(`${ps[j]}${path} !== ${ps[i]}`); });
        const at = T.sharers(q.type, p.type);
        if (at.length) checks.push(at.length === 1 && q.type.k === 'arr' && at[0] === q.type.of && at[0].name === p.type.name ? `!${ps[j]}.includes(${ps[i]})` : 'false');
      });
    });
    if (deep) post.push(`$wa.back(${!!f.wasmInfo.mutates});`);
    else if (f.wasmInfo.mutates) arrays.forEach(i => post.push(`$wa.copyBack(${ps[i]}, p${i}, ${layoutJS(f.params[i].type.of, T)});`));
    // results: the return value, then inout structs
    const rt = f.sig.ret, rts = T.tys(rt);
    const multi = rts.length + f.params.filter(p => p.inout).reduce((n, p) => n + T.tys(p.type).length, 0) > 1;
    let k = 0;
    const res = (i) => multi ? `r[${i}]` : 'r';
    let ret = 'undefined';
    if (rt.k !== 'void') {
      if (sc(rt)) ret = rt.k === 'bool' ? `${res(k)} !== 0` : res(k);
      else if (T.isText(rt)) ret = `$wa.str(${res(k)})`;
      else if (isRef(rt)) ret = res(k);
      else if (isBytes(rt)) ret = `$wa.raw(${res(k)}, ${!f.params.some((p) => p.inout)})`;
      else if (T.named(rt)) ret = buildVal(rt, T, (j) => res(k + j), 0);
      else if (deep) ret = `$wa.get(${res(k)}, ${layoutJS(rt.of, T)})`;
      else ret = `$wa.arrOut(${res(k)}, [${arrays.map(i => `[p${i}, ${ps[i]}]`).join(', ')}], ${layoutJS(rt.of, T)})`;
      k += rts.length;
    }
    f.params.forEach((p, i) => {
      if (!p.inout) return;
      writeBack(p.type, ps[i], T, (j) => res(k + j), 0, post, true);
      k += T.tys(p.type).length;
    });
    const enter = f.wasmEntry ? 'true' : 'false';
    // Copying arrays in and out can cost more than the call saves (reading one row of a big grid, many
    // times), so a function that takes arrays keeps count and leaves such calls to JavaScript. So does one
    // that wraps round: a hash of 64 bits is past 2^53 nearly every time.
    const metered = f.wasmEntry && !f.wasmAlways && (deep || arrays.length > 0 || !!f.wasmInfo.wraps);
    const t = (k) => metered ? `const t${k} = tm ? $b.now() : 0; ` : '';
    // A function that changes maps runs inside a JavaScript transaction of its own, so a call that
    // bails out (and reruns on JavaScript) or fails leaves the maps as they were.
    const maps = f.wasmInfo && f.wasmInfo.maps;
    const tx = maps ? 'const d0 = $D, m0 = $enter(); ' : '';
    const done = maps ? '$wa.commit(d0); ' : '';
    const undo = maps ? '$wa.rollback(d0, m0); ' : '';
    return `function ${name}(${ps.join(', ')}) {${metered ? ` const me = $wa.meters[${+f.wasmName.slice(1)}] || $wa.newMeter(${+f.wasmName.slice(1)});` : ''}
  w: if (${['$W', enter, ...(metered ? ['(me.skip === 0 || !me.skip--)'] : []), ...(f.wasmInfo.swaps ? ['$wa.held === 0'] : []), ...checks].join(' && ')}) {
    ${metered ? 'const tm = (me.n++ & 7) === 0; ' : ''}${t(0)}${deep ? `$wa.start(${[f.wasmInfo.mutates && T.anyBytes(f) ? 'true' : '']}); ${pre.join(' ')} const h = $wa.h;` : `let h = $wa.base; ${pre.join(' ')}`}
    ${t(1)}${tx}try { $W.enter(h); const r = $W.${f.wasmName}(${argv.join(', ')}); ${t(2)}${done}$wa.stats.calls++; ${post.length || ret.includes('$wa') ? '$wa.view(); ' : ''}${post.join(' ')} ${metered ? 'if (tm) $wa.meter(me, t1 - t0 + $b.now() - t2, t2 - t1); ' : ''}${deep ? `const v = ${ret}; $wa.start(); return v;` : `return ${ret};`} }
    catch ($e) { ${undo}${metered ? 'if (tm) $wa.meter(me, $e === $BAIL ? $b.now() - t0 : t1 - t0, $e === $BAIL ? 0 : $b.now() - t1); ' : ''}if ($e !== $BAIL) throw $e; $wa.stats.bails++; }
  }
  return ${name}$js(${ps.join(', ')});
}`;
  }
  // A JS value of type t from its leaves, leafAt(j0), leafAt(j0 + 1), ...: numbers, structs, enums.
  function buildVal(t, T, leafAt, j0) {
    if (sc(t)) return t.k === 'bool' ? `${leafAt(j0)} !== 0` : leafAt(j0, t.k);
    if (t.k === 'str') return `$wa.str(${leafAt(j0)})`;
    if (t.k === 'bytes') return `$wa.raw(${leafAt(j0)})`;
    if (t.k === 'arr') return `$wa.get(${leafAt(j0)}, ${layoutJS(t.of, T)})`;
    if (t.k === 'struct') {
      let j = j0;
      return `$new({ $s: ${JSON.stringify(t.name)}, ${T.decls.get(t.name).fields.map(fl => { const v = buildVal(fl.type, T, leafAt, j); j += T.flat(fl.type).length; return `${fl.name}: ${v}`; }).join(', ')} })`;
    }
    const en = T.edecls.get(t.name), tag = leafAt(j0, 'int');
    const one = (vi) => {
      const { start, fields } = T.caseRange(t.name, vi); let j = j0 + start;
      return `$new({ $s: ${JSON.stringify(t.name)}, $v: ${JSON.stringify(en.variants[vi].name)}${fields.map(({ f, n }) => { const v = buildVal(f.type, T, leafAt, j); j += n; return `, ${f.name}: ${v}`; }).join('')} })`;
    };
    let out = one(en.variants.length - 1);
    for (let vi = en.variants.length - 2; vi >= 0; vi--) out = `(${tag} === ${vi} ? ${one(vi)} : ${out})`;
    return out;
  }
  // Statements that write leaves back into an existing struct: logged ($setf) for inout, plain for arrays.
  function writeBack(t, obj, T, leafAt, j0, out, logged) {
    let j = j0;
    for (const fl of T.decls.get(t.name).fields) {
      const n = T.flat(fl.type).length;
      if (fl.type.k === 'struct') writeBack(fl.type, `${obj}.${fl.name}`, T, leafAt, j, out, logged);
      else { const v = buildVal(fl.type, T, leafAt, j); out.push(logged ? `$setf(${obj}, ${JSON.stringify(fl.name)}, ${v});` : `${obj}.${fl.name} = ${v};`); }
      j += n;
    }
  }
  // A helper that checks a value's shape and appends its leaves: (v, out) -> false if it doesn't fit.
  function flatFn(t, T) {
    T.layouts = T.layouts || new Map();
    const key = `f_${t.name}`, fn = `$wa.L.${key}`;
    if (T.layouts.has(key)) return fn;
    T.layouts.set(key, '');   // recursion guard; filled below
    const leafCode = (ft, x) => {
      if (sc(ft)) {
        const chk = ft.k === 'bool' ? `typeof ${x} === 'boolean'` : ft.k === 'int' ? `Number.isSafeInteger(${x})` : `typeof ${x} === 'number'`;
        return `if (!(${chk})) return false; o.push(${ft.k === 'bool' ? `${x} ? 1 : 0` : x});`;
      }
      if (ft.k === 'str') return `if (typeof ${x} !== 'string') return false; { const q = $wa.text(${x}); if (q < 0) return false; o.push(q); }`;
      if (ft.k === 'bytes') return `{ const q = $wa.blob(${x}); if (q < 0) return false; o.push(q); }`;
      if (ft.k === 'arr') return `{ const q = $wa.put(${x}, ${layoutJS(ft.of, T)}); if (q < 0) return false; o.push(q); }`;
      return `if (!${flatFn(ft, T)}(${x}, o)) return false;`;
    };
    let body;
    if (t.k === 'struct') body = T.decls.get(t.name).fields.map(fl => leafCode(fl.type, `v.${fl.name}`)).join(' ');
    else {
      const en = T.edecls.get(t.name);
      body = `switch (v.$v) { ${en.variants.map((v, vi) => `case ${JSON.stringify(v.name)}: o.push(${vi}); ${en.variants.map((w, wi) => wi === vi
        ? w.fields.map(fl => leafCode(fl.type, `v.${fl.name}`)).join(' ')
        : (() => { const z = w.fields.flatMap(fl => T.flat(fl.type)).map(() => '0'); return z.length ? `o.push(${z.join(', ')});` : ''; })()).join(' ')} return true;`).join(' ')} } return false;`;
    }
    T.layouts.set(key, `${fn} = (v, o) => { if (v === null || typeof v !== 'object' || v.$s !== ${JSON.stringify(t.name)}) return false; ${body}${t.k === 'struct' ? ' return true;' : ''} };`);
    return fn;
  }
  // A JS object literal for a struct, from its leaves in order.
  function buildJS(name, T, leafAt) {
    let j = 0;
    const build = (nm) => `$new({ $s: ${JSON.stringify(nm)}, ${T.decls.get(nm).fields.map(fl => {
      if (sc(fl.type)) { const v = leafAt(j++, fl.type.k); return `${fl.name}: ${fl.type.k === 'bool' ? `${v} !== 0` : v}`; }
      return `${fl.name}: ${build(fl.type.name)}`;
    }).join(', ')} })`;
    return build(name);
  }
  // Leaf j of an element in memory, read or written by JavaScript.
  const inMem = (j, k) => k === 'int' ? `$geti($wa.I, o + ${j})` : `F[o + ${j}]`;
  const toMem = (j, k, v) => k === 'int' ? `$seti($wa.I, o + ${j}, ${v});` : `F[o + ${j}] = ${v};`;
  // How an element looks in memory, for the copy helpers: {n, k} for numbers, or struct readers/writers.
  function layoutJS(et, T) {
    if (sc(et)) return `$wa.L.${et.k}`;
    if (et.k === 'str') return '$wa.words';
    if (et.k === 'bytes') return '$wa.raws';
    if (T.holdsAddr(et)) {   // F is read again after each put: copying an inner array in can move it
      T.layouts = T.layouts || new Map(); T.deepKeys = T.deepKeys || new Map();
      const ty = V.showType(et); if (T.deepKeys.has(ty)) return T.deepKeys.get(ty);
      const key = `$wa.L.d_${T.deepKeys.size}`; T.deepKeys.set(ty, key);
      const n = T.flat(et).length, set = [];
      if (et.k === 'struct') writeBack(et, 'v', T, inMem, 0, set, false);
      const get = buildVal(et, T, inMem, 0);
      T.layouts.set('d ' + ty, `${key} = { deep: true, n: ${n}, put: ${et.k === 'arr' ? `(o, v) => { const q = $wa.put(v, ${layoutJS(et.of, T)}); if (q < 0) return false; $wa.F[o] = q; return true; }`
        : `(o, v) => { const t = []; if (!${flatFn(et, T)}(v, t)) return false; const F = $wa.F; ${T.flat(et).map((l, i) => toMem(i, l.k, `t[${i}]`)).join(' ')} return true; }`},
  get: (F, o) => ${get}${et.k === 'struct' ? `, set: (v, F, o) => { ${set.join(' ')} }` : ''} };`);
      return key;
    }
    if (T.hasEnum(et)) {
      const key = `$wa.L.e_${et.name}`;
      T.layouts = T.layouts || new Map();
      if (!T.layouts.has('e_' + et.name)) {
        const n = T.flat(et).length, f = flatFn(et, T);
        const set = [];
        if (et.k === 'struct') writeBack(et, 'v', T, inMem, 0, set, false);
        T.layouts.set('e_' + et.name, `${key} = { n: ${n},
  put: (F, o, v) => { const t = []; if (!${f}(v, t)) return false; ${T.flat(et).map((l, i) => toMem(i, l.k, `t[${i}]`)).join(' ')} return true; },
  get: (F, o) => ${buildVal(et, T, inMem, 0)}${et.k === 'struct' ? `,
  set: (v, F, o) => { ${set.join(' ')} }` : ''} };`);
      }
      return key;
    }
    const key = `$wa.L.s_${et.name}`;
    T.layouts = T.layouts || new Map();
    if (!T.layouts.has(et.name)) {
      const ls = T.leaves(et.name);
      const x = (l, v) => v + l.path.map(p => '.' + p).join('');
      const chk = (l, v) => l.k === 'bool' ? `typeof ${x(l, v)} === 'boolean'` : l.k === 'int' ? `Number.isSafeInteger(${x(l, v)})` : `typeof ${x(l, v)} === 'number'`;
      T.layouts.set(et.name, `$wa.L.s_${et.name} = { n: ${ls.length},
  put: (F, o, v) => { if (v === null || typeof v !== 'object' || v.$s !== ${JSON.stringify(et.name)}${ls.map(l => ' || !(' + chk(l, 'v') + ')').join('')}) return false; ${ls.map((l, i) => toMem(i, l.k, l.k === 'bool' ? `${x(l, 'v')} ? 1 : 0` : x(l, 'v'))).join(' ')} return true; },
  get: (F, o) => ${buildJS(et.name, T, inMem)},
  set: (v, F, o) => { ${ls.map((l, i) => `${x(l, 'v')} = ${l.k === 'bool' ? `F[o + ${i}] !== 0` : inMem(i, l.k)};`).join(' ')} } };`);
    }
    return key;
  }

  // JavaScript glue: instantiate once at program start, using the JS backend's own Math.
  const WASM_RUNTIME = `
// An int in memory takes 8 bytes, as two halves here. o counts 8-byte slots. (An address beyond 2 GB is below 0 when it comes from
// WebAssembly, or out of I: \`>>> 0\` puts that right.)
const $geti = (I, o) => I[2 * o + 1] * 4294967296 + (I[2 * o] >>> 0);
const $seti = (I, o, v) => { I[2 * o] = v; I[2 * o + 1] = Math.floor(v / 4294967296); };
const $BAIL = { bail: true };   // an int left the range JavaScript keeps exact: rerun on JS
const $fl = (f) => (...a) => { try { return f(...a); } catch (e) { if (e !== $FAIL) throw e; $wa.bad = 1; return 0; } };
const $far = (v) => typeof v === 'bigint' ? Infinity : v;   // an int that's too large for WebAssembly, which hands the call over when it sees this
// What a module can import. (src/shrink.js leaves out what a program's module doesn't.)
const $imp = { fail: () => { throw $FAIL; }, bail: () => { throw $BAIL; }, fmod: (a, b) => a % b, round: Math.round, sin: $sin, cos: $cos, tan: Math.tan,
    atan2: Math.atan2, pow: Math.pow, exp: Math.exp, log: Math.log, now: $b.now, random: Math.random,
    sconst: (i) => $wa.strs[i], scat: (a, b) => a + b, sfrom_n: (x) => String(x), sfrom_b: (b) => String(b !== 0), sshowf: (x) => $showf(x),
    slen: (s) => s.length, sat: (s, i) => Number.isInteger(i) && i >= 0 && i < s.length ? s[i] : null,
    seq: (a, b) => a === b ? 1 : 0, scmp: (a, b) => a < b ? -1 : a > b ? 1 : 0,
    s_trim: (s) => s.trim(), s_lower: (s) => s.toLowerCase(), s_upper: (s) => s.toUpperCase(), s_replace: $b.replace,
    s_starts: (s, p) => s.startsWith(p) ? 1 : 0, s_ends: (s, p) => s.endsWith(p) ? 1 : 0, s_repeat: $b.repeat, s_char: $b.char,
    s_code: $fl($b.code), s_find: $fl($b.find), s_toint: $fl((s) => $far($b.to_int(s))), s_tofloat: $fl($b.to_float),
    s_slice: (s, a, b) => { try { return $b.slice(s, a, b); } catch (e) { if (e !== $FAIL) throw e; return null; } },
    bad: () => { const b = $wa.bad; $wa.bad = 0; return b; },
    m_new: () => $b.dict(), m_getn: (x, k) => { if (x.has(k)) return $far(x.get(k)); $wa.bad = 1; return 0; },
    m_getb: (x, k) => { if (x.has(k)) return x.get(k) ? 1 : 0; $wa.bad = 1; return 0; }, m_gets: (x, k) => x.has(k) ? x.get(k) : null,
    m_setn: (x, k, v) => $set(x, k, v), m_setb: (x, k, v) => $set(x, k, v !== 0), m_sets: (x, k, v) => $set(x, k, v),
    m_has: (x, k) => x.has(k) ? 1 : 0, m_del: (x, k) => $b.remove(x, k), m_len: (x) => x.size,
    sort: (p, n, k) => { $wa.view(); p >>>= 0; if (k === 2) { $wa.U.subarray(p, p + n).sort(); return; }
      const f = k ? $wa.F.subarray(p / 8, p / 8 + n) : new BigInt64Array($wa.mem.buffer, p, n), z = k && $wa.zeros(p >>> 2, n);
      if (n >= 3000 && !z) $wa.radix(p >>> 2, n, k);                     // comparing takes longer than counting digits from about here
      else if (z & 1) { const z = f.filter((x) => x === 0); f.sort(); f.set(z, f.indexOf(0)); }   // 0.0 and -0.0 are equal, so they keep their order
      else f.sort(); },
    full: (end, made) => $wa.full(end >>> 0, made >>> 0),
    x_str: (x) => $wa.made(String(x)), x_showf: (x) => $wa.made($showf(x)), x_lower: (p) => $wa.made($wa.str(p).toLowerCase()), x_upper: (p) => $wa.made($wa.str(p).toUpperCase()),
    x_replace: (p, a, b) => $wa.made($b.replace($wa.str(p), $wa.str(a), $wa.str(b))), x_char: (n) => $wa.made($b.char(n)),
    x_text: (p, n) => { p >>>= 0; $wa.view(); return $wa.made(new TextDecoder().decode($wa.U.subarray(p, p + n))); },
    x_toint: $fl((p) => $far($b.to_int($wa.str(p)))), x_tofloat: $fl((p) => $b.to_float($wa.str(p))),
    tx_enter: () => $enter(), tx_ok: () => $ok(), tx_undo: (mk) => $undo(mk) };
const $chars = (s, t) => Uint8Array.from(s, (c) => (c = c.charCodeAt(0), t && c < 256 ? t.charCodeAt(c - 32) : c));   // see wasmChars
const $wasmInit = async (bytes, strs, base) => {
  if (typeof WebAssembly === 'undefined') return null;
  $wa.strs = strs || []; if (base) $wa.base = base;
  try { const x = (await WebAssembly.instantiate(bytes, { m: $imp })).instance.exports; $wa.x = x; $wa.mem = x.mem; $wa.view(); return x; } catch (e) { return null; }
};
// Arrays cross into WebAssembly memory as {len, cap, data} + 8 bytes per number, or 1 per bool.
const $wa = { held: 0, base: ${HEAP0}, mem: null, stats: ($host && $host.wasmStats) || { calls: 0, bails: 0 }, buf: null, F: null, I: null, U: null, strs: [], bad: 0,
  // Text in memory (see text.js). words: how a list of it looks there.
  words: { deep: true, n: 1, put: (o, v) => { if (typeof v !== 'string') return false; const p = $wa.text(v); if (p < 0) return false; $wa.F[o] = p; return true; }, get: (F, o) => $wa.str(F[o]) },
  letters: null, units() { const b = this.mem.buffer; if (b !== this.letters?.buffer) this.letters = new Uint16Array(b); return this.letters; },
  write(p, s) { p >>>= 0; const W = this.units(), n = s.length, o = p / 2 + 4; for (let i = 0; i < n; i++) W[o + i] = s.charCodeAt(i); return p; },
  text(s) { const p = this.h, end = p + 8 + 2 * s.length; if (end > 2e9) return -1; this.h = end + 15 & ~15; this.room(this.h); this.I[p / 4] = s.length; this.I[p / 4 + 1] = 0; return this.write(p, s); },   // before a call
  made(s) { return this.write(this.x.tnew(s.length), s); },   // during one
  str(p, known) {
    p >>>= 0; const W = this.units(), n = W[p / 2] + 65536 * W[p / 2 + 1]; if (n >= ${V.wasmText.JOIN}) return this.long(p, known === undefined ? this.known : known);
    const o = p / 2 + 4, end = o + n; if (n > 23) return String.fromCharCode.apply(null, W.subarray(o, end));
    let s = ''; for (let i = o; i < end; i++) s += String.fromCharCode(W[i]); return s;
  },
  // A long one. Many in a list may be the same one, or begin with the same: known are those that have been read, and what those began with, up to
  // four notes back. (0: none yet. null: there's no list.)
  known: null, long(p, known) {
    this.view(); const I = this.I, way = []; let s; if (known === 0) known = this.known = new Map();
    if (known) for (; (s = known.get(p)) === undefined && way.length < 4 && I[p / 4 + 1] === -1; p = I[p / 4 + 2] >>> 0) way.push(p);
    if (s === undefined) { s = this.spell(p); if (known) known.set(p, s); }
    while (way.length) { p = way.pop(); s += this.spell(I[p / 4 + 3] >>> 0); known.set(p, s); }
    return s;
  },
  // Its letters, also if it's a note of its halves. Those stay as they are: tflat could make memory grow, and whoever is copying a list out would
  // be left with a view of nothing.
  spell(p) {
    const I = this.I, n = I[p / 4], first = (q) => (I[q / 4 + 1] < 0 ? I[q / 4 + 2] >>> 0 : q) / 2 + 4; let W = this.letters, o = 0, s = '';
    if (I[p / 4 + 1] !== -1) o = first(p); else {
      const all = new Uint16Array(n), todo = [p, n], copy = (q, to, n) => { const o = first(q); if (n < 32) for (let i = 0; i < n; i++) all[to + i] = W[o + i]; else all.set(W.subarray(o, o + n), to); };
      while (todo.length) {
        let end = todo.pop(), q = todo.pop();      // from its end to its beginning
        for (; I[q / 4 + 1] === -1; q = I[q / 4 + 2] >>> 0) { const r = I[q / 4 + 3] >>> 0, n = I[r / 4]; if (I[r / 4 + 1] === -1) todo.push(r, end); else copy(r, end - n, n); end -= n; }
        copy(q, end - I[q / 4], I[q / 4]);
      }
      W = all;
    }
    for (let i = o; i < o + n; i += 8192) s += String.fromCharCode.apply(null, W.subarray(i, Math.min(o + n, i + 8192)));
    return s;
  },
  // Sorting numbers without comparing them: 11 bits at a time from the lowest, into a copy and back,
  // skipping digits that are the same in every number. Numbers here are pairs of 32-bit halves, starting at I[at].
  zeros: (at, n) => { let r = 0; const I = $wa.I; for (let q = at, e = at + 2 * n; q < e; q += 2) { const h = I[q + 1], u = h & 0x7fffffff; if (h < 0 && u === 0 && I[q] === 0) r |= 1; else if (u > 0x7ff00000 || (u === 0x7ff00000 && I[q] !== 0)) r |= 2; } return r; },   // 1: has -0.0, 2: has NaN
  radix: (at, n, fl) => {
    const c = new Int32Array(6 * 2048), e = at + 2 * n, I = $wa.I;
    for (let q = at; q < e; q += 2) {
      let l = I[q], h = I[q + 1]; if (fl && h < 0) { l = ~l; h = ~h; } else h ^= 0x80000000;   // so that negative ones come first
      c[l & 2047]++; c[2048 + (l >>> 11 & 2047)]++; c[4096 + (l >>> 22)]++; c[6144 + (h & 2047)]++; c[8192 + (h >>> 11 & 2047)]++; c[10240 + (h >>> 22)]++;
    }
    let from = I, a = at, to = new Int32Array(2 * n), b = 0;
    for (let d = 0; d < 6; d++) {
      const g = d * 2048; let t = 0, same = false;
      for (let x = g; x < g + 2048; x++) { const m = c[x]; if (m === n) { same = true; break; } c[x] = t; t += m; }
      if (same) continue;
      $wa.deal(from, a, to, b, n, c, g, d % 3 * 11, d > 2, fl); [from, a, to, b] = [to, b, from, a];
    }
    if (from !== I) I.set(from, at);
  },
  deal: (from, a, to, b, n, c, g, s, top, fl) => {
    for (let q = a, e = a + 2 * n; q < e; q += 2) {
      const l = from[q], h = from[q + 1]; let v = top ? h ^ 0x80000000 : l; if (fl && h < 0) v = top ? ~h : ~l;
      const o = b + 2 * c[g + (v >>> s & 2047)]++; to[o] = l; to[o + 1] = h;
    }
  },
  // Seconds spent copying and working, from one call in 8 (reading the clock costs something too). When
  // copying takes over 4 times as long (compiled code is about that much faster), the next calls run on
  // JavaScript: 64 of them, or 16 for each one tried here if that's more; then another try, then 256, ...
  // The same goes for calls that do next to nothing (under 0.3 microseconds).
  meters: [], newMeter(i) { return this.meters[i] = { n: 0, skip: 0, gap: 64, copy: 0, run: 0 }; },
  meter(m, copy, run) {
    m.copy += copy; m.run += run;
    if ((m.copy > 0.0005 && m.copy > 4 * m.run) || (m.n > 4096 && m.run < m.n * 4e-8)) { m.skip = Math.max(m.gap, 16 * m.n); m.gap = Math.min(m.gap * 4, 2 ** 24); m.n = m.copy = m.run = 0; }
    else if (m.copy + m.run > 0.02) { m.gap = 64; m.n = 0; m.copy /= 2; m.run /= 2; }
  },
  // The undo log is full. Undoing only needs the oldest entry for each place written since the innermost
  // failure context began, so drop the others. If most were repeats, from one stretch of memory, record
  // the rest of that stretch too: then nothing in it needs logging again. Keep at least half the log free.
  // What was made since then needs no undoing: a context inside it noted that, one that has ended.
  seen: new Uint32Array(0),
  full(end, made) {
    this.view(); let I = this.I, F = this.F; const at = I[${LOG_AT / 4}] >>> 0, to = I[${LOG_TO / 4}] >>> 0, from = at + I[${LOG_MARK / 4}];
    let size = 1024; while (size < (end - from) / 8) size *= 2;
    if (this.seen.length < size) this.seen = new Uint32Array(size); else this.seen.fill(0, 0, size);
    const seen = this.seen, find = (a) => { let h = Math.imul(a, 0x9E3779B1) >>> 7 & size - 1; while (seen[h] !== 0 && seen[h] !== a) h = h + 1 & size - 1; return h; };
    let q = from, lo = 2 ** 32, hi = 0, part = false; const need = I[${LOG_NEED / 4}], blocks = new Map(); I[${LOG_NEED / 4}] = 0;
    for (let p = from; p < end; p += 16) {
      const a = I[p / 4] >>> 0;
      if (I[p / 4 + 1] === ${BLOCK}) {   // kept whole, unless the same array was recorded before
        const n = I[p / 4 + 2], all = (n + 15 & ~15) + 32;
        if (a < made && !(blocks.get(a) >= n)) { blocks.set(a, n); if (q !== p) this.U.copyWithin(q, p, p + all); q += all; }
        p += all - 16; continue;
      }
      const h = find(a);
      if (seen[h] === a || a >= made) continue;
      seen[h] = a; if (a < lo) lo = a; if (a > hi) hi = a; if (I[p / 4 + 1] !== 0) part = true;
      if (q !== p) for (let k = 0; k < 4; k++) I[q / 4 + k] = I[p / 4 + k];
      q += 16;
    }
    lo -= lo % 8; hi += 8 - hi % 8;
    const kept = (q - from) / 16, words = (hi - lo) / 8;
    let more = kept * 2 < (end - from) / 16 && words < 8 * kept ? words : 0;   // (if the log lies in that stretch, it's too small for this and moves out of it below)
    // (not if there's a block of a text that grows in it: how much of that is in use may not always be put back, see text.js)
    if (more) for (let a = lo - 8; a < hi; a += 8) if (I[a / 4] === ${V.wasmText.MAGIC[0]} && I[a / 4 + 1] === ${V.wasmText.MAGIC[1]}) { more = 0; break; }
    let room = to - at; while (q - at + more * 16 + need > room / 2) room *= 2;
    if (room > ${LOG_MAX} && more) { more = 0; room = to - at; while (q - at + need > room / 2) room *= 2; }
    if (room > ${LOG_MAX}) throw $BAIL;
    if (room > to - at) {
      const n = this.x.alloc(room) >>> 0; this.view(); I = this.I;
      this.U.copyWithin(n, at, q); I[${LOG_AT / 4}] = n; I[${LOG_TO / 4}] = n + room; q += n - at;
      // Contexts further out may have notes about memory that a loop's rounds gave back since. The log lies there now, so let those write to themselves instead
      const here = (a, size) => a + size > n && a < n + room;
      for (let p = n; p < q; p += 16) {
        const a = I[p / 4] >>> 0, size = I[p / 4 + 2];
        if (I[p / 4 + 1] === ${BLOCK}) { const all = (size + 15 & ~15) + 32; if (here(a, size)) I[p / 4] = I[(p + all) / 4 - 4] = p + 16; if (here(I[p / 4 + 3] >>> 0, 16)) I[p / 4 + 3] = p; p += all - 16; } else if (here(a, 8)) I[p / 4] = p + 8;
      }
    }
    if (more) {   // (undoing runs backwards, so an older entry for part of a word still has the last say)
      for (let a = lo; a < hi; a += 8) if (part || seen[find(a)] !== a) { I[q / 4] = a; I[q / 4 + 1] = 0; I[q / 4 + 2] = I[a / 4]; I[q / 4 + 3] = I[a / 4 + 1]; q += 16; }
      I[${HELD / 4}] = lo; I[${HELD_LEN / 4}] = hi - lo;
    }
    return q;
  },
  commit(d0) { while ($D > d0) $ok(); },   // the call's own transaction, and any a return left open
  rollback(d0, m0) { $back(m0); while ($D > d0) $ok(); $why = null; this.bad = 0; },
  view() { const b = this.mem.buffer; if (b !== this.buf) { this.buf = b; this.F = new Float64Array(b); this.I = new Int32Array(b); this.U = new Uint8Array(b); } },
  room(end) { const have = this.mem.buffer.byteLength; if (end > have) this.mem.grow(Math.ceil((end - have) / 65536)); this.view(); },
  L: { float: { n: 1 }, int: { n: 1, int: true }, bool: { n: 1 / 8, bool: true } },
  copyIn(a, h, L) {
    const n = a.length, data = h + 16, end = data + n * L.n * 8;
    if (end > 2 ** 31) return -1;
    this.room(end);
    const I = this.I, F = this.F, o = data / 8;
    I[h / 4] = n; I[h / 4 + 1] = n; I[h / 4 + 2] = data; I[h / 4 + 3] = 0;
    if (L.put) { for (let i = 0; i < n; i++) if (!L.put(F, o + i * L.n, a[i])) return -1; }
    else if (L.bool) { const U = this.U; for (let i = 0; i < n; i++) { const v = a[i]; if (v === true) U[data + i] = 1; else if (v === false) U[data + i] = 0; else return -1; } }
    else { for (let i = 0; i < n; i++) { const v = a[i]; if (typeof v !== 'number') return -1; F[o + i] = v; } if (L.int && !this.x.chk(data, n)) return -1; }
    return (end + 15) & ~15;
  },
  copyBack(a, p, L) {
    const I = this.I, F = this.F, n = I[p / 4], d = I[p / 4 + 2] >>> 0, o = d / 8;
    if ($D) { if ($logs(a)) $save(a); if (L.set) for (const x of a) $saves(x); }   // structs are written in place
    const keep = Math.min(n, a.length);
    if (L.get) {
      const first = this.known === null, from = L.set ? keep : 0; if (first) this.known = 0;
      try { for (let i = 0; i < from; i++) L.set(a[i], F, o + i * L.n); for (let i = from; i < n; i++) a[i] = L.get(F, o + i * L.n); } finally { if (first) this.known = null; }
    } else if (L.bool) { const U = this.U; for (let i = 0; i < n; i++) a[i] = U[d + i] !== 0; }
    else if (L.int) for (let i = 0; i < n; i++) a[i] = $geti(I, o + i);
    else for (let i = 0; i < n; i++) a[i] = F[o + i];
    a.length = n;
  },
  arrOut(p, args, L) { p >>>= 0; for (const [q, a] of args) if (q === p) return a; return this.build(p, new Array(this.I[p / 4]), L); },
  build(p, a, L) {
    const I = this.I, F = this.F, n = I[p / 4], d = I[p / 4 + 2] >>> 0, o = d / 8, first = this.known === null;
    if (L.get) { if (first) this.known = 0; try { for (let i = 0; i < n; i++) a[i] = L.get(F, o + i * L.n); } finally { if (first) this.known = null; } }
    else if (L.bool) { const U = this.U; for (let i = 0; i < n; i++) a[i] = U[d + i] !== 0; }
    else if (L.int) for (let i = 0; i < n; i++) a[i] = $geti(I, o + i);
    else for (let i = 0; i < n; i++) a[i] = F[o + i];
    return $new(a);
  },
  // Arrays inside structs or other arrays. at: where each array went; from: the array at each place.
  at: new Map(), from: new Map(), list: [], h: 0,
  start(whole) { this.at.clear(); this.from.clear(); this.list.length = 0; this.h = this.base; this.whole = whole; this.owners.clear(); },
  // Bytes: { length, whose they are, where they begin, NOTED }, with the bytes behind it, unless it's a slice of somebody else's. If the call
  // changes something, a slice comes in with those it belongs to. raws: how a list of bytes looks in memory.
  raws: { deep: true, n: 1, put: (o, v) => { const p = $wa.blob(v); if (p < 0) return false; $wa.F[o] = p; return true; }, get: (F, o) => $wa.raw(F[o]) },
  whole: false, owners: new Map(),
  blob(u) {      // copies bytes in: their place, or -1 if they can't
    if (!(u instanceof Uint8Array)) return -1;
    const had = this.at.get(u); if (had !== undefined) return this.list[had + 1];
    const of = this.whole && u.$of, n = u.length, all = of ? this.blob(of) : 0; if (all < 0 || n > 1e9) return -1;
    if (this.whole && !of) {      // JavaScript can have two on the same memory that know nothing of each other
      const b = u.buffer, same = this.owners.get(b), at = u.byteOffset; if (!same) this.owners.set(b, [u]);
      else if (same.some((x) => x.byteOffset < at + n && at < x.byteOffset + x.length)) return -1; else same.push(u);
    }
    const p = this.h, end = p + 16 + (of ? 0 : n); if (end > 2e9) return -1;
    this.room(end); this.h = (end + 15) & ~15; const I = this.I; I[p / 4] = n; I[p / 4 + 1] = of ? all : p; I[p / 4 + 2] = of ? all + 16 + u.byteOffset - of.byteOffset : p + 16; I[p / 4 + 3] = 0;
    if (!of) this.U.set(u, p + 16);
    this.at.set(u, this.list.length); this.list.push(u, p, null); return p;      // (null: bytes, not a list)
  },
  rawBack(u, p) { if (this.I[p / 4 + 1] !== p) return; if ($D && $logs(u)) $save(u); u.set(this.U.subarray(p + 16, p + 16 + u.length)); },
  raw(p, only) {      // copies them out. only: nothing else comes back, so nobody can see what else a slice of new ones belongs to
    p >>>= 0; let u = this.from.get(p); if (u !== undefined) return u;
    const I = this.I, n = I[p / 4], of = I[p / 4 + 1] >>> 0, d = I[p / 4 + 2] >>> 0;
    if (of === p || (only && !this.from.has(of))) u = $new(this.U.slice(d, d + n)); else { const all = this.raw(of); u = all.subarray(d - of - 16, d - of - 16 + n); u.$of = all.$of || all; }
    this.from.set(p, u); return u;
  },
  put(a, L) {   // copies an array in, with all it holds; its place, or -1 if it doesn't have the declared shape
    if (!Array.isArray(a)) return -1;
    const had = this.at.get(a); if (had !== undefined) return this.list[had + 2] === L ? this.list[had + 1] : -1;
    const p = this.h; this.at.set(a, this.list.length); this.list.push(a, p, L);
    if (!L.deep) { const h = this.copyIn(a, p, L); if (h < 0) return -1; this.h = h; return p; }
    const n = a.length, end = p + 16 + n * L.n * 8;
    if (end > 2e9) return -1;
    this.room(end); this.h = (end + 15) & ~15;
    const I = this.I; I[p / 4] = n; I[p / 4 + 1] = n; I[p / 4 + 2] = p + 16; I[p / 4 + 3] = 0;
    for (let i = 0; i < n; i++) if (!L.put(p / 8 + 2 + i * L.n, a[i])) return -1;
    return p;
  },
  back(changed) { const l = this.list; for (let i = 0; i < l.length; i += 3) this.from.set(l[i + 1], l[i]); if (changed) for (let i = 0; i < l.length; i += 3) if (l[i + 2] === null) this.rawBack(l[i], l[i + 1]); else this.copyBack(l[i], l[i + 1], l[i + 2]); },
  get(p, L) { p >>>= 0; let a = this.from.get(p); if (a === undefined) { a = new Array(this.I[p / 4]); this.from.set(p, a); this.build(p, a, L); } return a; } };`;
  const toB64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
  // The same bytes for a file on the web, as a character each: a plain one for the bytes that there are most of, or else the letter
  // 256 further on, which is the same number once it's put in a byte (but takes two). A table says which plain letter stands for
  // another byte than its own, if that's worth its while. Unlike base64 it leaves repeats where zip can find them: a quarter less
  // to download, and to keep.
  const toChars = (u8) => {
    const fits = (b) => b > 31 && b < 127 && b !== 34 && b !== 60 && b !== 92, count = new Array(256).fill(0); for (const b of u8) count[b]++;
    const free = [], as = count.map((_, b) => (fits(b) ? b : b + 256)); for (let b = 32; b < 127; b++) if (fits(b)) free.push(b);
    const common = [...as.keys()].sort((a, b) => count[b] - count[a]).slice(0, free.length), stay = new Set(common), left = free.filter((b) => !stay.has(b)), table = Array.from({ length: 95 }, (_, i) => (fits(i + 32) ? i + 32 : 33));
    const move = common.filter((b) => !fits(b)).sort((a, b) => a - b), saves = move.reduce((a, b, k) => a + count[b] - count[left[k]], 0) > 200; if (saves) move.forEach((b, k) => { as[b] = left[k]; as[left[k]] = left[k] + 256; table[left[k] - 32] = b + 256; });
    let s = ''; for (const b of u8) s += String.fromCharCode(as[b]); return `"${s}"${saves ? `, "${String.fromCharCode(...table)}"` : ''}`;
  };
  const layoutsJS = (T) => T && T.layouts ? [...T.layouts.values()].join('\n') : '';

  V.genWasm = (prog, opts) => { V.takenBack(prog); return V.withMiddles(prog, () => { try { return genWasm(prog, opts); } catch (e) { if (!(e instanceof Gone) || V.sayGone) throw e; return genWasm(prog, { ...opts, handAll: true }); } }); }; V.WASM_RUNTIME = WASM_RUNTIME; V.wasmB64 = toB64; V.wasmChars = toChars; V.wasmType = vt;
  V.wasmWrapper = wrapper; V.wasmLayouts = layoutsJS;
})(globalThis.Sprout = globalThis.Sprout || {});
