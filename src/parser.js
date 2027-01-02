

// Sprout parser: tokens -> AST. Recursive descent with precedence climbing.
// Everything block-shaped (if, try, sync, race, {...}) is an expression and yields a value.
(function (V) {
  const { SproutError } = V;
  const PREC = [
    ['or'],                 // failure fallback:  xs[9] or 0
    ['||'], ['&&'],
    ['==', '!='], ['<', '<=', '>', '>='],
    ['|'], ['^'], ['&'], ['<<', '>>', '>>>'],
    ['..'],
    ['+', '-'], ['*', '/', '%'],
  ];

  function parse(src, file) {
    const toks = V.lex(src);
    const lineStart = [0]; for (let i = 0; i < src.length; i++) if (src[i] === '\n') lineStart.push(i + 1);
    let p = 0, noStruct = false;
    const peek = (o = 0) => toks[p + o];
    const at = (t) => peek().type === t;
    const err = (msg, t = peek()) => { throw new SproutError(msg, t.line, t.col); };
    const eat = (t) => { if (!at(t)) err(`expected '${t}' but found '${peek().value ?? peek().type}'`); return toks[p++]; };
    const opt = (t) => (at(t) ? toks[p++] : null);
    const node = (kind, t, props) => ({ kind, line: t.line, col: t.col, ...(file ? { file } : {}), ...props });

    function type() {
      const t = peek();
      if (opt('[')) { const of = type(); eat(']'); return { k: 'arr', of }; }
      if (opt('fn')) {
        eat('('); const params = [];
        while (!at(')')) { params.push(type()); if (!opt(',')) break; }
        eat(')'); const ret = opt('->') ? type() : { k: 'void' };
        return { k: 'fn', params, ret, effects: effects() };
      }
      const name = eat('ident').value;
      // map[T]: str keys, values of type T. A bare `map` holds values of any type.
      if (name === 'map' && at('[')) { p++; const of = type(); eat(']'); return { k: 'map', of }; }
      if (['int', 'float', 'bool', 'str', 'void', 'any', 'bytes', 'file', 'map', 'ptr'].includes(name)) return { k: name };
      // `T: type` is a compile-time parameter: the function is specialized for each type passed (src/comptime.js)
      if (name === 'type') return { k: 'type', line: t.line, col: t.col };
      // C ABI types for extern signatures: Sprout sees int/float, the native backend sees the exact C type
      if (['i8', 'u8', 'i16', 'u16', 'i32', 'u32', 'i64', 'u64', 'isize', 'usize'].includes(name)) return { k: 'int', c: name };
      if (['f32', 'f64'].includes(name)) return { k: 'float', c: name };
      if (at('.') && peek(1).type === 'ident') { p++; return { k: 'struct', name: eat('ident').value, mod: name, line: t.line, col: t.col }; }   // shapes.Point
      return { k: 'struct', name, line: t.line, col: t.col };
    }
    function effects() {
      // effect specifiers come right after the signature:  fn f() -> int <fails, suspends>
      const list = [];
      if (at('<') && peek(1).type === 'ident' && ['>', ','].includes(peek(2).type)) {
        eat('<'); do list.push(eat('ident').value); while (opt(',')); eat('>');
      }
      return list;
    }
    function params() {
      eat('('); const ps = [];
      while (!at(')')) {
        const n = eat('ident');
        let inout = false, pt = { k: 'any' };
        if (opt(':')) {
          // `p: inout T` lets the function change the caller's value; the call writes `&x`
          if (at('ident') && peek().value === 'inout' && (peek(1).type === 'ident' || peek(1).type === '[')) { p++; inout = true; }
          pt = type();
        }
        ps.push({ name: n.value, type: pt, inout, line: n.line, col: n.col });
        if (!opt(',')) break;
      }
      eat(')'); return ps;
    }
    function signature() {
      const ps = params();
      const ret = opt('->') ? type() : null; // null = infer (any for untyped fns)
      const eff = effects();
      // contracts: checked at runtime, proven with `sprout verify` (src/verify.js)
      // `decreases` is for proofs only: a measure that goes down at every recursive call
      const requires = [], ensures = [], decreases = [];
      while (peek().type === 'ident' && ['requires', 'ensures', 'decreases'].includes(peek().value)) {
        const kw = toks[p++].value;
        (kw === 'requires' ? requires : kw === 'ensures' ? ensures : decreases).push(clause(kw));
      }
      return { params: ps, ret, effects: eff, requires, ensures, decreases };
    }
    function clause(kw) {
      const start = p; const t = peek();
      const e = withNoStruct(expr);
      return { kind: kw, expr: e, text: src.slice(toks[start].pos, toks[p - 1].end), line: t.line, col: t.col };
    }
    function invariants(dec) {
      const list = [];
      while (peek().type === 'ident' && (peek().value === 'invariant' || (dec && peek().value === 'decreases'))) {
        if (toks[p++].value === 'decreases') dec.push(clause('decreases')); else list.push(clause('invariant'));
      }
      return list;
    }

    function block() {
      const t = eat('{'); const stmts = []; const saved = noStruct; noStruct = false;
      while (!at('}')) { pushStmt(stmts, statement()); opt(';'); }
      eat('}'); noStruct = saved;
      return node('Block', t, { stmts });
    }

    function statement() {
      const t = peek();
      switch (t.type) {
        case 'fn': if (peek(1).type === 'ident') { p++; const name = eat('ident').value; return node('Fn', t, { name, ...signature(), body: block() }); } break;
        case 'struct': {
          p++; const name = eat('ident').value; eat('{'); const fields = [];
          while (!at('}')) { const f = eat('ident'); eat(':'); fields.push({ name: f.value, type: type(), line: f.line, col: f.col }); if (!opt(',')) break; }
          eat('}'); return node('Struct', t, { name, fields });
        }
        case 'extern': {
          // extern fn f(...)            -> host / libc
          // extern "sqlite3" fn f(...)  -> links -lsqlite3 on native builds
          // extern "z" { fn a(...); fn b(...) }
          p++; const lib = at('string') ? toks[p++].value : null;
          const one = () => { const ft = eat('fn'); const name = eat('ident').value; return node('Extern', ft, { name, lib, ...signature() }); };
          if (!opt('{')) return one();
          const items = [];
          while (!at('}')) { items.push(one()); opt(';'); }
          eat('}');
          return node('Externs', t, { items });
        }
        case 'let': case 'var': {
          p++; const name = eat('ident').value; const ty = opt(':') ? type() : null; eat('=');
          return node('Let', t, { name, mut: t.type === 'var', type: ty, value: expr() });
        }
        case 'return': { p++; const value = (at('}') || peek().nl) ? null : expr(); return node('Return', t, { value }); }
        case 'import': { p++; const n = eat('ident'); return node('Import', t, { name: n.value }); }
        case 'break': p++; return node('Break', t, {});
        case 'continue': p++; return node('Continue', t, {});
        case 'fail': p++; return node('Fail', t, {});
        case 'while': { p++; const cond = withNoStruct(expr); const decreases = []; const inv = invariants(decreases); return node('While', t, { cond, invariants: inv, decreases, body: block() }); }
        case 'for': {
          p++; const byRef = !!opt('&'); const name = eat('ident').value; eat('in');   // for &p in ps: p is the element itself
          const iter = withNoStruct(expr);
          const inv = invariants();
          return node('For', t, { name, byRef, iter, invariants: inv, body: block() });
        }
      }
      // enum Name { Case, Case(field: T, ...) }: `enum` is not reserved, only `enum Name {` starts one
      if (t.type === 'ident' && t.value === 'enum' && peek(1).type === 'ident' && peek(2).type === '{') {
        p++; const name = eat('ident').value; eat('{'); const variants = [];
        while (!at('}')) {
          const vt = eat('ident'); const fields = [];
          if (opt('(')) {
            while (!at(')')) { const f = eat('ident'); eat(':'); fields.push({ name: f.value, type: type(), line: f.line, col: f.col }); if (!opt(',')) break; }
            eat(')');
          }
          variants.push({ name: vt.value, fields, line: vt.line, col: vt.col });
          opt(',');
        }
        eat('}'); return node('Enum', t, { name, variants });
      }
      if (t.type === 'ident' && t.value === 'assert' && !['=', '.', '+=', '-=', '*='].includes(peek(1).type) && !peek(1).nl) {
        p++; return node('Assert', t, { clause: clause('assert') });
      }
      const e = expr();
      for (const op of ['=', '+=', '-=', '*=']) {
        if (at(op)) {
          // field(v, f) = x writes a field named at compile time (src/comptime.js turns it into v.<f>)
          const fieldCall = e.kind === 'Call' && e.callee.kind === 'Ident' && e.callee.name === 'field';
          if (!['Ident', 'Index', 'Field'].includes(e.kind) && !fieldCall) err('cannot assign to this expression');
          p++; return node('Assign', t, { target: e, op, value: expr() });
        }
      }
      return node('ExprStmt', t, { expr: e });
    }
    function pushStmt(list, s) { if (s.kind === 'Externs') list.push(...s.items); else list.push(s); }
    function withNoStruct(f) { const s = noStruct; noStruct = true; try { return f(); } finally { noStruct = s; } }

    function expr(level = 0) {
      if (level >= PREC.length) return unary();
      let l = expr(level + 1);
      while (PREC[level].includes(peek().type) && !peek().starts) {
        const t = toks[p++];
        const r = expr(level + 1);
        l = t.type === 'or' ? node('Or', t, { l, r })
          : t.type === '..' ? node('Range', t, { lo: l, hi: r })
            : node('Bin', t, { op: t.type, l, r });
      }
      return l;
    }
    function unary() {
      const t = peek();
      if (at('-') || at('!')) { p++; return node('Unary', t, { op: t.type, e: unary() }); }
      if (at('&')) { p++; return node('Ref', t, { e: unary() }); }   // &x: passed to an inout parameter
      return postfix(primary());
    }
    function postfix(e) {
      for (;;) {
        const t = peek();
        if (at('(') && !t.nl) {
          p++; const args = [];
          while (!at(')')) { args.push(withStruct(expr)); if (!opt(',')) break; }
          eat(')'); e = node('Call', e, { callee: e, args });
        } else if (at('[') && !t.nl) { p++; const idx = withStruct(expr); eat(']'); e = node('Index', e, { obj: e, idx }); }
        else if (at('.')) {
          p++; const name = eat('ident').value;
          // shapes.Point { x: 1 }
          if (e.kind === 'Ident' && at('{') && !noStruct && !peek().nl && /^[A-Z]/.test(name)) e = node('StructLit', e, { name, mod: e.name, fields: structFields() });
          else e = node('Field', t, { obj: e, name });
        }
        else return e;
      }
    }
    function primary() {
      const t = toks[p++];
      switch (t.type) {
        case 'int': return node('Num', t, { value: t.value, isFloat: false, raw: t.raw });
        case 'float': return node('Num', t, { value: t.value, isFloat: true });
        case 'string': return node('Str', t, { value: t.value });
        case 'true': case 'false': return node('Bool', t, { value: t.type === 'true' });
        case 'null': return node('Null', t, {});
        case '(': { const e = withStruct(expr); eat(')'); return e; }
        case '[': {
          const items = [];
          while (!at(']')) { items.push(withStruct(expr)); if (!opt(',')) break; }
          eat(']'); return node('Array', t, { items });
        }
        case '{': p--; return block();
        case 'if': return ifExpr(t);
        case 'try': { const body = block(); eat('else'); return node('Try', t, { body, else: block() }); }
        case 'sync': case 'race': return node(t.type === 'sync' ? 'Sync' : 'Race', t, { branches: block().stmts });
        case 'spawn': return node('Spawn', t, { body: block() });
        case 'comptime': {   // comptime <expr>: run while compiling; the value is baked into the program
          // comptime { ... }: evaluated by the compile-time stage (src/comptime.js), which also sees type parameters
          if (at('{')) return node('ComptimeBlock', t, { body: block() });
          const first = peek(); const e = expr();
          const endTok = peek(); const off = (tk) => lineStart[tk.line - 1] + tk.col - 1;
          return node('Comptime', t, { expr: e, src: src.slice(off(first), endTok.type === 'eof' ? src.length : off(endTok)).replace(/\s*(#[^\n]*)?\s*$/, '') });
        }
        case 'unsafe': return node('Unsafe', t, { body: block() });
        case 'fn': return node('Lambda', t, { ...signature(), body: block() });
        case 'ident':
          // forall i in lo..hi: cond / exists i in lo..hi: cond (contracts only). Not reserved:
          // only `forall name in` starts one, so `exists(path)` still calls the builtin.
          if ((t.value === 'forall' || t.value === 'exists') && peek().type === 'ident' && toks[p + 1] && toks[p + 1].type === 'in') {
            const name = toks[p++].value; p++;
            const range = withNoStruct(expr);
            if (range.kind !== 'Range') err(`${t.value} needs a range, like \`${t.value} ${name} in 0..len(xs): ...\``, t);
            eat(':');
            return node('Quant', t, { q: t.value, name, lo: range.lo, hi: range.hi, body: expr() });
          }
          // arena { ... }: a block whose structs and strings are freed all at once when it ends.
          // `arena` is not reserved: only `arena {` outside an if/while/for head starts one.
          if (t.value === 'arena' && at('{') && !noStruct) return node('Arena', t, { body: block() });
          // match value { Case(a, b) => ..., _ => ... }: `match` is not reserved either
          if (t.value === 'match' && !peek().nl && !['(', '.', '=', ',', ')', ']', '}', '[', ':', '+=', '-=', '*='].includes(peek().type) || (t.value === 'match' && at('(') && !peek().nl && looksLikeMatch())) {
            const m = matchExpr(t); if (m) return m;
          }
          if (at('{') && !noStruct && /^[A-Z]/.test(t.value)) {
            return node('StructLit', t, { name: t.value, fields: structFields() });
          }
          return node('Ident', t, { name: t.value });
      }
      p--; err(`unexpected '${t.value ?? t.type}'`);
    }
    function structFields() {
      eat('{'); const fields = [];
      while (!at('}')) { const f = eat('ident'); eat(':'); fields.push({ name: f.value, value: expr(), line: f.line, col: f.col }); if (!opt(',')) break; }
      eat('}'); return fields;
    }
    // `match (x) {` vs a call `match(x)`: a match has a '{' right after the value
    function looksLikeMatch() {
      const save = p;
      try { withNoStruct(expr); return at('{'); } catch (e) { return false; } finally { p = save; }
    }
    function matchExpr(t) {
      const save = p;
      let subj;
      try { subj = withNoStruct(expr); } catch (e) { p = save; return null; }
      if (!at('{')) { p = save; return null; }
      eat('{'); const arms = [];
      while (!at('}')) {
        const pt = peek(); let pat;
        if (pt.type === 'ident' && pt.value === '_' ) { p++; pat = { wild: true, line: pt.line, col: pt.col }; }
        else {
          let name = eat('ident').value, en = null, mod;
          if (opt('.')) { en = name; name = eat('ident').value; }
          if (en && opt('.')) { mod = en; en = name; name = eat('ident').value; }   // shapes.Kind.Big(n)
          let binds = null;
          if (opt('(')) {
            binds = [];
            while (!at(')')) { const b = eat('ident'); binds.push({ name: b.value, line: b.line, col: b.col }); if (!opt(',')) break; }
            eat(')');
          }
          pat = { en, mod, name, binds, line: pt.line, col: pt.col };
        }
        if (!at('=>')) err(`expected '=>' after the case`);
        p++;
        const body = withStruct(expr);
        arms.push({ pat, body, line: pt.line, col: pt.col });
        opt(',');
      }
      eat('}');
      return node('Match', t, { subj, arms });
    }
    function withStruct(f) { const s = noStruct; noStruct = false; try { return f(); } finally { noStruct = s; } }      // (inside brackets a `{` can only be a struct's)
    function ifExpr(t) {
      let bind = null;
      if (at('let')) { p++; bind = eat('ident').value; eat('='); }
      const cond = withNoStruct(expr);
      const then = block();
      let els = null;
      if (opt('else')) els = at('if') ? (() => { const t2 = toks[p++]; const e = ifExpr(t2); return node('Block', t2, { stmts: [node('ExprStmt', t2, { expr: e })] }); })() : block();
      return node('If', t, { bind, cond, then, else: els });
    }

    const body = [];
    while (!at('eof')) { pushStmt(body, statement()); opt(';'); }
    return { kind: 'Program', body };
  }

  V.parse = parse;
})(globalThis.Sprout = globalThis.Sprout || {});
