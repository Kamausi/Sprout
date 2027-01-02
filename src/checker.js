

// Sprout checker: gradual types + effects.
//  - Types are optional. Annotated code is checked statically; unannotated values are `any`.
//  - Effects (borrowed from Verse): <fails>, <suspends>, <pure>.
//    * Failable expressions (a[i], int `/`, `fail`, calls to <fails> fns) must sit in a failure
//      context (`if`, `try`, `x or y`) or inside a <fails> function.
//    * <suspends> fns (sleep, sync, race) may only be called from <suspends> code, never
//      inside a failure context (rollback can't undo time).
//    * <pure> fns can't do I/O, call impure fns or mutate state they don't own.
//    * `arena { ... }` (opt-in manual memory) can't suspend or spawn: its memory lives until the
//      block ends, so nothing may wait while holding it.
(function (V) {
  const { SproutError } = V;
  const T = (k, extra) => ({ k, ...extra });
  const BYTES = T('bytes'), FILE = T('file'), MAP = T('map'), PTR = T('ptr');
  const ANY = T('any'), INT = T('int'), FLOAT = T('float'), BOOL = T('bool'), STR = T('str'), VOID = T('void');
  const show = (t) => !t ? '?' : t.k === 'arr' ? `[${show(t.of)}]` : t.k === 'struct' || t.k === 'enum' ? V.fullName(t.name)
    : t.k === 'map' && t.of && t.of.k !== 'any' ? `map[${show(t.of)}]`
    : t.k === 'fn' ? `fn(${t.params.map(show).join(', ')})${t.ret && t.ret.k !== 'void' ? ` -> ${show(t.ret)}` : ''}${(t.effects || []).length ? ` <${t.effects.join(', ')}>` : ''}` : t.k;
  const isNum = (t) => t.k === 'int' || t.k === 'float';
  // What a function gives back whose end hasn't been seen yet, such as the one a call is in: whatever its other ends give
  const LATER = T('any', { later: true });
  const KNOWN_EFFECTS = new Set(['fails', 'suspends', 'pure', 'unsafe']);

  // Built-in functions: [param types (null = variadic any), return type, effects]
  const BUILTINS = {
    __proto__: null,        // so that nothing called `toString` is found in here
    print: [null, VOID, ['io']],
    len: [[ANY], INT, ['pure']],
    str: [[ANY], STR, ['pure']],
    int: [[ANY], INT, ['pure']],
    float: [[ANY], FLOAT, ['pure']],
    push: [[ANY, ANY], VOID, ['mut']],
    sort: [[ANY], VOID, ['mut']],                          // in place, smallest first; equal values keep their order
    sleep: [[FLOAT], VOID, ['suspends', 'io']],
    now: [[], FLOAT, ['io']],
    random: [[], FLOAT, ['io']],
    wrap_add: [[INT, INT], INT, ['pure']], wrap_sub: [[INT, INT], INT, ['pure']], wrap_mul: [[INT, INT], INT, ['pure']],   // 64-bit, wrapping: for hashes and the like
    sqrt: [[FLOAT], FLOAT, ['pure']],
    abs: [[FLOAT], FLOAT, ['pure']],
    floor: [[FLOAT], INT, ['pure']],
    round: [[FLOAT], INT, ['pure']],
    sin: [[FLOAT], FLOAT, ['pure']], cos: [[FLOAT], FLOAT, ['pure']], tan: [[FLOAT], FLOAT, ['pure']],
    atan2: [[FLOAT, FLOAT], FLOAT, ['pure']], pow: [[FLOAT, FLOAT], FLOAT, ['pure']],
    exp: [[FLOAT], FLOAT, ['pure']], log: [[FLOAT], FLOAT, ['pure']],
    min: [[FLOAT, FLOAT], FLOAT, ['pure']], max: [[FLOAT, FLOAT], FLOAT, ['pure']],
    // raw bytes + files: the small core that every file-format library builds on
    bytes_of: [[STR], BYTES, ['pure']],
    text: [[BYTES], STR, ['pure']],
    slice: [[ANY, INT, INT], ANY, ['fails', 'pure']],      // zero-copy view for bytes
    read_file: [[STR], BYTES, ['fails', 'io']],
    map_file: [[STR], BYTES, ['fails', 'io']],             // memory-mapped: the OS pages it in, no copy
    write_file: [[STR, ANY], VOID, ['io']],
    exists: [[STR], BOOL, ['io']],
    open: [[STR], FILE, ['fails', 'io']],
    read_chunk: [[FILE, INT], BYTES, ['suspends', 'io']],  // async: big files never block
    close: [[FILE], VOID, ['io']],
    embed: [[STR], STR, ['pure']],                         // compile-time: baked into the program
    embed_bytes: [[STR], BYTES, ['pure']],
    // maps (string keys, any values) and dynamic values, for JSON-like data
    dict: [[], MAP, ['pure']],
    keys: [[MAP], T('arr', { of: STR }), ['pure']],
    values: [[MAP], T('arr', { of: ANY }), ['pure']],
    has: [[MAP, STR], BOOL, ['pure']],
    remove: [[MAP, STR], VOID, ['mut']],
    kind: [[ANY], STR, ['pure']],
    // strings
    split: [[STR, STR], T('arr', { of: STR }), ['pure']],
    join: [[T('arr', { of: ANY }), STR], STR, ['pure']],
    trim: [[STR], STR, ['pure']],
    lower: [[STR], STR, ['pure']],
    upper: [[STR], STR, ['pure']],
    find: [[STR, STR], INT, ['fails', 'pure']],
    replace: [[STR, STR, STR], STR, ['pure']],
    starts_with: [[STR, STR], BOOL, ['pure']],
    ends_with: [[STR, STR], BOOL, ['pure']],
    char: [[INT], STR, ['pure']],
    code: [[STR], INT, ['fails', 'pure']],
    repeat: [[STR, INT], STR, ['pure']],
    to_int: [[STR], INT, ['fails', 'pure']],
    // Python bridge (std/py wraps these): code and values cross as text
    py_exec: [[STR], VOID, ['fails', 'io']],
    py_eval: [[STR, BOOL], STR, ['fails', 'io']],
    py_set: [[STR, STR], VOID, ['fails', 'io']],
    py_error: [[], STR, ['io']],
    to_float: [[STR], FLOAT, ['fails', 'pure']],
    // bytes + arrays
    new_bytes: [[INT], BYTES, ['pure']],
    bytes_from: [[T('arr', { of: INT })], BYTES, ['pure']],
    concat: [[ANY, ANY], ANY, ['pure']],
    array: [[INT, ANY], T('arr', { of: ANY }), ['pure']],
    pop: [[ANY], ANY, ['fails', 'mut']],
    // raw C pointers (native builds): out-params, handles, C strings and buffers
    null_ptr: [[], PTR, ['pure']],
    is_null: [[PTR], BOOL, ['pure']],
    read_ptr: [[BYTES, INT], PTR, ['fails', 'pure']],
    ptr_str: [[PTR], STR, ['unsafe']],
    ptr_bytes: [[PTR, INT], BYTES, ['unsafe']],
    ptr_cell: [[PTR], BYTES, ['pure']],          // an 8-byte buffer holding p, for C's T** params
    read_f32: [[BYTES, INT], FLOAT, ['fails', 'pure']],   // little-endian IEEE floats in binary formats
    read_f64: [[BYTES, INT], FLOAT, ['fails', 'pure']],
    f32_bytes: [[FLOAT], BYTES, ['pure']],
    f64_bytes: [[FLOAT], BYTES, ['pure']],
    read_i32: [[BYTES, INT], INT, ['fails', 'pure']],     // the lowest byte first, as in the floats
    write_f32: [[BYTES, INT, FLOAT], VOID, ['fails', 'mut']],
    write_f64: [[BYTES, INT, FLOAT], VOID, ['fails', 'mut']],
    write_i32: [[BYTES, INT, INT], VOID, ['fails', 'mut']],      // (its lowest 32 bits)
    copy_bytes: [[BYTES, INT, BYTES, INT, INT], VOID, ['fails', 'mut']],      // to where, from which place on, from where, from which place on, how many
  };

  // These write to the bytes that they're handed first, and to nothing else
  const INTO_BYTES = V.INTO_BYTES = new Map([['write_f32', 4], ['write_i32', 4], ['write_f64', 8], ['copy_bytes', 0]]);
  V.FROM_BYTES = new Map([['read_f32', 4], ['read_i32', 4], ['read_f64', 8]]);

  // Is `got` less known than `want` somewhere (an untyped value where a type is wanted)?
  function loose(got, want) {
    if (!want || want.k === 'any' || want.k === 'type' || want.k === 'ptr' || want.k === 'file') return false;
    if (!got || got.k === 'any') return true;
    if (want.k === 'arr' && got.k === 'arr') return loose(got.of, want.of);
    if (want.k === 'map' && got.k === 'map') return !!want.of && want.of.k !== 'any' && loose(got.of || ANY, want.of);
    return false;
  }
  function compatible(want, got) {
    if (!want || !got || want.k === 'any' || got.k === 'any') return true;
    if (want.k === 'float' && got.k === 'int') return true; // numeric widening
    if (want.k !== got.k) return false;
    // a list of ints isn't a list of floats: they're held differently, and both names would share it
    if (want.k === 'arr' || want.k === 'map') { const w = want.of, g = got.of; return compatible(w, g) && !(w && g && w.k === 'float' && g.k === 'int'); }
    if (want.k === 'struct' || want.k === 'enum') return want.name === got.name;
    if (want.k === 'fn') return fnFits(want, got);
    return true;
  }
  // Whoever holds the function calls it as `want` says: with those arguments, and ready for those effects only.
  function fnFits(want, got) {
    if (got.variadic || want.variadic) return true;
    const we = want.effects || [], ge = got.effects || [], known = (t) => t && t.k !== 'any' && t.k !== 'void';
    if (ge.some(x => x !== 'pure' && !we.includes(x)) || (we.includes('pure') && !ge.includes('pure'))) return false;
    if (!want.params || !got.params) return true;
    // no int for a float here: nothing would turn one into the other when it's called
    const same = (a, b) => !known(a) || !known(b) || ((a.k === 'float') === (b.k === 'float') && compatible(a, b));
    if (want.params.length !== got.params.length || !want.params.every((p, i) => same(got.params[i], p))) return false;
    return !known(want.ret) || (!(got.ret && got.ret.k === 'void') && same(want.ret, got.ret));
  }
  // An int where a float is wanted becomes `float(...)` right here, so that no backend has to remember.
  // Lists written out on the spot, `array(n, 0)` and the ends of blocks change inside.
  // [[], []] where a [[int]] belongs is one: lists with nothing in them take the type they're wanted as
  const hollow = (e) => e.kind === 'Array' && e.items.every(hollow);
  const fill = (want, e) => { if (want.k === 'arr' && want.of && want.of.k !== 'any') { e.ty = want; e.items.forEach((x) => fill(want.of, x)); } };
  function widen(want, e) {
    if (!want || !e || !e.ty) return;
    if (e.kind === 'Array' && e.items.length && hollow(e)) { fill(want, e); return; }
    const within = (b) => {      // a block used as a value: its last expression
      const s = b && b.stmts && b.stmts[b.stmts.length - 1];
      if (s && s.kind === 'ExprStmt') { widen(want, s.expr); b.ty = s.expr.ty; }
    };
    const nested = want.k === 'arr' && want.of && e.ty.k === 'arr' && !compatible(want, e.ty);
    if (!nested && !(want.k === 'float' && (e.ty.k === 'int' || (e.ty.k === 'float' && ['If', 'Match'].includes(e.kind))))) return;
    switch (e.kind) {
      case 'If': if (e.else) { within(e.then); within(e.else); e.ty = want; return; } break;
      case 'Try': within(e.body); within(e.else); e.ty = want; return;
      case 'Match': for (const a of e.arms) widen(want, a.body); e.ty = want; return;
      case 'Block': within(e); e.ty = want; return;
      case 'Or': widen(want, e.l); widen(want, e.r); e.ty = nested ? e.l.ty : want; return;
      case 'Array': if (nested) { for (const x of e.items) widen(want.of, x); if (e.items.every((x) => compatible(want.of, x.ty) && !(want.of.k === 'float' && x.ty.k === 'int'))) e.ty = want; return; } break;
      case 'Call': if (nested && e.callee.builtin && e.callee.name === 'array') { widen(want.of, e.args[1]); e.ty = T('arr', { of: e.args[1].ty }); return; } break;
      case 'Num': if (want.k === 'float') { e.value = Number(e.value); e.isFloat = true; delete e.raw; e.ty = FLOAT; return; } break;
      case 'Unary': if (want.k === 'float' && e.op === '-' && e.e.kind === 'Num' && Number(e.e.value) !== 0) { widen(want, e.e); e.ty = FLOAT; return; } break;
    }
    if (nested) return;
    const { line, col, file } = e, inner = Object.assign({}, e);
    for (const k of Object.keys(e)) delete e[k];
    const [ps, r, effects] = BUILTINS.float;
    Object.assign(e, { kind: 'Call', line, col, file, target: 'builtin', fails: inner.fails, ty: FLOAT, args: [inner],
      callee: { kind: 'Ident', name: 'float', builtin: true, line, col, file, ty: T('fn', { params: ps, ret: r, effects, variadic: false }) } });
  }
  const fits = (want, e) => { widen(want, e); return compatible(want, e.ty); };

  function check(prog) {
    const errors = [];
    let curFile = null;
    // Inside a function specialized for a type (src/comptime.js), say which copy the error is in.
    const error = (n, msg, hint) => { const e = new SproutError(ctx && ctx.inst ? `${msg} (in ${ctx.inst})` : msg, n.line, n.col, hint); e.file = curFile; errors.push(e); };
    const structs = new Map(), enums = new Map();
    let fnId = 0;

    class Scope {
      constructor(parent) { this.parent = parent; this.vars = new Map(); }
      get(name) { return this.vars.get(name) || (this.parent && this.parent.get(name)); }
      add(name, rec) { this.vars.set(name, rec); return rec; }
    }

    // ctx: per-function state
    const top = { id: fnId++, effects: new Set(['suspends']), top: true, failDepth: 0, concDepth: 0, retTypes: [], refs: new Set() };
    const roots = [top];
    let ctx = top;

    const resolveType = (t) => {
      if (!t) return null;
      if (t.k === 'struct' && enums.has(t.name)) return T('enum', { name: t.name });
      if (t.k === 'struct' && !structs.has(t.name)) { error(t, `unknown type '${t.name}'`); return ANY; }
      if (t.k === 'arr') return T('arr', { of: resolveType(t.of) });
      if (t.k === 'map' && t.of) return T('map', { of: resolveType(t.of) });
      if (t.k === 'fn') return T('fn', { params: t.params.map(resolveType), ret: resolveType(t.ret), effects: t.effects });
      return t;
    };

    function declareFn(scope, f) {
      for (const e of f.effects) if (!KNOWN_EFFECTS.has(e)) error(f, `unknown effect '<${e}>' (known: fails, suspends, pure, unsafe)`);
      f.params.forEach(p => p.type = resolveType(p.type));
      // no `-> T`: what an earlier pass found the body returns, if there was one (see compile)
      const hint = !f.ret && f.kind === 'Fn' && prog.retHints ? prog.retHints.get(retKey(f)) : null;
      const ret = f.ret ? resolveType(f.ret) : (f.kind === 'Extern' ? VOID : hint ? resolveType(JSON.parse(JSON.stringify(hint))) : ANY);
      for (const p of f.params) if (p.inout && p.type.k !== 'struct') error(p, `'${p.name}': inout only works on structs for now`, f.kind === 'Extern' ? 'C can write into bytes: hand it `new_bytes(8)`, and look at what it wrote with the bin module' : `arrays are already shared, so a function can change them without inout`);
      f.sig = T('fn', { params: f.params.map(p => p.type), inout: f.params.map(p => !!p.inout), ret, effects: f.kind === 'Extern' ? [...f.effects, 'unsafe'] : f.effects });
      f.rec = scope.add(f.name, { name: f.name, type: f.sig, fn: f, mut: false, fnId: -1, kind: f.kind === 'Extern' ? 'extern' : 'fn' });
    }

    function loadModule(scope, imp) {
      if (!imp.module) {
        const off = V.OFFICIAL && Object.prototype.hasOwnProperty.call(V.OFFICIAL, imp.name);
        if (off) error(imp, `'${imp.name}' is one of the packages that come with Sprout, and they aren't allowed here`, 'compile it with `official: true`, as `sprout run` does');
        else error(imp, `no module named '${imp.name}'`, `is ${imp.name}.spr beside this file? A library has to be added to the project first: \`sprout add ${imp.name}\`. What comes with Sprout: ${[...new Set([...Object.keys(V.STDLIB || {}), ...Object.keys(V.OFFICIAL || {})])].join(', ')}`);
        return;
      }
      if (imp.module.loading) { error(imp, `'${imp.name}' imports itself (directly or through other modules)`, 'move the shared part into a third module that both import'); return; }
      if (!imp.module.checked) {
        imp.module.loading = true;
        const ms = new Scope(null);
        const saved = ctx, savedFile = curFile;
        ctx = { id: fnId++, effects: new Set(), top: true, failDepth: 0, concDepth: 0, retTypes: [], refs: new Set() };
        roots.push(ctx); curFile = imp.name;
        hoist(ms, imp.module.body);
        for (const s of imp.module.body) stmt(s, ms);
        ctx = saved; curFile = savedFile;
        for (const r of ms.vars.values()) if (r.fn) r.module = imp.name;
        imp.module.checked = ms; imp.module.loading = false;
      }
      scope.add(imp.name, { name: imp.name, kind: 'module', scope: imp.module.checked, mut: false });
    }

    function fieldNames(fields, of) {
      const seen = new Set();
      for (const f of fields) {
        if (seen.has(f.name)) error(f, `${of} has two fields named '${f.name}'`); seen.add(f.name);
        if (f.name === '__proto__') error(f, `a field can't be named '__proto__'`, 'JavaScript keeps that name for something else');
      }
    }

    function hoist(scope, stmts) {
      // Struct names first: a module's functions specialized for this file's structs (src/comptime.js)
      // are checked with the module, so they must already know them.
      for (const s of stmts) if (s.kind === 'Struct') {
        if (structs.has(s.name) && structs.get(s.name) !== s) error(s, `struct '${s.name}' declared twice`);
        structs.set(s.name, s); fieldNames(s.fields, s.name);
      }
      for (const s of stmts) if (s.kind === 'Enum') {
        if ((enums.has(s.name) && enums.get(s.name) !== s) || structs.has(s.name)) error(s, `type '${s.name}' declared twice`);
        enums.set(s.name, s);
        const seen = new Set();
        for (const v of s.variants) {
          if (seen.has(v.name)) error(v, `${s.name} has two cases named '${v.name}'`);
          seen.add(v.name);
          fieldNames(v.fields, `${s.name}.${v.name}`);
        }
        if (!s.variants.length) error(s, `enum '${s.name}' has no cases`, `list them: \`enum ${s.name} { A, B(x: int) }\``);
      }
      // the types of every module this block brings in, before any module is checked: a module's
      // specialized copies (ecs.put(Vec2, ...)) may use a struct from a module imported after it
      (function types(list, seen) {
        for (const s of list) if (s.kind === 'Import' && s.module && !seen.has(s.module)) {
          seen.add(s.module);
          for (const x of s.module.body) {
            if (x.kind === 'Struct' && !structs.has(x.name)) structs.set(x.name, x);
            if (x.kind === 'Enum' && !enums.has(x.name)) enums.set(x.name, x);
          }
          types(s.module.body, seen);
        }
      })(stmts, new Set());
      for (const s of stmts) if (s.kind === 'Import') loadModule(scope, s);
      for (const s of stmts) if (s.kind === 'Struct') s.fields.forEach(f => f.type = resolveType(f.type));
      for (const s of stmts) if (s.kind === 'Enum') s.variants.forEach(v => v.fields.forEach(f => f.type = resolveType(f.type)));
      for (const s of stmts) if (s.kind === 'Fn' || s.kind === 'Extern') declareFn(scope, s);
    }

    // Effect bookkeeping at a use site
    let failCount = 0, softCount = 0;
    const collectors = [], deferred = [];   // functions called inside an 'or' / 'if' condition, checked at the end   // soft: a checked boundary, which only fails when the program runs
    // Functions are there from the start of a program, the variables of its top level aren't. `order`: how many of those have their
    // value by now (each gets its number, `since`). early: the calls made by the top level itself. Compared at the end of check.
    let order = 0; const early = [];
    function useEffects(n, effects, what, isCall = false) {
      if (ctx.inContract) {
        if (effects.includes('fails')) { error(n, `a contract can't fail, but ${what} can`, `give it a fallback, like \`(xs[0] or 0) > 0\`, or check the length first`); return; }
        if (effects.some(x => ['io', 'mut', 'suspends', 'unsafe'].includes(x)) || (isCall && !effects.includes('pure')))
          { error(n, `a contract must be a pure check, but ${what} isn't pure`, `call only <pure> functions in requires / ensures / invariant / assert`); return; }
      }
      if (effects.includes('fails')) {
        n.fails = true; failCount++;
        if (ctx.failDepth === 0 && !ctx.effects.has('fails'))
          error(n, `${what} can fail, and nothing here handles the failure`,
            `give a fallback with \`... or <default>\`, test it with \`if let v = ...\`, wrap it in \`try { ... } else { ... }\`, or add <fails> to the function so its caller decides`);
      }
      if (effects.includes('suspends')) {
        n.suspends = true;
        if (ctx.arenaDepth > 0) error(n, `${what} waits (suspends) inside an arena`, `an arena's memory lives until the block ends, so other tasks would run while it is held: do the waiting outside the arena`);
        if (!ctx.effects.has('suspends')) error(n, `${what} waits (suspends), but this function isn't allowed to`, `add <suspends> after the function's signature`);
        if (ctx.failDepth > 0) error(n, `${what} waits (suspends) inside a failure context`, `rollback can't undo time: do the waiting first, then test the result`);
      }
      if (effects.includes('unsafe') && !ctx.effects.has('unsafe') && !(ctx.unsafeDepth > 0))
        error(n, `${what} is foreign code (extern), so its safety can't be checked`, `wrap the call: \`unsafe { ... }\`, or mark the function <unsafe>`);
      if (isCall && ctx.effects.has('pure') && !effects.includes('pure'))
        error(n, `a <pure> function can't call ${what}, which isn't pure`, `move the call out to the caller, or remove <pure>`);
    }

    // Contract clauses: bool, pure, can't fail. `result` names the return value in ensures.
    function contract(c, scope) {
      const saved = ctx.inContract; ctx.inContract = true;
      const t = expr(c.expr, scope);
      ctx.inContract = saved;
      if (c.kind === 'decreases') { if (!compatible(INT, t)) error(c, `a decreases clause must be an int, but this is ${show(t)}`, 'give a number that goes down every time, like `decreases hi - lo`'); return; }
      if (!compatible(BOOL, t)) error(c, `a ${c.kind} clause must be true or false, but this is ${show(t)}`);
    }

    function fnBody(f, scope, isLambda) {
      const saved = ctx;
      ctx = { id: fnId++, effects: new Set(f.effects), failDepth: 0, concDepth: 0, retTypes: [], ret: f.ret ? resolveType(f.ret) : null, refs: new Set(), inst: f.inst || (saved && saved.inst), fnNode: f };
      f.calls = new Set(); f.uses = new Set(); f.checksHere = false;
      f.refs = ctx.refs;
      const s = new Scope(scope);
      for (const p of f.params) {
        if (isLambda) p.type = resolveType(p.type);
        if (isLambda && p.inout) error(p, `inout parameters aren't supported on fn(...) values yet`);
        p.rec = s.add(p.name, { name: p.name, type: p.type, mut: !!p.inout, inout: !!p.inout, param: true, fnId: ctx.id });
      }
      for (const c of f.requires || []) contract(c, s);
      for (const c of f.decreases || []) contract(c, s);
      if ((f.decreases || []).length > 1) error(f.decreases[1], 'a function takes one decreases clause');
      if ((f.ensures || []).length) {
        const rs = new Scope(s);
        const rt = ctx.ret || (f.sig && f.sig.ret) || ANY;
        if (rt.k !== 'void') f.resultRec = rs.add('result', { name: 'result', type: rt, mut: false, fnId: ctx.id });
        ctx.inEnsures = true;
        for (const c of f.ensures) contract(c, rs);
        ctx.inEnsures = false;
      }
      const tail = blockExpr(f.body, s);
      const declared = ctx.ret;
      if (declared) {
        if (declared.k !== 'void' && !f.body.stmts.length && declared.k !== 'any') error(f, `'${f.name || 'fn'}' should return ${show(declared)} but its body is empty`);
        else if (declared.k !== 'void' && !endsWithReturn(f.body) && !fits(declared, asTail(f.body, tail)))
          error(f, `'${f.name || 'fn'}' should return ${show(declared)} but its last expression is ${show(tail)}`);
      } else {
        const all = [...ctx.retTypes, tail].filter(t => t.k !== 'void' || ctx.retTypes.length === 0);
        // a function whose returns are all bare `return` returns nothing, also if it ends with a value
        const bare = ctx.retTypes.filter(t => t.k === 'void').length, seen = all.filter(t => !t.later);
        const inferred = bare && bare === ctx.retTypes.length ? VOID
          : !bare && seen.length && seen.every(t => t.k !== 'arr' && show(t) === show(seen[0])) ? seen[0] : ANY;
        f.sig.ret = f.params.every(p => p.type.k !== 'any') ? inferred : ANY;
        if (!isLambda && f.name) (prog.retInferred = prog.retInferred || new Map()).set(retKey(f), f.sig.ret);
      }
      f.bodyChecked = true;
      f.fnId = ctx.id;
      if (isLambda && saved) for (const r of ctx.refs) saved.refs.add(r);   // it isn't called by name, so what it needs is needed here
      ctx = saved;
    }
    const asTail = (b, ty) => { const l = b.stmts[b.stmts.length - 1]; return l && l.kind === 'ExprStmt' && !b.voidTail ? l.expr : { ty }; };
    const endsWithReturn = (b) => { const l = b.stmts[b.stmts.length - 1]; return l && (l.kind === 'Return' || l.kind === 'Fail'); };

    function blockExpr(b, parent) {
      const scope = new Scope(parent);
      b.scope = scope;
      hoist(scope, b.stmts);
      let t = VOID;
      b.stmts.forEach((s, i) => {
        const last = i === b.stmts.length - 1;
        t = stmt(s, scope);
        if (!last || s.kind !== 'ExprStmt') t = last ? VOID : t;
      });
      if (b.voidTail) t = VOID;   // an unrolled loop or a folded if: a statement, not a value
      b.ty = t;
      return t;
    }

    // Structs are values: a field can only change through something that may change.
    function cantChange(rec) {
      if (rec.loopVar) return [`'${rec.name}' is a copy of the element, so it can't be changed`, `write \`for &${rec.name} in ...\` to change the array's elements`];
      if (rec.param) return [`'${rec.name}' is a copy of the caller's value, so it can't be changed`, `mark the parameter \`${rec.name}: inout ${show(rec.type)}\` and pass \`&value\` to change the caller's value`];
      return [`'${rec.name}' can't be changed: it was declared with 'let'`, `declare it with \`var ${rec.name} = ...\` if it needs to change`];
    }
    function checkChangeable(target, n) {
      let x = target;
      while (x.kind === 'Field' && !x.modRec) x = x.obj;
      if (x.kind === 'Index') return true;                   // array elements: arrays are shared
      if (x.kind === 'Ident') { if (x.rec && !x.rec.mut && !x.rec.kind) { error(n, ...cantChange(x.rec)); return false; } return true; }
      if (x.kind === 'Ref') return checkChangeable(x.e, n);
      if (x !== target || x.kind !== 'Ident') { error(n, `this is a temporary value, so changing it has no effect`, `store it in a \`var\` first`); return false; }
      return true;
    }

    function stmt(s, scope) {
      switch (s.kind) {
        case 'Fn': fnBody(s, scope); return VOID;
        case 'Extern': case 'Struct': case 'Import': case 'Enum': return VOID;
        case 'Let': {
          const vt = expr(s.value, scope);
          const want = resolveType(s.type);
          if (want && !fits(want, s.value)) error(s.value, `'${s.name}' is declared ${show(want)} but this is ${show(vt)}`, convHint(want, vt));
          s.rec = scope.add(s.name, { name: s.name, type: want || vt, mut: s.mut, fnId: ctx.id, global: !!ctx.top });
          if (ctx.top) s.rec.since = ++order;
          return VOID;
        }
        case 'Assign': {
          const vt = expr(s.value, scope);
          let tt;
          if (s.target.kind === 'Index') {
            // writing m[k] on a map always succeeds (it inserts); arrays/bytes can still fail out of range
            const ot = expr(s.target.obj, scope); const it = expr(s.target.idx, scope);
            const isMap = ot.k === 'map' || (ot.k === 'any' && it.k === 'str');
            if (!isMap) { if (ot.k !== 'any' && !compatible(INT, it)) error(s.target.idx, `index must be int, got ${show(it)}`); useEffects(s.target, ['fails'], 'writing by index'); }
            tt = ot.k === 'arr' ? ot.of : ot.k === 'bytes' ? INT : ot.k === 'map' && ot.of ? ot.of : ANY;
            s.target.ty = tt;
          } else tt = expr(s.target, scope);
          const root = rootIdent(s.target);
          if (s.target.kind === 'Ident') {
            const rec = s.target.rec;
            if (rec && !rec.mut) error(s, ...cantChange(rec));
          } else if (s.target.kind === 'Field') checkChangeable(s.target, s);
          if (s.op === '=' ? !fits(tt, s.value) : !compatible(tt, vt)) error(s, `can't assign ${show(vt)} to ${show(tt)}`, convHint(tt, vt));
          const outer = !root || !root.rec || root.rec.fnId !== ctx.id;
          if (ctx.effects.has('pure') && outer) error(s, `<pure> function can't mutate state it doesn't own`);
          // Log for rollback if this write could be inside an active transaction
          s.log = outer || ctx.failDepth > 0 || s.target.kind !== 'Ident';
          return VOID;
        }
        case 'Return': {
          if (ctx.top) error(s, `'return' outside a function`);
          if (ctx.concDepth > 0) error(s, `'return' can't jump out of a sync/race/spawn branch`);
          const t = s.value ? expr(s.value, scope) : VOID;
          if (ctx.ret && !(s.value ? fits(ctx.ret, s.value) : compatible(ctx.ret, t))) error(s, `returning ${show(t)} from a function declared -> ${show(ctx.ret)}`, convHint(ctx.ret, t));
          ctx.retTypes.push(t);
          return VOID;
        }
        case 'Fail': useEffects(s, ['fails'], `'fail'`); return VOID;
        case 'Assert': contract(s.clause, scope); return VOID;
        case 'Break': case 'Continue': return VOID;
        case 'While': {
          const c0 = failCount;
          const ct = expr(s.cond, scope);
          if (failCount > c0) error(s.cond, `a while-condition can't fail`, `give it a fallback, like \`while (xs[i] or 0) != 0\`, or test with 'if' inside the loop`);
          if (!compatible(BOOL, ct)) error(s.cond, `while-condition must be bool, got ${show(ct)}`);
          for (const c of s.invariants || []) contract(c, scope);
          for (const c of s.decreases || []) contract(c, scope);
          if ((s.decreases || []).length > 1) error(s.decreases[1], 'a loop takes one decreases clause');
          blockExpr(s.body, scope); return VOID;
        }
        case 'For': {
          const inner = new Scope(scope);
          let et = ANY;
          if (s.iter.kind === 'Range') {
            const a = expr(s.iter.lo, scope), b = expr(s.iter.hi, scope);
            if (!compatible(INT, a) || !compatible(INT, b)) error(s.iter, `range bounds must be int`);
            et = INT;
          } else {
            const it = expr(s.iter, scope);
            if (it.k === 'arr') et = it.of; else if (it.k === 'str') et = STR; else if (it.k === 'bytes') et = INT; else if (it.k === 'map') et = STR;
            else if (it.k !== 'any') error(s.iter, `can't loop over ${show(it)}`);
          }
          if (s.byRef) {
            if (s.iter.kind === 'Range' || !s.iter.ty || s.iter.ty.k !== 'arr' || et.k !== 'struct') error(s, `'for &${s.name}' works on arrays of structs for now`, `loop over indexes to change other elements: \`for i in 0..len(xs) { ... }\``);
          }
          s.rec = inner.add(s.name, { name: s.name, type: et, mut: !!s.byRef, byRef: !!s.byRef, loopVar: true, fnId: ctx.id, global: !!ctx.top });
          for (const c of s.invariants || []) contract(c, inner);
          blockExpr(s.body, inner); return VOID;
        }
        case 'ExprStmt': return expr(s.expr, scope);
      }
      error(s, `unknown statement ${s.kind}`); return VOID;
    }

    const convHint = (want, got) =>
      want.k === 'str' ? 'convert with `str(...)`' : want.k === 'int' && got.k === 'str' ? 'parse it with `int(...)`'
        : want.k === 'int' && got.k === 'float' ? 'round down with `floor(...)`' : want.k === 'float' ? 'convert with `float(...)`'
        : want.k === 'arr' && got.k === 'arr' && want.of && got.of && want.of.k === 'float' && got.of.k === 'int' ? 'a list of ints isn\'t a list of floats: make a new list and `push(list, float(x))` each one' : undefined;
    const retKey = (f) => `${f.file || curFile || ''}:${f.line}:${f.col}:${f.name}`;
    const allNames = (sc) => { const out = []; for (; sc; sc = sc.parent) out.push(...sc.vars.keys()); return out; };
    function closest(name, names) {
      const d = (a, b) => {
        const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
        for (let j = 1; j <= b.length; j++) m[0][j] = j;
        for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
          m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        return m[a.length][b.length];
      };
      let best = null, bd = Infinity;
      for (const n of new Set(names)) { const k = d(name, n); if (k < bd) { bd = k; best = n; } }
      return bd <= Math.max(1, Math.floor(name.length / 3)) ? best : null;
    }
    const rootIdent = (e) => e.kind === 'Ident' ? e : (e.kind === 'Index' || e.kind === 'Field') ? rootIdent(e.obj) : null;

    function inFail(f) { ctx.failDepth++; try { return f(); } finally { ctx.failDepth--; } }
    const anyFails = (...ns) => ns.some(n => n && n.fails);

    function expr(e, scope) { const t = expr_(e, scope); e.ty = t; return t; }

    // Weapon.Idle / Weapon.Firing(0.1, 30): the node becomes an EnumLit { en, tag, idx, args }
    function enumLit(e, en, tag, args, scope) {
      const vi = en.variants.findIndex(v => v.name === tag);
      if (vi < 0) {
        const near = closest(tag, en.variants.map(v => v.name));
        error(e, `${en.name} has no case '${tag}'`, near ? `did you mean \`${en.name}.${near}\`?` : `its cases: ${en.variants.map(v => v.name).join(', ')}`);
        (args || []).forEach(a => expr(a, scope)); return ANY;
      }
      const v = en.variants[vi];
      for (const k of Object.keys(e)) if (!['line', 'col', 'file'].includes(k)) delete e[k];
      Object.assign(e, { kind: 'EnumLit', en: en.name, tag, idx: vi, args: args || [] });
      const ats = e.args.map(a => expr(a, scope));
      e.fails = anyFails(...e.args);
      const sig = v.fields.map(f => `${f.name}: ${show(f.type)}`).join(', ');
      if (args && !v.fields.length) error(e, `${en.name}.${tag} has no fields, so it's written without ()`, `write \`${en.name}.${tag}\``);
      else if (!args && v.fields.length) error(e, `${en.name}.${tag} needs its field${v.fields.length > 1 ? 's' : ''} (${sig})`, `write \`${en.name}.${tag}(${v.fields.map(f => f.name).join(', ')})\``);
      else if (ats.length !== v.fields.length) error(e, `${en.name}.${tag} takes ${v.fields.length} value${v.fields.length === 1 ? '' : 's'} (${sig}), got ${ats.length}`);
      else v.fields.forEach((f, i) => { if (!fits(f.type, e.args[i])) error(e.args[i], `${en.name}.${tag}'s field '${f.name}' wants ${show(f.type)}, got ${show(ats[i])}`, convHint(f.type, ats[i])); });
      return T('enum', { name: en.name });
    }

    // match v { Case(a, b) => ..., Other => ..., _ => ... }
    function matchExpr(e, scope) {
      const st = expr(e.subj, scope);
      let en = null;
      if (st.k === 'enum') en = enums.get(st.name);
      else if (st.k !== 'any') error(e.subj, `match works on enum values, but this is ${show(st)}`, `use if / else for other values, or declare an enum: \`enum Name { A, B(x: int) }\``);
      const seen = new Set(); let wild = null; const ts = [];
      for (const arm of e.arms) {
        const p = arm.pat, inner = new Scope(scope);
        if (p.wild) {
          if (wild) error(p, `this match already has a '_' case`);
          wild = arm;
        } else {
          let pen = en;
          if (p.en) {
            const q = enums.get(p.en);
            if (!q) { error(p, `no enum named '${p.en}'`); pen = null; }
            else if (en && q !== en) { error(p, `this case is from ${p.en}, but the value is ${en.name}`); pen = null; }
            else pen = q;
          } else if (!en && st.k === 'any') { error(p, `this value is untyped, so name its enum: \`SomeEnum.${p.name}\``, `or give the value a type, like \`v: SomeEnum\``); pen = null; }
          if (pen) {
            const vi = pen.variants.findIndex(v => v.name === p.name);
            if (vi < 0) {
              const near = closest(p.name, pen.variants.map(v => v.name));
              error(p, `${pen.name} has no case '${p.name}'`, near ? `did you mean \`${near}\`?` : `its cases: ${pen.variants.map(v => v.name).join(', ')}`);
            } else {
              const v = pen.variants[vi], key = `${pen.name}.${v.name}`;
              if (seen.has(key)) error(p, `${key} is already handled above, so this case never runs`);
              if (wild) error(p, `the '_' case above already handles ${key}, so this case never runs`, `move '_' to the end`);
              seen.add(key);
              p.en = pen.name; p.idx = vi; p.recs = [];
              if (p.binds) {
                if (p.binds.length !== v.fields.length) {
                  const names = v.fields.map(f => f.name).join(', ');
                  error(p, v.fields.length ? `${key} has ${v.fields.length} field${v.fields.length === 1 ? '' : 's'} (${names}), but this case names ${p.binds.length}` : `${key} has no fields to name`,
                    v.fields.length ? `write \`${v.name}(${names})\`, with \`_\` for a field you don't need` : `write just \`${v.name}\``);
                }
                p.binds.forEach((b, i) => {
                  if (b.name === '_' || i >= v.fields.length) { p.recs.push(null); return; }
                  p.recs.push(inner.add(b.name, { name: b.name, type: v.fields[i].type, mut: false, fnId: ctx.id, global: !!ctx.top }));
                });
              }
            }
          }
        }
        ts.push(expr(arm.body, inner));
      }
      if (!wild) {
        if (en) {
          const missing = en.variants.filter(v => !seen.has(`${en.name}.${v.name}`)).map(v => `${en.name}.${v.name}`);
          if (missing.length) error(e, `this match doesn't handle ${missing.length === 1 ? missing[0] : missing.slice(0, -1).join(', ') + ' or ' + missing[missing.length - 1]}`,
            `add a case for ${missing.length === 1 ? 'it' : 'each'}, or \`_ => ...\` for everything else`);
        } else if (st.k === 'any' && e.arms.length) {
          e.mayMiss = true;   // an untyped value can be anything: no case fits -> the match fails
          useEffects(e, ['fails'], `a match on an untyped value with no '_' case`);
        }
      }
      e.fails = e.fails || anyFails(e.subj, ...e.arms.map(a => a.body));
      return either(e, ts, e.arms.map((a) => a.body));
    }
    // A branch that always leaves (its last step is return, break, continue or fail) gives no value, so
    // the others decide what the whole gives.
    const leaves = (b) => {
      const l = b && b.stmts && b.stmts[b.stmts.length - 1];
      if (!l) return false;
      return ['Return', 'Break', 'Continue', 'Fail'].includes(l.kind) || (l.kind === 'ExprStmt' && l.expr.kind === 'If' && !!l.expr.else && leaves(l.expr.then) && leaves(l.expr.else));
    };
    function either(e, all, bodies) {
      const some = all.filter((_, i) => !leaves(bodies[i])), seen = some.filter((t) => !t.later), ts = seen.length ? seen : some.length ? some : all;
      if (!ts.length || ts.some((t) => t.k === 'void')) return VOID;     // one that gives nothing: a statement
      if (ts.every(t => t.k === ts[0].k && (t.k !== 'struct' && t.k !== 'enum' || t.name === ts[0].name))) return ts[0];
      if (ts.every(isNum)) { e.ty = FLOAT; widen(FLOAT, e); return FLOAT; }
      return ANY;
    }
    function expr_(e, scope) {
      switch (e.kind) {
        case 'Num': return e.isFloat ? FLOAT : INT;
        case 'Str': return STR;
        case 'Bool': return BOOL;
        case 'Null': return ANY;
        case 'Ident': {
          const rec = scope.get(e.name);
          if (!rec && e.name === 'PI') { e.constPI = true; return FLOAT; }
          if (!rec && (e.name === 'INT_MIN' || e.name === 'INT_MAX')) { e.constInt = e.name === 'INT_MIN' ? '-9223372036854775808' : '9223372036854775807'; return INT; }
          if (!rec) {
            if (BUILTINS[e.name]) { e.builtin = true; const [ps, r, ef] = BUILTINS[e.name]; return T('fn', { params: ps || [], ret: r, effects: ef, variadic: !ps }); }
            const near = closest(e.name, [...allNames(scope), ...Object.keys(BUILTINS)]);
            error(e, `nothing named '${e.name}' is in scope`, near ? `did you mean \`${near}\`?` : `declare it first with \`let ${e.name} = ...\``); return ANY;
          }
          if (rec.kind === 'module') { error(e, `'${e.name}' is a module; use ${e.name}.<function>`); return ANY; }
          if (rec.fn) ctx.refs.add(rec); else if (rec.since && ctx.fnNode) ctx.fnNode.uses.add(rec);
          e.rec = rec; return rec.type;
        }
        case 'Array': {
          const ts = e.items.map(i => expr(i, scope));
          e.fails = anyFails(...e.items);
          if (!ts.length) return T('arr', { of: ANY });
          const first = ts[0];
          const same = ts.every(t => t.k === first.k);
          const num = ts.every(isNum);
          if (!same && num) e.items.forEach(i => widen(FLOAT, i));
          return T('arr', { of: same ? first : num ? FLOAT : ANY });
        }
        case 'StructLit': {
          const st = structs.get(e.name);
          e.fields.forEach(f => expr(f.value, scope));      // (nothing but `fields` may hold them: what goes through a program would meet them twice)
          e.fails = anyFails(...e.fields.map(f => f.value));
          if (!st) { error(e, `unknown struct '${e.name}'`); return ANY; }
          for (const f of st.fields) {
            const given = e.fields.find(g => g.name === f.name);
            if (!given) error(e, `missing field '${f.name}' in ${e.name}`);
            else if (!fits(f.type, given.value)) error(given.value, `field '${f.name}' wants ${show(f.type)}, got ${show(given.value.ty)}`, convHint(f.type, given.value.ty));
          }
          for (const g of e.fields) if (!st.fields.some(f => f.name === g.name)) error(e, `${e.name} has no field '${g.name}'`);
          e.order = st.fields.map(f => f.name);   // declared order, which printing follows
          return T('struct', { name: e.name });
        }
        case 'Unary': {
          const t = expr(e.e, scope); e.fails = e.e.fails;
          if (e.op === '-') { if (!isNum(t) && t.k !== 'any') error(e, `can't negate ${show(t)}`); return t; }
          if (!compatible(BOOL, t)) error(e, `'!' needs a bool, got ${show(t)}`); return BOOL;
        }
        case 'Bin': {
          const a = expr(e.l, scope), b = expr(e.r, scope);
          e.fails = anyFails(e.l, e.r);
          const op = e.op;
          if (['&&', '||'].includes(op)) {
            if (!compatible(BOOL, a) || !compatible(BOOL, b)) error(e, `'${op}' needs bools`);
            return BOOL;
          }
          if (['==', '!='].includes(op)) {
            if (!compatible(a, b) && !compatible(b, a) && !(a.k === 'fn' && b.k === 'fn'))
              error(e, `can't compare ${show(a)} with ${show(b)}`, e.l.kind === 'Bin' && a.k === 'bool' ? 'comparisons go from left to right: put brackets around the second one' : convHint(a, b));
            return BOOL;
          }
          if (['&', '|', '^', '<<', '>>', '>>>'].includes(op)) {
            if (!compatible(INT, a) || !compatible(INT, b)) error(e, `'${op}' works on ints, not ${show(a)} and ${show(b)}`);
            return a.k === 'any' || b.k === 'any' ? (a.later || b.later ? LATER : ANY) : INT;
          }
          if (['<', '<=', '>', '>='].includes(op)) {
            if (!((isNum(a) && isNum(b)) || (a.k === 'str' && b.k === 'str') || a.k === 'any' || b.k === 'any'))
              error(e, `can't compare ${show(a)} with ${show(b)}`);
            return BOOL;
          }
          if (op === '+' && (a.k === 'str' || b.k === 'str')) return STR;
          if (a.k === 'any' || b.k === 'any') {
            if (op === '/') e.dyndiv = true;
            return (a.later || isNum(a)) && (b.later || isNum(b)) ? LATER : ANY;
          }
          if (!isNum(a) || !isNum(b)) { error(e, `can't apply '${op}' to ${show(a)} and ${show(b)}`); return ANY; }
          const rt = a.k === 'float' || b.k === 'float' ? FLOAT : INT;
          if (rt.k === 'int' && (op === '/' || op === '%')) {
            e.idiv = true;
            const safe = e.r.kind === 'Num' && e.r.value !== 0;
            if (!safe) useEffects(e, ['fails'], `integer '${op}' (divisor might be zero)`);
          }
          return rt;
        }
        case 'Range': error(e, `ranges only make sense in 'for x in a..b'`); return ANY;
        case 'Quant': {
          if (!ctx.inContract) { error(e, `${e.q} only works in contracts`, 'write a loop to compute it, or put it in requires / ensures / invariant / assert'); return BOOL; }
          const a = expr(e.lo, scope), b = expr(e.hi, scope);
          if (!compatible(INT, a) || !compatible(INT, b)) error(e, 'the range bounds must be int');
          const inner = new Scope(scope);
          e.rec = inner.add(e.name, { name: e.name, type: INT, mut: false, loopVar: true, fnId: ctx.id });
          const t = expr(e.body, inner);
          if (!compatible(BOOL, t)) error(e.body, `the condition after ${e.q} must be true or false, but this is ${show(t)}`);
          return BOOL;
        }
        case 'Index': {
          const o = expr(e.obj, scope), i = expr(e.idx, scope);
          if (o.k === 'map') { if (!compatible(STR, i)) error(e.idx, `map keys are str, got ${show(i)}`); }
          else if (o.k !== 'any' && !compatible(INT, i)) error(e.idx, `index must be int, got ${show(i)}`);
          // in a contract, a read must be in bounds: `sprout verify` proves it, and at runtime a
          // read outside the array counts as a broken contract
          if (ctx.inContract) { e.inContract = true; failCount++; } else useEffects(e, ['fails'], `indexing`);
          e.fails = true;
          return o.k === 'arr' ? o.of : o.k === 'str' ? STR : o.k === 'bytes' ? INT : o.k === 'map' ? (o.of || ANY) : (o.k === 'any' ? ANY : (error(e, `can't index ${show(o)}`), ANY));
        }
        case 'Field': {
          if (e.obj.kind === 'Ident') {
            const m = scope.get(e.obj.name);
            if (m && m.kind === 'module') {
              const r = m.scope.vars.get(e.name);
              if (!r || !r.fn) {
                if (r && !r.kind) error(e, `'${e.name}' is a variable of module '${m.name}', and only its functions can be used from outside`, `give the module a function that hands it out, like \`fn the_${e.name}() -> ${show(r.type)} { ${e.name} }\``);
                else { const near = closest(e.name, [...m.scope.vars].filter(([n, x]) => x.fn && !n.startsWith('_')).map(([n]) => n)); error(e, `module '${m.name}' has no function '${e.name}'`, near ? `did you mean \`${m.name}.${near}\`?` : undefined); }
                return ANY;
              }
              if (e.name.startsWith('_')) error(e, `'${m.name}.${e.name}' is private to its module`, `names starting with _ aren't exported`);
              ctx.refs.add(r); e.modRec = r; return r.type;
            }
            if (!m && enums.has(e.obj.name)) return enumLit(e, enums.get(e.obj.name), e.name, null, scope);
          }
          const o = expr(e.obj, scope); e.fails = e.obj.fails;
          if (o.k === 'any') return ANY;
          if (o.k !== 'struct') { error(e, `${show(o)} has no fields`); return ANY; }
          const f = structs.get(o.name).fields.find(f => f.name === e.name);
          if (!f) { error(e, `${o.name} has no field '${e.name}'`); return ANY; }
          return f.type;
        }
        case 'Call': {
          // old(e): e as it was when the function started (ensures only)
          if (e.callee.kind === 'Ident' && e.callee.name === 'old' && !scope.get('old')) {
            if (!ctx.inContract || !ctx.inEnsures) { error(e, 'old(...) only works in ensures', 'use it to compare with the start: `ensures len(xs) == len(old(xs))`'); return ANY; }
            if (e.args.length !== 1) { error(e, 'old(...) takes one expression'); return ANY; }
            e.kind = 'Old'; e.expr = e.args[0];
            const saved = ctx.inEnsures; ctx.inEnsures = false;   // old(old(x)) means nothing
            const t = expr(e.expr, scope); ctx.inEnsures = saved;
            return t;
          }
          if (e.callee.kind === 'Field' && e.callee.obj.kind === 'Ident' && !scope.get(e.callee.obj.name) && enums.has(e.callee.obj.name))
            return enumLit(e, enums.get(e.callee.obj.name), e.callee.name, e.args, scope);
          const ft = expr(e.callee, scope);
          e.args.forEach(a => { if (a.kind === 'Ref') a.isArg = true; });
          const ats = e.args.map(a => expr(a, scope));
          if (ft.k === 'fn' && !ft.variadic) {
            const io = ft.inout || [];
            e.args.forEach((a, i) => {
              if (io[i] && a.kind !== 'Ref') error(a, `argument ${i + 1} is inout, so the call must show it can change`, `pass it as \`&${a.kind === 'Ident' ? a.name : 'value'}\``);
              if (!io[i] && a.kind === 'Ref') error(a, `argument ${i + 1} isn't inout, so it doesn't take '&'`, `remove the '&'`);
            });
          } else e.args.forEach(a => { if (a.kind === 'Ref') error(a, `this function doesn't take inout arguments`, `remove the '&'`); });
          const argFails = anyFails(...e.args);
          if (e.callee.kind === 'Ident' && e.callee.rec && e.callee.rec.kind) e.target = e.callee.rec.kind; // fn | extern
          if (e.callee.builtin) e.target = 'builtin';
          if (e.callee.modRec) e.target = 'fn';
          if (e.callee.builtin && (e.callee.name === 'embed' || e.callee.name === 'embed_bytes')) {
            if (!e.args[0] || e.args[0].kind !== 'Str') error(e, `${e.callee.name} needs a literal path`, `write it as \`${e.callee.name}("assets/file.txt")\`: the file is read when compiling`);
            else if (e.embedded == null) error(e.args[0], `can't embed "${e.args[0].value}": file not found at compile time`, `paths are relative to the source file`);
          }
          if (ft.k === 'any') { e.fails = argFails; return ANY; }
          if (ft.k !== 'fn') { error(e, `${show(ft)} isn't callable`); return ANY; }
          if (!ft.variadic) {
            if (ft.params.length !== ats.length) error(e, `expected ${ft.params.length} argument(s), got ${ats.length}`);
            const whole = e.callee.builtin && (['floor', 'round'].includes(e.callee.name) || (['min', 'max'].includes(e.callee.name) && ats.every(t => t && t.k === 'int')));   // an int stays one
            ft.params.forEach((pt, i) => { if (i < ats.length && !(whole ? compatible(pt, ats[i]) : fits(pt, e.args[i]))) error(e.args[i], `argument ${i + 1} should be ${show(pt)}, but this is ${show(ats[i])}`, convHint(pt, ats[i])); });
          }
          const name = e.callee.kind === 'Ident' ? `'${e.callee.name}'` : 'this call';
          // Checked boundary: untyped values passed to a typed function are checked when the call runs.
          // A mismatch is an ordinary failure (or / try / if catch it), so typed code can trust its inputs.
          const callee = e.callee.rec || e.callee.modRec;
          if (e.target === 'fn' && callee && callee.fn && callee.fn.kind === 'Fn' && !ft.variadic) {
            const io = ft.inout || [];
            const checks = [];
            ft.params.forEach((pt, i) => { if (i < ats.length && !io[i] && loose(ats[i], pt)) checks.push({ i, t: pt, name: callee.fn.params[i] && callee.fn.params[i].name }); });
            if (checks.length) { e.checks = checks; e.checkFn = callee.fn.name; e.fails = true; softCount++; if (ctx.fnNode) ctx.fnNode.checksHere = true; }
          }
          // a call to a function whose body (and so its result type) comes later: compile will run again
          const later = callee && callee.fn && callee.fn.kind === 'Fn' && !callee.fn.ret && !callee.fn.bodyChecked && (!ft.ret || ft.ret.k === 'any') && callee.fn.params.every(p => p.type && p.type.k !== 'any');
          if (later) prog.retPending = true;
          // who calls whom, so an 'or' or an 'if' around an untyped function's call knows it can fail there
          if (callee && callee.fn && callee.fn.kind === 'Fn') { if (ctx.fnNode) ctx.fnNode.calls.add(callee.fn); else if (ctx.top) early.push({ e, fn: callee.fn, at: order, file: curFile }); for (const c of collectors) c.add(callee.fn); }
          useEffects(e, ft.effects || [], name, true);
          e.fails = e.fails || argFails;
          if (e.callee.builtin && e.callee.name === 'push' && ats[0] && ats[0].k === 'arr' && !fits(ats[0].of, e.args[1]))
            error(e, `can't push ${show(ats[1])} onto ${show(ats[0])}`);
          if (e.callee.builtin && (e.callee.name === 'slice' || e.callee.name === 'concat')) {
            const bare = (t) => !!t && t.k === 'arr' && (!t.of || t.of.k === 'any');      // [] says nothing about what's in it: the other one may
            return e.callee.name === 'concat' && bare(ats[0]) && ats[1] && ats[1].k === 'arr' ? ats[1] : ats[0] || ANY;
          }
          if (e.callee.builtin && (e.callee.name === 'min' || e.callee.name === 'max') && ats.every(t => t && t.k === 'int')) return INT;
          if (e.callee.builtin && e.callee.name === 'array' && ats[1]) return T('arr', { of: ats[1] });
          if (e.callee.builtin && e.callee.name === 'sort' && ats[0] && ats[0].k !== 'any' && !(ats[0].k === 'arr' && ['int', 'float', 'str', 'bool', 'any'].includes(ats[0].of.k)))
            error(e.args[0], `sort takes an array of int, float, str or bool, got ${show(ats[0])}`, 'to order structs, sort an array of their keys or indexes');
          if (e.callee.builtin && e.callee.name === 'pop' && ats[0] && ats[0].k === 'arr') return ats[0].of;
          if (e.callee.builtin && e.callee.name === 'values' && ats[0] && ats[0].k === 'map' && ats[0].of) return T('arr', { of: ats[0].of });
          return later && !prog.retHints ? LATER : ft.ret || ANY;
        }
        case 'Ref': {
          if (!e.isArg) error(e, `'&' only marks an argument passed to an inout parameter`);
          const t2 = expr(e.e, scope); e.fails = e.e.fails;
          const ok = ['Ident', 'Field', 'Index'].includes(e.e.kind);
          if (!ok) error(e, `'&' needs a variable, field or element to pass`);
          else checkChangeable(e.e.kind === 'Ident' ? { kind: 'Field', obj: e.e } : e.e, e);
          return t2;
        }
        case 'Lambda': {
          e.sig = T('fn', { params: e.params.map(p => resolveType(p.type)), ret: e.ret ? resolveType(e.ret) : ANY, effects: e.effects });
          fnBody(e, scope, true);
          return e.sig;
        }
        case 'Block': { const t = blockExpr(e, scope); return t; }
        case 'EnumLit': return enumLit(e, enums.get(e.en), e.tag, e.args, scope);
        case 'Match': return matchExpr(e, scope);
        case 'If': {
          // The condition is a failure context: if anything in it fails, take the else branch
          // and roll back whatever the condition changed.
          const inner = new Scope(scope);
          const c0 = failCount, s0 = softCount;
          const calls = new Set(); collectors.push(calls);
          let ct; try { ct = inFail(() => expr(e.cond, scope)); } finally { collectors.pop(); }
          e.condFails = failCount > c0 || softCount > s0;
          if (!e.condFails && calls.size) deferred.push({ kind: 'if', e, calls });
          if (e.bind) e.rec = inner.add(e.bind, { name: e.bind, type: ct, mut: false, fnId: ctx.id });
          else if (!compatible(BOOL, ct)) error(e.cond, `if-condition must be bool (or use 'if let x = ...'), got ${show(ct)}`);
          const a = blockExpr(e.then, inner);
          const b = e.else ? blockExpr(e.else, scope) : VOID;
          e.fails = (e.then.fails) || (e.else && e.else.fails);
          if (!e.else) return VOID;
          return either(e, [a, b], [e.then, e.else]);
        }
        case 'Try': {
          const a = inFail(() => blockExpr(e.body, scope));
          const b = blockExpr(e.else, scope);
          return either(e, [a, b], [e.body, e.else]);
        }
        case 'Or': {
          const c0 = failCount, s0 = softCount;
          const calls = new Set(); collectors.push(calls);
          let a; try { a = inFail(() => expr(e.l, scope)); } finally { collectors.pop(); }
          const leftFails = failCount > c0 || softCount > s0;
          failCount = c0; // handled here: doesn't leak into an enclosing while-condition
          const b = expr(e.r, scope);
          if (!leftFails) { if (calls.size) deferred.push({ kind: 'or', e, calls }); else error(e, `left side of 'or' can never fail, so the fallback is dead code`); }
          e.fails = e.r.fails;
          if (!compatible(a, b) && !compatible(b, a)) error(e, `'or' branches disagree: ${show(a)} vs ${show(b)}`);
          if (a.k === 'int' && b.k === 'float') { widen(b, e.l); return b; }
          widen(a, e.r);
          return a.later ? b : b.later ? a : a.k === 'any' || b.k === 'any' ? ANY : a;
        }
        case 'Sync': case 'Race': {
          const what = e.kind === 'Sync' ? `'sync'` : `'race'`;
          useEffects(e, ['suspends'], what);
          ctx.concDepth++;
          const ts = e.branches.map(b => { const bs = new Scope(scope); return stmt(b, bs); });
          ctx.concDepth--;
          if (e.kind === 'Sync') return T('arr', { of: ts.every(t => t.k === (ts[0] || ANY).k) && ts.length ? ts[0] : ANY });
          return ts.every(t => t.k === (ts[0] || ANY).k) && ts.length ? ts[0] : ANY;
        }
        case 'Unsafe': {
          ctx.unsafeDepth = (ctx.unsafeDepth || 0) + 1;
          try { return blockExpr(e.body, scope); } finally { ctx.unsafeDepth--; }
        }
        case 'Arena': {
          // Opt-in manual memory for hot code. Same meaning on both backends; on native, the
          // structs and strings made inside are freed all at once when the block ends.
          ctx.arenaDepth = (ctx.arenaDepth || 0) + 1;
          try { const t = blockExpr(e.body, scope); e.ty = t; return t; } finally { ctx.arenaDepth--; }
        }
        case 'Spawn': {
          if (ctx.arenaDepth > 0) error(e, `'spawn' inside an arena`, `spawned work can outlive the arena's memory: start it outside the arena`);
          const saved = ctx.effects; ctx.effects = new Set([...saved, 'suspends']);
          ctx.concDepth++; blockExpr(e.body, scope); ctx.concDepth--;
          ctx.effects = saved; return VOID;
        }
      }
      error(e, `unknown expression ${e.kind}`); return ANY;
    }

    const global = new Scope(null);
    prog.scope = global;
    hoist(global, prog.body);
    for (const s of prog.body) stmt(s, global);
    prog.structs = structs; prog.enums = enums;
    // A function that checks a boundary, or calls one that does, can fail when it runs.
    const soft = new Set();
    const allFns = new Set(); for (const d of deferred) for (const f of d.calls) allFns.add(f);
    const isSoft = (f, seen = new Set()) => { if (soft.has(f)) return true; if (seen.has(f)) return false; seen.add(f); if (f.checksHere || [...(f.calls || [])].some(g => isSoft(g, seen))) { soft.add(f); return true; } return false; };
    for (const d of deferred) {
      const can = [...d.calls].some(f => isSoft(f));
      if (d.kind === 'or' && !can) { const e = d.e; const err = new SproutError(`left side of 'or' can never fail, so the fallback is dead code`, e.line, e.col); err.file = e.file || null; errors.push(err); }
      if (d.kind === 'if' && can) d.e.condFails = true;
    }
    // Does a function that the top level calls use a variable, itself or through what it calls, that gets its value later?
    const latest = new Map();
    for (const c of early) {
      if (!latest.has(c.fn)) { const seen = new Set(), stack = [c.fn]; let r = null; while (stack.length) { const f = stack.pop(); if (seen.has(f)) continue; seen.add(f); for (const u of f.uses || []) if (!r || u.since > r.since) r = u; stack.push(...(f.calls || [])); } latest.set(c.fn, r); }
      const r = latest.get(c.fn); if (!r || r.since <= c.at) continue;
      const err = new SproutError(`'${c.fn.name}' uses '${r.name}', which has no value yet at this point`, c.e.line, c.e.col, `call it after \`${r.mut ? 'var' : 'let'} ${r.name} = ...\``); err.file = c.file; errors.push(err);
    }
    // Tree-shaking: walk the call graph from top-level code; unreachable module fns are dropped.
    const seen = new Set(), stack = roots.flatMap(r => [...r.refs]);
    // Embedded (Sprout.load): the host may call any top-level function, so each one is a root too.
    if (prog.exportFns) for (const s of prog.body) if (s.kind === 'Fn' && s.rec) stack.push(s.rec);
    while (stack.length) { const r = stack.pop(); if (seen.has(r)) continue; seen.add(r); r.reachable = true; if (r.fn && r.fn.refs) stack.push(...r.fn.refs); }
    return errors;
  }

  // ---- value semantics for structs, shared by both backends ----
  // A struct (or an untyped value that may hold one) is copied when it's stored somewhere,
  // unless the expression already made a new value nobody else can see.
  const FRESH = new Set(['StructLit', 'Call', 'Num', 'Str', 'Bool', 'Null', 'Array', 'Lambda', 'Bin', 'Unary']);
  const mayHoldStruct = (t) => !!t && (t.k === 'struct' || t.k === 'any');
  V.needsCopy = (e) => !!e && mayHoldStruct(e.ty) && !FRESH.has(e.kind);
  // A returned plain local (let/var) is already this function's own copy.
  V.needsCopyOnReturn = (e) => V.needsCopy(e) && !(e.kind === 'Ident' && e.rec && !e.rec.param && !e.rec.loopVar && !e.rec.global && !e.rec.byRef && !e.rec.kind);
  V.mayHoldStruct = mayHoldStruct;
  // Could there be a float in a value of this type? A struct or an enum is what's in it, and with a NaN in it, it isn't even equal to
  // itself. (A list or a map is the thing itself: always equal to itself, whatever it holds. deep: look in those too.)
  V.holdsFloat = (t, structs, enums, deep, seen = new Set()) => {
    if (!t || t.k === 'any' || t.k === 'float') return true; if (t.k === 'arr' || t.k === 'map') return !!deep && V.holdsFloat(t.of, structs, enums, deep, seen);
    const d = t.k === 'struct' ? structs.get(t.name) : t.k === 'enum' ? enums.get(t.name) : null; if (!d || seen.has(t.name)) return false; seen.add(t.name);
    return (d.fields || d.variants.flatMap((v) => v.fields)).some((f) => V.holdsFloat(f.type, structs, enums, deep, seen));
  };
  // Could running this code change a struct in place (so a value we merely alias would change)?
  V.mayMutate = (node) => {
    let hit = false;
    (function walk(n) {
      if (hit || !n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === 'Assign' && (n.target.kind !== 'Ident' || (n.target.rec && (n.target.rec.inout || n.target.rec.byRef)))) { hit = true; return; }
      if (n.kind === 'Ref') { hit = true; return; }
      if (n.kind === 'Call') {
        const c = n.callee;
        if (c.builtin) { if (['push', 'pop', 'remove', 'sort'].includes(c.name)) { hit = true; return; } }
        else if (!((c.ty && c.ty.effects) || []).includes('pure')) { hit = true; return; }
      }
      for (const k in n) if (!['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn'].includes(k)) walk(n[k]);
    })(node);
    return hit;
  };
  // The same question for a value of one type: could running this code write to a field of such a struct,
  // or of one stored inside it? Follows the calls it makes; code it can't see counts as writing to all.
  // (Lists inside a struct are shared by its copies anyway, so writes to those don't matter here.)
  // Putting a new struct in the place of another counts too, and so does taking one off a list: a function that
  // runs as WebAssembly fills in the struct that JavaScript has there. `puts` holds the types of those, `fields` the fields that get
  // another value (`Point.x`), and `vars` the variables that do.
  const written = new WeakMap(), HIDDEN = new Set(['Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Unsafe']), AROUND = new Set(['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'stuck']);
  // What's found out about a piece of the tree by itself, without the functions it calls: that's looked at once, however many ask. The backends put other code in
  // some places for a while (V.withInline and the like), and then it has to be looked at anew: whoever does that says so (V.treeChanged).
  let facts = new Map(); V.treeChanged = () => { facts = new Map(); };
  V.ofPiece = (what, node, look) => { let m = facts.get(what); if (!m) facts.set(what, m = new WeakMap()); if (!m.has(node)) m.set(node, look(node)); return m.get(node); };
  // ... null: anything may change
  function writesHere(node) {
    const out = { structs: new Set(), puts: new Set(), fields: new Set(), vars: new Set(), calls: new Set() }; let all = false;
    const hits = (t, put) => { if (!t || t.k === 'any') all = true; else if (t.k === 'struct') { out.structs.add(t.name); if (put) out.puts.add(t.name); } };
    const walk = (n) => {
      if (all || !n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (HIDDEN.has(n.kind)) { all = true; return; }
      if (n.kind === 'Assign') {
        const g = n.target;
        if (g.kind === 'Ident') { hits(g.rec && g.rec.type, true); out.vars.add(g.rec); } else { hits(g.obj && g.obj.ty); if (g.kind === 'Field' && g.obj.ty) out.fields.add(`${g.obj.ty.name}.${g.name}`); hits(g.ty, true); }
      } else if (n.kind === 'Call') {
        const c = n.callee, r = c.kind === 'Ident' ? c.rec : c.modRec;
        if (((c.ty && c.ty.effects) || []).includes('suspends')) all = true;
        else if (c.builtin) { if (c.name === 'pop') { const l = n.args[0] && n.args[0].ty; hits(l && (l.k === 'any' ? l : l.of), true); } }
        else {
          if (!r || r.kind !== 'fn' || !r.fn || !r.fn.body) all = true; else out.calls.add(r.fn);
        }
      }
      for (const k in n) if (!AROUND.has(k)) walk(n[k]);
    };
    walk(node); return all ? null : out;
  }
  function structsWritten(node) {
    if (written.has(node)) return written.get(node);
    let out = new Set(); const seen = new Set(), todo = [node]; out.puts = new Set(); out.fields = new Set(); out.vars = new Set();
    while (todo.length && out) {
      const w = V.ofPiece('writes', todo.pop(), writesHere); if (!w) { out = null; break; }
      for (const t of w.structs) out.add(t); for (const k of ['puts', 'fields', 'vars']) for (const x of w[k]) out[k].add(x); for (const g of w.calls) if (!seen.has(g)) { seen.add(g); todo.push(g.body); }
    }
    written.set(node, out); return out;
  }
  V.structsWritten = structsWritten;
  V.mayChange = (node, type, structs) => {
    if (!mayHoldStruct(type)) return false;
    const w = structsWritten(node);
    if (!w || type.k === 'any') return !w || w.size > 0;
    const inside = (t, hit, seen = new Set()) => {       // is it a struct that `hit` says yes to, or does it have one in it?
      if (!t || t.k === 'any') return w.size > 0;
      if (t.k !== 'struct' || seen.has(t.name)) return false;
      seen.add(t.name);
      const st = structs.get(t.name);
      return hit(t.name) || !st || st.fields.some(f => inside(f.type, hit, seen));
    };
    return inside(type, (name) => w.has(name)) || [...w.puts].some((name) => inside({ k: 'struct', name }, (x) => x === type.name));
  };
  // Values are worked out from left to right, and a struct is what it is at that moment: f(p, change(&p)) hands over p as it
  // was. For each of these values: is it a struct that somebody else has, which the code of a later one may change? (`&p` isn't a
  // value: the function finds p as the later ones left it.)
  V.changedLater = (nodes, structs) => nodes.map((a, i) => i < nodes.length - 1 && a.kind !== 'Ref' && V.needsCopy(a) && nodes.slice(i + 1).some((b) => V.mayChange(b, a.ty, structs || new Map())));
  // ---- loops that can never end ----
  // For a `while` loop: the outer variables that decide what a round does and whether another one
  // follows. If a whole round leaves every one of them as it was, the next round must be identical,
  // and so on forever; the backends compare them each round and stop the program then. Returns a
  // list of variable records, or null when no check is needed (the loop has a decreases clause, is
  // endless on purpose, or visibly steps every round) or when we can't be sure. Being sure matters
  // more than catching everything: a loop that would have ended must never be stopped.
  const SCALAR_KINDS = new Set(['int', 'float', 'bool']);
  // (structs: prog.structs. A field that nothing in the loop writes to is no variable: src/fields.js.)
  function stuckVars(s, structs = new Map()) {
    if (s.stuck !== undefined) return s.stuck;
    return (s.stuck = findStuck(s, structs));
  }
  function findStuck(s, structs) {
    if ((s.decreases || []).length) return null;
    const deps = new Map(), inner = new Set(), slice = new Set(), GIVE_UP = {};
    let readsContents = false, readsLength = false, writesContents = false, writesLength = false, exits = false, continues = false;
    const assigned = (rec, reads) => { if (!deps.has(rec)) deps.set(rec, []); deps.get(rec).push(reads); };
    // Walk an expression. reads: collects the variables its value depends on. Whatever can change the
    // path taken (conditions, anything that can fail) also goes straight into the slice.
    const steer = (e) => { const r = new Set(); ex(e, r); r.forEach((x) => slice.add(x)); };
    function ex(e, reads) {
      if (!e) return;
      switch (e.kind) {
        case 'Num': case 'Bool': case 'Str': case 'Null': return;
        case 'Ident': if (!e.rec) throw GIVE_UP; reads.add(e.rec); return;
        case 'Unary': ex(e.e, reads); return;
        case 'Bin':
          if (e.op === '&&' || e.op === '||') steer(e.l);
          if (e.op === '/' || e.op === '%') steer(e.r);      // can fail
          ex(e.l, reads); ex(e.r, reads); return;
        case 'Index': steer(e.obj); steer(e.idx); readsLength = true; reads.add(CONTENTS); return;
        case 'Field': { const p = V.placeOf(e); if (p && p.path.length && !inner.has(p.rec) && V.staysSame(p, s, structs)) return; ex(e.obj, reads); reads.add(CONTENTS); return; }
        case 'Array': e.items.forEach((x) => ex(x, reads)); return;
        case 'Or': steer(e.l); ex(e.l, reads); ex(e.r, reads); return;
        case 'If': steer(e.cond); if (e.bind || e.rec || e.name) throw GIVE_UP; blk(e.then, reads); blk(e.else, reads); return;
        case 'Try': blk(e.body, reads); blk(e.else, reads); return;
        case 'Block': blk(e, reads); return;
        case 'Call': {
          const c = e.callee, b = c && c.kind === 'Ident' && c.builtin && Object.hasOwn(BUILTINS, c.name) ? BUILTINS[c.name] : null;
          if (!b) throw GIVE_UP;
          const fx = b[2] || [];
          if (c.name === 'print') { e.args.forEach((x) => ex(x, new Set())); return; }
          if (c.name === 'len') { ex(e.args[0], reads); readsLength = true; return; }
          if (c.name === 'push' || c.name === 'pop') { writesLength = writesContents = true; e.args.forEach((x) => { steer(x); ex(x, reads); }); readsLength = true; reads.add(CONTENTS); return; }
          if (INTO_BYTES.has(c.name)) writesContents = true; else if (!fx.includes('pure')) throw GIVE_UP;
          e.args.forEach((x) => { if (fx.includes('fails')) steer(x); ex(x, reads); });
          if (e.args.some((x) => !x.ty || !SCALAR_KINDS.has(x.ty.k))) { reads.add(CONTENTS); readsLength = true; }
          return;
        }
        default: throw GIVE_UP;
      }
    }
    function blk(b, reads) {
      if (!b) return;
      if (b.kind !== 'Block' || !b.stmts) { ex(b, reads); return; }
      b.stmts.forEach((x) => st(x, reads));
    }
    function st(x, reads) {
      switch (x.kind) {
        case 'Let': { if (!x.rec) throw GIVE_UP; const r = new Set(); ex(x.value, r); inner.add(x.rec); assigned(x.rec, r); return; }
        case 'Assign': {
          const r = new Set(); ex(x.value, r);
          const g = x.target;
          if (g.kind === 'Ident' && g.rec) { if (x.op !== '=') r.add(g.rec); assigned(g.rec, r); return; }
          if (g.kind === 'Index') { steer(g.obj); steer(g.idx); readsLength = writesContents = true; if (!g.obj.ty || g.obj.ty.k === 'map' || g.obj.ty.k === 'any') writesLength = true; return; }
          if (g.kind === 'Field') { steer(g.obj); writesContents = true; return; }
          throw GIVE_UP;
        }
        case 'Return': ex(x.value, new Set()); exits = true; return;
        case 'Fail': exits = true; return;
        case 'Break': exits = true; return;
        case 'Continue': continues = true; return;
        case 'Assert': steer(x.clause.expr); exits = true; return;
        case 'While': steer(x.cond); (x.invariants || []).concat(x.decreases || []).forEach((c) => steer(c.expr)); blk(x.body, new Set()); return;
        case 'For':
          inner.add(x.rec);
          if (x.iter.kind === 'Range') { steer(x.iter.lo); steer(x.iter.hi); const r = new Set(); ex(x.iter.lo, r); assigned(x.rec, r); }
          else { if (x.byRef) throw GIVE_UP; steer(x.iter); readsLength = true; assigned(x.rec, new Set([CONTENTS])); }
          (x.invariants || []).forEach((c) => steer(c.expr));
          blk(x.body, new Set()); return;
        case 'ExprStmt': ex(x.expr, reads); return;
        default: throw GIVE_UP;
      }
    }
    try {
      steer(s.cond); (s.invariants || []).forEach((c) => steer(c.expr));
      blk(s.body, new Set());
      if (s.cond.kind === 'Bool' && s.cond.value && !exits) return null;   // endless on purpose
      const todo = [...slice];
      while (todo.length) for (const r of deps.get(todo.pop()) || []) for (const v of r) if (!slice.has(v)) { slice.add(v); todo.push(v); }
      readsContents = slice.has(CONTENTS); slice.delete(CONTENTS);
      if ((readsContents && writesContents) || (readsLength && writesLength)) return null;
      const out = [];
      for (const r of slice) if (deps.has(r) && !inner.has(r)) { if (!r.type || !SCALAR_KINDS.has(r.type.k) || r.inout || r.byRef) return null; out.push(r); }
      // a slice variable stepped by a constant every round: it can't be standing still
      if (!continues) for (const x of s.body.stmts) if (x.kind === 'Assign' && x.target.kind === 'Ident' && (x.op === '+=' || x.op === '-=') && x.value.kind === 'Num' && x.value.value !== 0
        && x.target.rec && x.target.rec.type && x.target.rec.type.k === 'int' && deps.get(x.target.rec).length === 1 && slice.has(x.target.rec)) return null;
      return out;
    } catch (e) { if (e === GIVE_UP) return null; throw e; }
  }
  const CONTENTS = { contents: true };   // stands for "what's inside arrays, structs, maps and strings"
  V.stuckVars = stuckVars;
  V.stuckText = (s) => `this loop never ends: a whole round changed nothing that could stop it (line ${s.line})`;

  V.check = check; V.showType = show; V.BUILTINS = BUILTINS;
})(globalThis.Sprout = globalThis.Sprout || {});
