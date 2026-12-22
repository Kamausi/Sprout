
// Sprout compile-time values: one mechanism, run after parsing and before the checker.
//
//  - `T: type` parameters. A top-level function with one is a pattern, not code: every call with a
//    concrete type makes a specialized copy (encode(Point, p) calls encode__Point(p)), the way Zig's
//    comptime parameters work. Inside the copy T is that type everywhere, so the copy is plain typed
//    Sprout and goes native like hand-written code.
//  - Reflection on types, folded while specializing: fields(T), field_type(T, f), elem(T),
//    is_struct(T), is_array(T), is_map(T), type_name(T), zero(T), field(v, f), T == U.
//    An `if` on a compile-time condition keeps only the branch that applies, and
//    `for f in fields(T) { ... }` is unrolled, one copy of the body per field.
//  - `comptime { ... }` runs ordinary Sprout while compiling (on the JS backend, inside the compiler)
//    and puts the value in the program as a literal. It may use top-level functions, structs,
//    modules, constants and embed(), but no I/O, C calls or waiting, like <pure> code.
//
// What comes out is plain Sprout with no generics, reflection or comptime left, so the checker and
// both backends need nothing new. Libraries use this to generate code that feels built in.
(function (V) {
  const { SproutError } = V;
  const REFLECT = new Set(['fields', 'field_type', 'elem', 'is_struct', 'is_array', 'is_map', 'type_name', 'zero', 'field']);
  const TYPE_NAMES = new Set(['int', 'float', 'bool', 'str', 'bytes', 'ptr', 'any', 'map', 'file']);
  const STEP_LIMIT = 50000000;   // loop turns + calls a comptime block may take
  const MAX_DEPTH = 64;          // specializations inside specializations

  const isTypeParam = (p) => p.type && p.type.k === 'type';
  const isGeneric = (s) => s.kind === 'Fn' && s.params.some(isTypeParam);
  const clone = (n, mods) => {
    if (Array.isArray(n)) return n.map(x => clone(x, mods));
    if (!n || typeof n !== 'object') return n;
    const o = {};
    for (const k in n) {
      if (k === 'module') {
        // a synthetic program for a comptime block gets its own copy of each module
        if (!mods || !n[k]) { o[k] = n[k]; continue; }
        if (!mods.has(n[k])) { const m = { kind: 'Program' }; mods.set(n[k], m); m.body = clone(n[k].body, mods); }
        o[k] = mods.get(n[k]);
      } else o[k] = clone(n[k], mods);
    }
    return o;
  };
  const typeKey = (t) => !t ? '?' : t.k === 'arr' ? `[${typeKey(t.of)}]` : t.k === 'map' ? (t.of && t.of.k !== 'any' ? `map[${typeKey(t.of)}]` : 'map')
    : t.k === 'struct' || t.k === 'enum' ? t.name : t.k;
  const mangle = (t) => t.k === 'arr' ? `arr_${mangle(t.of)}` : t.k === 'map' ? (t.of && t.of.k !== 'any' ? `map_${mangle(t.of)}` : 'map') : t.k === 'struct' || t.k === 'enum' ? t.name : t.k;
  const sameType = (a, b) => typeKey(a) === typeKey(b);

  class Scope {
    constructor(parent) { this.parent = parent; this.m = new Map(); }
    get(n) { return this.m.has(n) ? this.m.get(n) : this.parent ? this.parent.get(n) : undefined; }
    set(n, v) { this.m.set(n, v); }
  }
  const LOCAL = { kind: 'local' };

  // stage(prog) rewrites prog in place and returns errors. opts.depth counts nested comptime runs.
  function stage(prog, opts = {}) {
    const errors = [];
    const depth = opts.depth || 0;
    const units = new Map();          // body array -> unit
    const enums = new Map();
    const structs = new Map();        // every struct in the program and its modules (the checker's view too)
    let instDepth = 0, curInst = null;   // the specialized copy being built, for error messages

    const fail = (n, msg, hint) => { const e = new SproutError(curInst ? `${msg} (in ${curInst})` : msg, n.line, n.col, hint); e.file = n.file || null; errors.push(e); return e; };
    class Stop extends Error {}
    const stop = (n, msg, hint) => { fail(n, msg, hint); throw new Stop(); };
    const at = (n, kind, props) => ({ kind, line: n.line, col: n.col, ...(n.file ? { file: n.file } : {}), ...props });

    // ---------- types
    (function collect(n, seen = new Set()) {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n);
      if (Array.isArray(n)) { n.forEach(x => collect(x, seen)); return; }
      if (n.kind === 'Struct' && !structs.has(n.name)) structs.set(n.name, n);
      if (n.kind === 'Enum' && !enums.has(n.name)) enums.set(n.name, n);
      for (const k in n) collect(n[k], seen);
    })(prog.body);

    // A type written in a signature, with the type parameters in scope replaced by their types.
    function subst(t, scope, where) {
      if (!t) return t;
      if (t.k === 'type') stop(t.line ? t : where, `'type' only works as the type of a function parameter`, `write \`fn f(T: type, x: T)\`; the caller passes a type, like f(int, 3)`);
      if (t.k === 'struct') { const b = scope.get(t.name); if (b && b.kind === 'type') return clone(b.t); return t; }
      if (t.k === 'arr') return { ...t, of: subst(t.of, scope, where) };
      if (t.k === 'map' && t.of) return { ...t, of: subst(t.of, scope, where) };
      if (t.k === 'fn') return { ...t, params: t.params.map(p => subst(p, scope, where)), ret: subst(t.ret, scope, where) };
      return t;
    }
    // An expression written where a type is expected: int, [str], map[int], Point, T, elem(T), field_type(T, "x").
    function typeArg(e, scope, quiet) {
      const no = (msg, hint) => quiet ? null : stop(e, msg, hint);
      switch (e.kind) {
        case 'Ident': {
          const b = scope.get(e.name);
          if (b && b.kind === 'type') return clone(b.t);
          if (b) return no(`'${e.name}' is a value, not a type`, `pass a type here, like int, [str] or a struct name`);
          if (TYPE_NAMES.has(e.name)) return { k: e.name };
          if (structs.has(e.name)) return { k: 'struct', name: e.name };
          if (enums.has(e.name)) return { k: 'enum', name: e.name };
          return no(`unknown type '${e.name}'`, `types are int, float, bool, str, bytes, [T], map[T], struct and enum names`);
        }
        case 'Array': {
          if (e.items.length !== 1) return no(`an array type has one element type, like [int]`);
          const of = typeArg(e.items[0], scope, quiet); return of && { k: 'arr', of };
        }
        case 'Index':
          if (e.obj.kind === 'Ident' && e.obj.name === 'map' && !scope.get('map')) { const of = typeArg(e.idx, scope, quiet); return of && { k: 'map', of }; }
          return no(`this isn't a type`, `a map type is written map[T]`);
        case 'Call': {
          const c = e.callee;
          if (c.kind !== 'Ident' || scope.get(c.name)) break;
          if (c.name === 'elem') {
            if (e.args.length !== 1) return no(`elem(T) takes one type`);
            const t = typeArg(e.args[0], scope, quiet); if (!t) return null;
            if (t.k === 'arr' || (t.k === 'map' && t.of)) return clone(t.of);
            return no(`elem(${typeKey(t)}): only arrays and typed maps have an element type`, `check first with \`if is_array(T)\` or \`if is_map(T)\``);
          }
          if (c.name === 'field_type') {
            if (e.args.length !== 2) return no(`field_type(T, name) takes a struct type and a field name`);
            const t = typeArg(e.args[0], scope, quiet); if (!t) return null;
            const name = ctStr(e.args[1], scope, quiet); if (name == null) return null;
            const f = structField(t, name, e, quiet); return f && clone(f.type);
          }
        }
      }
      return no(`this argument has to be a type known while compiling`, `pass a type, like int, [str], map[int] or a struct name`);
    }
    function structField(t, name, n, quiet) {
      if (t.k !== 'struct') return quiet ? null : stop(n, `${typeKey(t)} isn't a struct, so it has no fields`, `check first with \`if is_struct(T)\``);
      const f = structs.get(t.name).fields.find(f => f.name === name);
      if (!f) return quiet ? null : stop(n, `${t.name} has no field '${name}'`);
      return f;
    }
    // A string known while compiling: a literal, or the loop variable of `for f in fields(T)`.
    function ctStr(e, scope, quiet) {
      if (e.kind === 'Str') return e.value;
      if (e.kind === 'Ident') { const b = scope.get(e.name); if (b && b.kind === 'ct' && b.node.kind === 'Str') return b.node.value; }
      return quiet ? null : stop(e, `the field name has to be known while compiling`, `use a string literal, or the loop variable of \`for f in fields(T)\``);
    }
    const reflectCall = (e, scope, names) => e.kind === 'Call' && e.callee.kind === 'Ident' && (!names || names.includes(e.callee.name)) && REFLECT.has(e.callee.name) && !scope.get(e.callee.name);

    // A condition known while compiling: true, false, or undefined (decided at run time).
    function ctCond(e, scope) {
      switch (e.kind) {
        case 'Bool': return e.ct ? e.value : undefined;
        case 'Unary': if (e.op === '!') { const v = ctCond(e.e, scope); return v === undefined ? undefined : !v; } return undefined;
        case 'Bin': {
          if (e.op === '==' || e.op === '!=') {
            const a = typeArg(e.l, scope, true), b = a && typeArg(e.r, scope, true);
            if (!a || !b || !(isTypeExpr(e.l, scope) || isTypeExpr(e.r, scope))) return undefined;
            return sameType(a, b) === (e.op === '==');
          }
          if (e.op === '&&' || e.op === '||') {
            const a = ctCond(e.l, scope), b = ctCond(e.r, scope);
            if (e.op === '&&') return a === false || b === false ? false : a === true && b === true ? true : undefined;
            return a === true || b === true ? true : a === false && b === false ? false : undefined;
          }
          return undefined;
        }
        case 'Call':
          if (reflectCall(e, scope, ['is_struct', 'is_array', 'is_map'])) {
            const t = typeArg(e.args[0] || e, scope);
            return e.callee.name === 'is_struct' ? t.k === 'struct' : e.callee.name === 'is_array' ? t.k === 'arr' : t.k === 'map';
          }
          return undefined;
      }
      return undefined;
    }
    // Is this surely a type (so `x == int` with a variable x isn't mistaken for a type test)?
    const isTypeExpr = (e, scope) => (e.kind === 'Ident' && (scope.get(e.name) || {}).kind === 'type') || reflectCall(e, scope, ['elem', 'field_type']);

    // The default value of a type: 0, 0.0, false, "", empty bytes/array/map, a struct of defaults.
    function zero(t, n, seen = []) {
      switch (t.k) {
        case 'int': return at(n, 'Num', { value: 0, isFloat: false });
        case 'float': return at(n, 'Num', { value: 0, isFloat: true });
        case 'bool': return at(n, 'Bool', { value: false });
        case 'str': return at(n, 'Str', { value: '' });
        case 'bytes': return at(n, 'Call', { callee: at(n, 'Ident', { name: 'new_bytes' }), args: [at(n, 'Num', { value: 0, isFloat: false })] });
        case 'ptr': return at(n, 'Call', { callee: at(n, 'Ident', { name: 'null_ptr' }), args: [] });
        case 'any': return at(n, 'Null', {});
        case 'arr': case 'map': return typedEmpty(t, n);
        case 'struct': {
          if (seen.includes(t.name)) stop(n, `zero(${t.name}): the struct contains itself`);
          const st = structs.get(t.name);
          return at(n, 'StructLit', { name: t.name, fields: st.fields.map(f => ({ name: f.name, value: zero(f.type, n, [...seen, t.name]) })) });
        }
      }
      return stop(n, `${typeKey(t)} has no default value`);
    }
    // { let zero_: [T] = []; zero_ }: an empty array or map that knows its element type.
    function typedEmpty(t, n) {
      const init = t.k === 'arr' ? at(n, 'Array', { items: [] }) : at(n, 'Call', { callee: at(n, 'Ident', { name: 'dict' }), args: [] });
      return at(n, 'Block', { stmts: [at(n, 'Let', { name: 'zero_', mut: false, type: clone(t), value: init }), at(n, 'ExprStmt', { expr: at(n, 'Ident', { name: 'zero_' }) })] });
    }

    // ---------- units: the program and each module it imports
    function unitOf(body, name) {
      if (units.has(body)) return units.get(body);
      const u = { name, body, generics: new Map(), extra: [], top: new Scope(null) };
      units.set(body, u);
      for (const s of body) {
        if (s.kind === 'Import') { u.top.set(s.name, s.module ? { kind: 'module', unit: unitOf(s.module.body, s.name) } : LOCAL); }
        else if (s.kind === 'Fn' && isGeneric(s)) { u.generics.set(s.name, { fn: s, unit: u, inst: new Map() }); u.top.set(s.name, { kind: 'generic', g: u.generics.get(s.name) }); }
        else if (s.kind === 'Fn' || s.kind === 'Let' || s.kind === 'Extern') u.top.set(s.name, LOCAL);
      }
      // constants first, in order, so comptime code below them can use their values
      const ctx = { unit: u, top: true }, res = new Array(body.length);
      const run = (i) => {
        try { const r = stmt(body[i], u.top, ctx); res[i] = r && r.terminal ? r.stmts : Array.isArray(r) ? r : [r]; }
        catch (e) { if (e instanceof Stop) res[i] = [body[i]]; else throw e; }
      };
      body.forEach((s, i) => { if (s.kind === 'Let') run(i); });
      body.forEach((s, i) => { if (s.kind !== 'Let') run(i); });
      const out = res.flat();
      body.length = 0; body.push(...out);
      return u;
    }

    // ---------- statements (each list comes back rewritten: unrolled, folded, specialized)
    function stmts(list, scope, ctx) {
      const out = [];
      for (const s of list) if (s.kind === 'Fn' && !isGeneric(s)) scope.set(s.name, LOCAL);
      for (let i = 0; i < list.length; i++) {
        let r;
        try { r = stmt(list[i], scope, ctx); } catch (e) { if (e instanceof Stop) { out.push(list[i]); continue; } throw e; }
        if (r && r.terminal) { out.push(...r.stmts); break; }   // a compile-time `if` that always returns: the rest can't run
        if (Array.isArray(r)) out.push(...r); else out.push(r);
      }
      return out;
    }
    const endsTerminal = (ss) => { const l = ss[ss.length - 1]; return !!l && (l.kind === 'Return' || l.kind === 'Fail'); };

    function block(b, scope, ctx, extra) {
      const sc = new Scope(scope);
      if (extra) for (const [k, v] of extra) sc.set(k, v);
      b.stmts = stmts(b.stmts, sc, ctx);
      return b;
    }

    function fnDecl(f, scope, ctx) {
      if (f.params.some(isTypeParam)) {
        if (!ctx.top || ctx.fnDepth) stop(f, `type parameters only work on top-level functions for now`, `move '${f.name || 'fn'}' to the top level of the file`);
        return f;   // a pattern: its specialized copies are what get compiled
      }
      f.params.forEach(p => { p.type = subst(p.type, scope, p); });
      if (f.ret) f.ret = subst(f.ret, scope, f);
      const ps = f.params.map(p => [p.name, LOCAL]);
      block(f.body, scope, { ...ctx, top: false, fn: ctx.top ? f : ctx.fn, fnDepth: (ctx.fnDepth || 0) + 1, loops: 0, unrolled: false }, ps);
      return f;
    }

    function stmt(s, scope, ctx) {
      switch (s.kind) {
        case 'Fn': return fnDecl(s, scope, ctx);
        case 'Struct': s.fields.forEach(f => { if (f.type && f.type.k === 'type') stop(s, `a struct field can't hold a type`); f.type = subst(f.type, scope, s); }); return s;
        case 'Extern': if (s.params.some(isTypeParam)) stop(s, `C functions can't take type parameters`); return s;
        case 'Import': return s;
        case 'Let': {
          // let FT = field_type(T, f): a local name for a type, known while compiling
          if (!s.type && !s.mut && isTypeExpr(s.value, scope)) { scope.set(s.name, { kind: 'type', t: typeArg(s.value, scope) }); return []; }
          if (s.type) s.type = subst(s.type, scope, s);
          s.value = expr(s.value, scope, ctx);
          scope.set(s.name, LOCAL);
          return s;
        }
        case 'Assign': {
          if (s.target.kind === 'Call') {
            if (!reflectCall(s.target, scope, ['field'])) stop(s.target, `cannot assign to this expression`);
            s.target = fieldOf(s.target, scope, ctx);
          } else s.target = expr(s.target, scope, ctx);
          s.value = expr(s.value, scope, ctx);
          return s;
        }
        case 'Return':
          if (s.value) s.value = expr(s.value, scope, ctx); return s;
        case 'Break': case 'Continue':
          if (ctx.unrolled && !ctx.loops) stop(s, `'${s.kind.toLowerCase()}' can't be used in a loop over fields(...), which is unrolled while compiling`, `use an 'if' around the rest of the body instead`);
          return s;
        case 'Fail': return s;
        case 'While': s.cond = expr(s.cond, scope, ctx); block(s.body, scope, { ...ctx, loops: (ctx.loops || 0) + 1 }); return s;
        case 'For': {
          if (reflectCall(s.iter, scope, ['fields'])) return unroll(s, scope, ctx);
          if (s.iter.kind === 'Range') { s.iter.lo = expr(s.iter.lo, scope, ctx); s.iter.hi = expr(s.iter.hi, scope, ctx); }
          else s.iter = expr(s.iter, scope, ctx);
          block(s.body, scope, { ...ctx, loops: (ctx.loops || 0) + 1 }, [[s.name, LOCAL]]);
          return s;
        }
        case 'ExprStmt': {
          const e = s.expr;
          if (e.kind === 'If' && !e.bind) {
            const c = ctCond(e.cond, scope);
            if (c !== undefined) {
              const pick = c ? e.then : e.else;
              if (!pick) return [];
              const inner = stmts(pick.stmts, new Scope(scope), ctx);
              if (endsTerminal(inner)) return { terminal: true, stmts: inner };   // nothing after it can run
              return at(s, 'ExprStmt', { expr: at(pick, 'Block', { stmts: inner, ...(e.else ? {} : { voidTail: true }) }) });
            }
          }
          s.expr = expr(e, scope, ctx);
          return s;
        }
      }
      return s;
    }

    // for f in fields(T) { body }  ->  { { body with f = "x" } { body with f = "y" } ... }
    function unroll(s, scope, ctx) {
      if (s.byRef) stop(s, `'for &${s.name}' doesn't work on fields(...)`, `use field(v, ${s.name}) to read or change each field`);
      const t = typeArg(s.iter.args[0] || s.iter, scope);
      if (t.k !== 'struct') stop(s.iter, `${typeKey(t)} isn't a struct, so it has no fields`, `check first with \`if is_struct(T)\``);
      const names = structs.get(t.name).fields.map(f => f.name);
      const copies = names.map(n => {
        const b = clone(s.body);
        const lit = at(s.iter, 'Str', { value: n, ct: true });
        block(b, scope, { ...ctx, unrolled: true, loops: 0 }, [[s.name, { kind: 'ct', node: lit }]]);
        b.voidTail = true;
        return at(s, 'ExprStmt', { expr: b });
      });
      return at(s, 'ExprStmt', { expr: at(s, 'Block', { stmts: copies, voidTail: true }) });
    }

    function fieldOf(e, scope, ctx) {
      if (e.args.length !== 2) stop(e, `field(v, name) takes a struct value and a field name`);
      const name = ctStr(e.args[1], scope);
      return at(e, 'Field', { obj: expr(e.args[0], scope, ctx), name });
    }

    // ---------- expressions
    function expr(e, scope, ctx) {
      if (!e || typeof e !== 'object') return e;
      switch (e.kind) {
        case 'Ident': {
          const b = scope.get(e.name);
          if (!b) return e;
          if (b.kind === 'type') stop(e, `'${e.name}' is a type, so it can't be used as a value here`, `pass it to a function's type parameter, or ask about it: fields(${e.name}), type_name(${e.name}), ${e.name} == int`);
          if (b.kind === 'ct') return clone(b.node);
          if (b.kind === 'generic') stop(e, `'${e.name}' has type parameters, so it can only be called, not passed around`, `call it with its types: ${e.name}(int, ...)`);
          return e;
        }
        case 'Call': {
          const c = e.callee;
          if (reflectCall(e, scope)) return reflect(e, scope, ctx);
          let g = null, callee = null;
          if (c.kind === 'Ident') { const b = scope.get(c.name); if (b && b.kind === 'generic') { g = b.g; callee = at(c, 'Ident', { name: null }); } }
          else if (c.kind === 'Field' && c.obj.kind === 'Ident') {
            const b = scope.get(c.obj.name);
            if (b && b.kind === 'module' && b.unit.generics.has(c.name)) { g = b.unit.generics.get(c.name); callee = at(c, 'Field', { obj: c.obj, name: null }); }
          }
          if (g) {
            const name = instantiate(g, e, scope);
            callee.name = name;
            const tp = g.fn.params.map(isTypeParam);
            return at(e, 'Call', { callee, args: e.args.filter((_, i) => !tp[i]).map(a => expr(a, scope, ctx)) });
          }
          e.callee = expr(c, scope, ctx);
          e.args = e.args.map(a => expr(a, scope, ctx));
          return e;
        }
        case 'Field': {
          if (e.obj.kind === 'Ident') {
            const b = scope.get(e.obj.name);
            if (b && b.kind === 'module') {
              if (b.unit.generics.has(e.name)) stop(e, `'${e.obj.name}.${e.name}' has type parameters, so it can only be called, not passed around`);
              return e;
            }
          }
          e.obj = expr(e.obj, scope, ctx); return e;
        }
        case 'Bin': {
          if (e.op === '==' || e.op === '!=' || e.op === '&&' || e.op === '||') {
            const c = ctCond(e, scope);
            if (c !== undefined) return at(e, 'Bool', { value: c, ct: true });
          }
          e.l = expr(e.l, scope, ctx); e.r = expr(e.r, scope, ctx); return e;
        }
        case 'Unary': {
          const c = e.op === '!' ? ctCond(e, scope) : undefined;
          if (c !== undefined) return at(e, 'Bool', { value: c, ct: true });
          e.e = expr(e.e, scope, ctx); return e;
        }
        case 'StructLit': {
          const b = scope.get(e.name);
          if (b && b.kind === 'type') { if (b.t.k !== 'struct') stop(e, `'${e.name}' is ${typeKey(b.t)} here, not a struct`); e.name = b.t.name; }
          e.fields.forEach(f => { f.value = expr(f.value, scope, ctx); });
          return e;
        }
        case 'Lambda': {
          if (e.params.some(isTypeParam)) stop(e, `type parameters only work on top-level functions for now`);
          e.params.forEach(p => { p.type = subst(p.type, scope, p); });
          if (e.ret) e.ret = subst(e.ret, scope, e);
          block(e.body, scope, { ...ctx, top: false, fnDepth: (ctx.fnDepth || 0) + 1, loops: 0, unrolled: false }, e.params.map(p => [p.name, LOCAL]));
          return e;
        }
        case 'Block': return block(e, scope, ctx);
        case 'Unsafe': case 'Spawn': block(e.body, scope, ctx); return e;
        case 'If': {
          if (!e.bind) {
            const c = ctCond(e.cond, scope);
            if (c !== undefined) {
              const pick = c ? e.then : e.else;
              if (!pick) return at(e, 'Block', { stmts: [], voidTail: true });
              return block(pick, scope, ctx);
            }
          }
          e.cond = expr(e.cond, scope, ctx);
          block(e.then, scope, ctx, e.bind ? [[e.bind, LOCAL]] : null);
          if (e.else) block(e.else, scope, ctx);
          return e;
        }
        case 'Try': block(e.body, scope, ctx); block(e.else, scope, ctx); return e;
        case 'Match':
          e.subj = expr(e.subj, scope, ctx);
          e.arms.forEach(a => {
            const sc = new Scope(scope);
            (a.pat.binds || []).forEach(b => sc.set(b.name, LOCAL));
            a.body = expr(a.body, sc, ctx);
          });
          return e;
        case 'Sync': case 'Race':
          e.branches = e.branches.map(b => {
            const r = stmts([b], new Scope(scope), ctx);
            return r.length === 1 ? r[0] : at(b, 'ExprStmt', { expr: at(b, 'Block', { stmts: r }) });
          });
          return e;
        case 'ComptimeBlock': return evaluate(e, scope, ctx);
        case 'Array': e.items = e.items.map(x => expr(x, scope, ctx)); return e;
        case 'Index': e.obj = expr(e.obj, scope, ctx); e.idx = expr(e.idx, scope, ctx); return e;
        case 'Or': e.l = expr(e.l, scope, ctx); e.r = expr(e.r, scope, ctx); return e;
        case 'Ref': e.e = expr(e.e, scope, ctx); return e;
        case 'Range': e.lo = expr(e.lo, scope, ctx); e.hi = expr(e.hi, scope, ctx); return e;
      }
      return e;
    }

    function reflect(e, scope, ctx) {
      const n = e.callee.name, a = e.args;
      const want = (k) => { if (a.length !== k) stop(e, `${n}(...) takes ${k} argument${k > 1 ? 's' : ''}`); };
      switch (n) {
        case 'field': return fieldOf(e, scope, ctx);
        case 'fields': {
          want(1); const t = typeArg(a[0], scope);
          if (t.k !== 'struct') stop(a[0], `${typeKey(t)} isn't a struct, so it has no fields`, `check first with \`if is_struct(T)\``);
          return at(e, 'Array', { items: structs.get(t.name).fields.map(f => at(e, 'Str', { value: f.name, ct: true })) });
        }
        case 'type_name': want(1); return at(e, 'Str', { value: typeKey(typeArg(a[0], scope)).replace(/\$\w+/g, ''), ct: true });
        case 'zero': want(1); return zero(typeArg(a[0], scope), e);
        case 'is_struct': case 'is_array': case 'is_map': want(1); return at(e, 'Bool', { value: ctCond(e, scope), ct: true });
        case 'elem': case 'field_type': stop(e, `${n}(...) is a type, so it can't be used as a value here`, `pass it to a type parameter, or compare it: ${n}(...) == int`);
      }
      return e;
    }

    // ---------- specialization
    function instantiate(g, call, scope) {
      const f = g.fn;
      if (call.args.length !== f.params.length) stop(call, `'${f.name}' takes ${f.params.length} argument(s), got ${call.args.length}`, `call it as ${f.name}(${f.params.map(p => isTypeParam(p) ? `<type for ${p.name}>` : p.name).join(', ')})`);
      const types = [];
      f.params.forEach((p, i) => { if (isTypeParam(p)) types.push([p.name, typeArg(call.args[i], scope)]); });
      const key = types.map(([, t]) => typeKey(t)).join(', ');
      if (g.inst.has(key)) return g.inst.get(key);
      if (instDepth >= MAX_DEPTH) { curInst = null; stop(call, `'${f.name}' keeps specializing itself for new types (${key.length > 40 ? key.slice(0, 40) + '…' : key})`, `a function with type parameters can't call itself with an ever-growing type`); }
      const name = `${f.name}__${types.map(([, t]) => mangle(t)).join('__')}`;
      g.inst.set(key, name);
      const c = clone(f);
      c.name = name;
      c.inst = `${f.name} with ${types.map(([p, t]) => `${p} = ${typeKey(t)}`).join(', ')}`;
      c.params = c.params.filter(p => !isTypeParam(p));
      const sc = new Scope(g.unit.top);
      types.forEach(([p, t]) => sc.set(p, { kind: 'type', t }));
      g.unit.extra.push(c);
      instDepth++; const savedInst = curInst; curInst = c.inst;
      try {
        c.params.forEach(p => { p.type = subst(p.type, sc, p); });
        if (c.ret) c.ret = subst(c.ret, sc, c);
        block(c.body, sc, { unit: g.unit, top: false, fn: f, fnDepth: 1, loops: 0 }, c.params.map(p => [p.name, LOCAL]));
      } finally { instDepth--; curInst = savedInst; }
      return name;
    }

    // ---------- comptime { ... }
    function evaluate(e, scope, ctx) {
      if (depth > 8) stop(e, `comptime blocks nest too deeply`);
      (function noReturn(n) {   // `return` inside the block would leave the hidden function it runs in
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(noReturn); return; }
        if (n.kind === 'Fn' || n.kind === 'Lambda') return;
        if (n.kind === 'Return') stop(n, `'return' can't leave a comptime block`, `the block's value is its last expression`);
        for (const k in n) if (k !== 'module') noReturn(n[k]);
      })(e.body);
      const u = ctx.unit, mods = new Map();
      // Only the functions this block can reach come along (so a comptime block inside some other
      // function isn't run again for every block that doesn't need it).
      const fns = new Map(u.body.filter(s => s.kind === 'Fn').map(s => [s.name, s])), need = new Set();
      const reach = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(reach); return; }
        if (n.kind === 'Ident' && fns.has(n.name) && !need.has(n.name)) {
          need.add(n.name); const f = fns.get(n.name);
          if (f === ctx.fn) stop(e, `this comptime block calls '${f.name}', the function it sits in`, `compile-time code can't use the function it's part of`);
          reach(f.body);
        }
        for (const k in n) if (k !== 'module') reach(n[k]);
      };
      reach(e.body);
      const decls = [];
      for (const s of u.body) {
        if (s.kind === 'Fn' ? need.has(s.name) : (s.kind === 'Struct' || s.kind === 'Enum' || s.kind === 'Extern' || s.kind === 'Import')) decls.push(clone(s, mods));
        else if (s.kind === 'Let' && isStatic(s.value)) decls.push(clone(s, mods));
      }
      const fn = at(e, 'Fn', { name: 'comptime_value_', params: [], ret: null, effects: ['fails'], body: clone(e.body, mods) });
      // a top-level mention keeps the function (and the module code it calls) from being tree-shaken
      const synth = { kind: 'Program', body: [...decls, fn, at(e, 'ExprStmt', { expr: at(e, 'Ident', { name: fn.name }) })] };
      const tag = (errs) => errs.forEach(x => { if (!x.file && u.name) x.file = u.name; errors.push(x); });
      const se = stage(synth, { depth: depth + 1 });
      if (se.length) { tag(se); throw new Stop(); }
      const ce = V.check(synth);
      if (ce.length) {
        ce.forEach(x => { if (/^nothing named/.test(x.message)) x.hint = `comptime code can only use top-level functions, structs, modules and constants, not the variables around it`; });
        tag(ce); throw new Stop();
      }
      worldCheck(fn, u);
      const { runtime, body } = V.genJS(synth, { budget: true });
      const js = `${runtime}
const $BUDGET = { sprout: 'budget' }; let $steps = 0;
const $tick = () => { if (++$steps > ${STEP_LIMIT}) throw $BUDGET; };
function $main($t) {
${body}
return ${fn.rec.js}();
}
try { return { v: $main({ c: false, p: null }) }; } catch (e) { return e === $FAIL ? { failed: true } : e === $BUDGET ? { budget: true } : { error: e }; }`;
      const deny = () => { throw new Error('compile-time code has no access to output, files or the host'); };
      let r;
      try { r = new Function('$out', '$host', '$fs', js)(deny, new Proxy({}, { get: deny }), new Proxy({}, { get: deny })); }
      catch (x) { stop(e, `comptime block couldn't run: ${x.message}`); }
      if (r.failed) stop(e, `comptime block failed while compiling`, `something in it failed with no fallback; give it one with \`... or <default>\``);
      if (r.budget) stop(e, `comptime block ran for more than ${STEP_LIMIT / 1e6} million steps`, `is there a loop that never ends?`);
      if (r.error) stop(e, `comptime block stopped: ${r.error && r.error.message || r.error}`);
      return literal(r.v, fn.body.ty, e, synth.structs);
    }

    // Compile-time code may compute anything, but not touch the world: no I/O, C calls or waiting.
    function worldCheck(fn, u) {
      const seen = new Set();
      const visit = (f) => {
        if (!f || seen.has(f)) return; seen.add(f);
        (function walk(n) {
          if (!n || typeof n !== 'object') return;
          if (Array.isArray(n)) { n.forEach(walk); return; }
          const bad = (msg, hint) => { const x = fail(n, msg, hint); if (!x.file && u.name) x.file = u.name; throw new Stop(); };
          if (n.kind === 'Sync' || n.kind === 'Race' || n.kind === 'Spawn') bad(`comptime code can't wait or start tasks`);
          if (n.kind === 'Call') {
            const c = n.callee;
            if (c.builtin) { const ef = (V.BUILTINS[c.name] || [])[2] || []; if (ef.includes('io') || ef.includes('suspends')) bad(`comptime code can't call '${c.name}': it reaches outside the program`, `compile-time code computes values; it can read files only through embed("path")`); }
            if (n.target === 'extern') bad(`comptime code can't call C functions`);
          }
          for (const k in n) if (!['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'checked'].includes(k)) walk(n[k]);
        })(f.body);
        for (const r of f.refs || []) if (r.fn && r.fn.body) visit(r.fn);
      };
      visit(fn);
    }

    const isStatic = (e) => !!e && (e.lit || ['Num', 'Str', 'Bool', 'Null'].includes(e.kind)
      || (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num')
      || (e.kind === 'Array' && e.items.every(isStatic))
      || (e.kind === 'StructLit' && e.fields.every(f => isStatic(f.value))));

    // A run-time value from comptime code, written back as Sprout source (an AST literal).
    function literal(v, t, n, sts) {
      t = t || { k: 'any' };
      const L = (kind, props) => ({ ...at(n, kind, props), lit: true });
      const num = (x, isFloat) => {
        if (!isFloat || Number.isFinite(x)) return Object.is(x, -0) ? L('Unary', { op: '-', e: L('Num', { value: 0, isFloat: true }) }) : L('Num', { value: x, isFloat });
        const [a, b] = Number.isNaN(x) ? [0, 0] : [x > 0 ? 1 : -1, 0];
        return L('Bin', { op: '/', l: L('Num', { value: a, isFloat: true }), r: L('Num', { value: b, isFloat: true }) });
      };
      if (v === undefined || (v === null && t.k === 'void')) stop(n, `comptime block has no value`, `end it with the expression whose value you want`);
      if (v === null) return L('Null', {});
      if (typeof v === 'boolean') return L('Bool', { value: v, ct: true });
      if (typeof v === 'number') return num(v, t.k === 'float' || (t.k !== 'int' && !Number.isInteger(v)));
      if (typeof v === 'string') return L('Str', { value: v, ct: true });
      if (typeof v === 'function') stop(n, `comptime block can't produce a function`);
      if (v instanceof Uint8Array) return L('Call', { callee: L('Ident', { name: 'bytes_from' }), args: [L('Array', { items: [...v].map(x => num(x, false)) })] });
      if (Array.isArray(v)) {
        const of = t.k === 'arr' ? t.of : { k: 'any' };
        if (!v.length && of.k !== 'any') return { ...typedEmpty({ k: 'arr', of }, n), lit: true };
        return L('Array', { items: v.map(x => literal(x, of, n, sts)) });
      }
      if (v instanceof Map) {
        const of = t.k === 'map' && t.of ? t.of : { k: 'any' };
        const m = 'map_';
        const ss = [L('Let', { name: m, mut: false, type: of.k === 'any' ? null : { k: 'map', of }, value: L('Call', { callee: L('Ident', { name: 'dict' }), args: [] }) })];
        for (const [k, x] of v) ss.push(L('Assign', { op: '=', target: L('Index', { obj: L('Ident', { name: m }), idx: L('Str', { value: k }) }), value: literal(x, of, n, sts) }));
        ss.push(L('ExprStmt', { expr: L('Ident', { name: m }) }));
        return L('Block', { stmts: ss });
      }
      if (v && typeof v === 'object' && v.$s) {
        const st = (sts && sts.get(v.$s)) || structs.get(v.$s);
        if (!st) stop(n, `comptime block made a ${v.$s}, which isn't declared here`);
        return L('StructLit', { name: v.$s, fields: st.fields.map(f => ({ name: f.name, value: literal(v[f.name], f.type, n, sts) })) });
      }
      return stop(n, `comptime block made a value that can't be written into the program (${Object.prototype.toString.call(v)})`);
    }

    // ---------- run
    try { unitOf(prog.body, null); } catch (e) { if (!(e instanceof Stop)) throw e; }
    // Specialized copies join their module; the patterns themselves are dropped.
    for (const u of units.values()) {
      const kept = u.body.filter(s => !isGeneric(s));
      u.body.length = 0; u.body.push(...kept, ...u.extra);
    }
    // an unrolled loop body can report the same mistake once per field: keep one
    const seenErr = new Set();
    return errors.filter(e => { const k = `${e.file}:${e.line}:${e.col}:${e.message}`; if (seenErr.has(k)) return false; seenErr.add(k); return true; });
  }

  V.stage = stage;
})(globalThis.Sprout = globalThis.Sprout || {});
