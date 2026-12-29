// Loops over a row that ask in every round whether they're at its edge: shared by the native and WebAssembly backends.
//
// `let l = if x == 0 { w - 1 } else { x - 1 }`: a game of life, a blur or a flood asks this for every place of its grid, but only the first
// and the last place of a row ever say yes. With that question in it, no two rounds are alike, so none can be done together, and nobody can
// say where in the list `l` is. So such a loop is done in three parts: the first round or two, the ones in the middle, and the last one or
// two. In each part the questions that have the same answer all the way are answered beforehand. The same goes for a row whose ends meet
// (`(x + 1) % w`: in the middle that's x + 1, and dividing takes long) and for one that stops at its edges (`max(x - 1, 0)`).
(function (V) {
  'use strict';
  const EDGE = 4, SIZE = 400, HUGE = 2 ** 40, SHARED = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
  const NOT_HERE = new Set(['For', 'While', 'Break', 'Lambda', 'Fn', 'Arena', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Match']);      // (a loop with one of these in it stays as it is)
  const PLAIN = new Set(['int', 'float', 'bool', 'struct', 'arr', 'bytes', 'void', 'fn', 'any', 'never']), SUMS = new Set(['len', 'min', 'max', 'abs', 'sqrt', 'floor', 'round', 'int', 'float', 'wrap_add', 'wrap_sub', 'wrap_mul']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, f)); return; } if (n.kind) f(n); for (const k in n) if (!SHARED.has(k)) walk(n[k], f); };
  const isInt = (e) => !!e.ty && e.ty.k === 'int', IS = { '<': (a) => a < 0, '<=': (a) => a <= 0, '>': (a) => a > 0, '>=': (a) => a >= 0 };
  const one = (b) => (b && b.kind === 'Block' && b.stmts.length === 1 && b.stmts[0].kind === 'ExprStmt' && !b.voidTail ? b.stmts[0].expr : null);

  // The loops that do the same as this one, or null. V.anyMiddle = true (for tests): also where nothing is gained by it.
  function split(s) {
    const { lo, hi } = s.iter, fixed = (e) => (!isInt(e) ? null : e.kind === 'Num' && Math.abs(e.value) < 2 ** 31 ? e.value : e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num' && e.e.value < 2 ** 31 ? -e.e.value : null);
    const from = fixed(lo); if (from === null || s.byRef || !s.rec || [...(s.invariants || []), ...(s.decreases || [])].some((c) => !c.proven)) return null;
    let size = 0, looks = false; const sets = new Set(), lets = new Map(), NO = {}, base0 = (e) => { while (e && (e.kind === 'Field' || e.kind === 'Ref')) e = e.kind === 'Ref' ? e.e : e.obj; return e && e.kind === 'Ident' ? e.rec : null; };
    try {
      walk(s.body, (n) => {
        if (++size > SIZE || NOT_HERE.has(n.kind)) throw NO; if (n.kind === 'Index') looks = true; if (n.kind === 'Call' && !n.callee.builtin) throw NO;
        if (!V.anyMiddle && ((n.ty && !PLAIN.has(n.ty.k)) || (n.kind === 'Call' && !SUMS.has(n.callee.name)))) throw NO;       // (with texts or maps in it, a round takes long anyway)
        if (n.kind === 'Assign') sets.add(base0(n.target)); if (n.kind === 'Ref') sets.add(base0(n)); if (n.kind === 'Let' && n.rec) lets.set(n.rec, n.value);
      });
    } catch (e) { if (e !== NO) throw e; return null; }
    if (!looks) return null;
    // Where the loop ends: `base` plus a number. It has to be the same as long as the loop runs
    const steady = (e) => (e.kind === 'Ident' ? !!e.rec && !e.rec.kind && !e.constInt && !e.modRec && isInt(e) && !sets.has(e.rec) && e.rec !== s.rec
      : e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident' && ['arr', 'bytes'].includes(e.args[0].ty.k) && !!e.args[0].rec && !sets.has(e.args[0].rec) && !V.resizes(s.body));
    const add = (e) => { if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-') || !isInt(e)) return null; const r = fixed(e.r), l = fixed(e.l); return r !== null ? [e.l, e.op === '+' ? r : -r] : l !== null && e.op === '+' ? [e.r, l] : null; };
    const last = fixed(hi), parts = add(hi), base = last !== null ? null : steady(hi) ? hi : parts && steady(parts[0]) ? parts[0] : null, more = base && base !== hi ? parts[1] : 0; if (last === null ? !base : last - from < 16) return null;
    const same = (a, b) => a.kind === b.kind && (a.kind === 'Ident' ? a.rec === b.rec : a.kind === 'Call' && a.callee.builtin && a.callee.name === 'len' && a.args[0].kind === 'Ident' && a.args[0].rec === b.args[0].rec);
    // The number e as x * (0 or 1) + end * (0 or 1) + c, or null. big: with an end near the largest number there is, working it out would stop the program (the counter never gets that far)
    const form = (e, deep = 0) => {
      if (!isInt(e) || deep > 8) return null; const n = fixed(e); if (n !== null) return { x: 0, h: 0, c: n, big: false };
      if (e.kind === 'Ident' && e.rec === s.rec) return { x: 1, h: 0, c: 0, big: false }; if (base && same(e, base)) return { x: 0, h: 1, c: -more, big: false };
      if (e.kind === 'Ident') return lets.has(e.rec) && !sets.has(e.rec) ? form(lets.get(e.rec), deep + 1) : null;
      if (e.kind !== 'Bin' || (e.op !== '+' && e.op !== '-')) return null;
      const a = form(e.l, deep + 1), b = a && form(e.r, deep + 1); if (!b || (e.op === '-' && (b.x || b.h))) return null;
      const x = a.x + b.x, h = a.h + b.h, c = e.op === '-' ? a.c - b.c : a.c + b.c; return x < 2 && h < 2 ? { x, h, c, big: a.big || b.big || (h > 0 && (x > 0 || c > 0)) } : null;
    };
    // Between what a - b lies in a part of the loop, which has x - from in part.lo and x - end in part.hi. Null: anything
    const apart = (a, b, part) => {
      const x = a.x - b.x, h = a.h - b.h, c = a.c - b.c; if (Math.abs(x) !== 1 || (h !== 0 && h !== -x)) return null;
      const seen = (d, [u, v]) => (x > 0 ? [u + d, v + d] : [d - v, d - u]); if (h) return seen(c, part.hi);
      const r = seen(c + x * from, part.lo); if (last === null) return r; const q = seen(c + x * last, part.hi); return [Math.max(r[0], q[0]), Math.min(r[1], q[1])];
    };
    const always = (o, d) => { if (!d) return null; const [u, v] = d; if (o === '==' || o === '!=') return u > 0 || v < 0 ? o === '!=' : u === 0 && v === 0 ? o === '==' : null; const a = IS[o](u); return a === IS[o](v) ? a : null; };
    // What's known about e in that part: { is: true or false }, { e: what's equal to it }, { form }, or null
    const answer = (e, part) => {
      if (e.kind === 'Bin' && (e.op === '==' || e.op === '!=' || IS[e.op]) && isInt(e.l) && isInt(e.r)) {
        const a = form(e.l), b = a && form(e.r), is = b ? always(e.op, apart(a, b, part)) : null; return is === null ? null : { is, big: a.big || b.big };
      }
      if (e.kind === 'Bin' && e.op === '%' && isInt(e)) {      // (x + 1) % end, (x + end - 1) % end
        const a = form(e.l), b = a && form(e.r); if (!b || !a.x || b.x || b.big) return null;
        for (const at of [a, { x: a.x, h: a.h - b.h, c: a.c - b.c }]) if (!at.h && always('>=', apart(at, { x: 0, h: 0, c: 0 }, part)) && always('<', apart(at, b, part))) return { form: at, big: a.big };
      }
      if (e.kind === 'Call' && e.callee.builtin && (e.callee.name === 'min' || e.callee.name === 'max') && e.args.length === 2 && isInt(e)) {
        const [a, b] = e.args.map((x) => form(x)), d = a && b && apart(a, b, part), up = d && (always('<=', d) ? 0 : always('>=', d) ? 1 : -1); if (!d || up < 0) return null;
        return { e: e.args[e.callee.name === 'min' ? up : 1 - up], big: a.big || b.big };
      }
      return null;
    };
    // How many rounds are the edges? As few as answer the most questions
    const middle = (k1, k2) => ({ lo: [k1, Infinity], hi: [-Infinity, -1 - k2] }); let k1 = 0, k2 = 0, guard = false, some = false;
    walk(s.body, (n) => {
      if (n.kind !== 'Bin' && n.kind !== 'Call') return; let best = null;
      for (let i = 0; i <= EDGE; i++) for (let j = 0; j <= EDGE; j++) { const r = answer(n, middle(i, j)); if (r && (!best || i + j < best.i + best.j)) best = { i, j, big: r.big }; }
      if (best) { some = true; k1 = Math.max(k1, best.i); k2 = Math.max(k2, best.j); guard = guard || best.big; }
    });
    if (!some) return null;
    // ---- the parts
    const INT = lo.ty, BOOL = { k: 'bool' }, at = { line: s.line, col: s.col }, num = (v) => (v < 0 ? { ...at, kind: 'Unary', op: '-', e: num(-v), fails: false, ty: INT } : { ...at, kind: 'Num', value: v, raw: String(v), isFloat: false, ty: INT });
    const copy = (e) => (e.kind === 'Call' ? { ...e, args: e.args.map(copy) } : e.kind === 'Unary' ? { ...e, e: copy(e.e) } : e.kind === 'Bin' ? { ...e, l: copy(e.l), r: copy(e.r) } : { ...e }), end = () => copy(hi);
    const bin = (op, l, r, ty) => ({ ...at, kind: 'Bin', op, l, r, fails: false, ty }), block = (e) => ({ ...at, kind: 'Block', stmts: [{ ...at, kind: 'ExprStmt', expr: e }], ty: e.ty });
    const less = (a, b) => ({ ...at, kind: 'Call', callee: { ...at, kind: 'Ident', name: 'min', builtin: true, ty: { k: 'fn', params: [], ret: INT, effects: ['pure'] } }, args: [a, b], target: 'builtin', fails: false, ty: INT });
    const first = () => (!k1 ? num(from) : last !== null ? num(from + k1) : less(end(), num(from + k1))), enough = () => { const c = bin('>', end(), num(from + k1 + k2), BOOL); return guard ? bin('&&', c, bin('<', end(), num(HUGE), BOOL), BOOL) : c; };
    const second = () => (last !== null ? num(last - k2) : { ...at, kind: 'If', bind: null, cond: enough(), then: block(k2 ? bin('-', end(), num(k2), INT) : end()), else: block(first()), condFails: false, ty: INT });      // the middle goes from `first` to `second` (known numbers are always far enough apart)
    const out = [], rest = k2 > 0 || guard, put = (a, b, part, says, edge) => out.push(made(part, { kind: 'Range', lo: a, hi: b, says }, edge));       // says: between those x lies
    if (k1) put(num(from), first(), { lo: [0, k1 - 1], hi: [-Infinity, -1] }, { lo: num(from), hi: end() }, true);
    put(first(), rest ? second() : end(), middle(k1, k2), { lo: num(from + k1), hi: k2 ? bin('-', end(), num(k2), INT) : end() }, false);
    if (rest) put(second(), end(), { lo: [k1, Infinity], hi: guard ? [-Infinity, -1] : [-k2, -1] }, { lo: num(from + k1), hi: end() }, true);
    return out;

    // A copy of the loop, with variables of its own, and the questions answered that this part has an answer for
    function made(part, iter, edge) {
      const own = new Map([[s.rec, { ...s.rec }]]); walk(s.body, (n) => { if ((n.kind === 'Let' || n.bind) && n.rec) own.set(n.rec, { ...n.rec }); });
      const plain = (v) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
      const all = (n) => {
        const o = { ...n };
        for (const k in n) { const v = n[k]; if (k === 'rec') { if (own.has(v)) o.rec = own.get(v); } else if (!SHARED.has(k) && v && typeof v === 'object') o[k] = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? put(x) : x)) : plain(v) ? put(v) : v; }
        return o;
      };
      const put = (n) => {
        const known = n.kind === 'Bin' || n.kind === 'Call' ? answer(n, part) : null, a = known && known.big && edge ? null : known;       // (at the edges nobody asked how large the end is)
        if (a && a.is !== undefined) return { line: n.line, col: n.col, kind: 'Bool', value: a.is, ty: n.ty };
        if (a && a.e) return put(a.e);
        if (a) { const x = { ...at, kind: 'Ident', name: s.name, rec: own.get(s.rec), ty: INT }, c = a.form.c; return c ? { ...bin(c < 0 ? '-' : '+', x, num(Math.abs(c)), INT), line: n.line, col: n.col, sure: true } : { ...x, sure: true }; }
        switch (n.kind) {
          case 'Or': { const l = put(n.l); return l.sure ? l : { ...n, l, r: put(n.r) }; }           // (a % b can fail, x + 1 can't)
          case 'Unary': if (n.op === '!') { const e = put(n.e); return e.kind === 'Bool' ? { ...e, value: !e.value } : { ...n, e }; } break;
          case 'Bin': if (n.op === '&&' || n.op === '||') { const l = put(n.l), yes = n.op === '&&'; if (l.kind === 'Bool') return l.value === yes ? put(n.r) : l; const r = put(n.r); return r.kind === 'Bool' && r.value === yes ? l : { ...n, l, r }; } break;
          case 'If': {
            if (n.bind) break; const c = put(n.cond); if (c.kind !== 'Bool') return { ...n, cond: c, then: put(n.then), else: n.else ? put(n.else) : n.else };
            const b = c.value ? n.then : n.else; if (!b) return { line: n.line, col: n.col, kind: 'Block', stmts: [], ty: n.ty };
            const r = put(b), v = one(r); return v && v.ty && n.ty && v.ty.k === n.ty.k && v.kind !== 'If' ? v : r;
          }
        }
        return all(n);
      };
      return { ...s, iter, rec: own.get(s.rec), body: put(s.body), ...(edge ? { edge: true } : {}) };
    }
  }
  // f(), while every loop in `prog` that has something to gain by it is in parts. What's worked out in there about the program (see ranges.js,
  // places.js) stays true of the program as written, but knows more about these loops than that would.
  const known = new WeakMap();
  V.withMiddles = (prog, f) => V.withInline(prog, () => V.withFields(prog, () => withParts(prog, () => V.withLonger(prog, f))));      // (by then, small functions stand in the loops that call them: src/inline.js. And what the loops use of structs has a name of its own: src/fields.js. After that, loops that make a list longer go a block at a time: src/longer.js)
  function withParts(prog, f) {
    const undo = [], seen = new Set();
    const look = (n) => {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { n.forEach(look); return; }
      if (n.kind === 'Import') { look(n.module); return; } for (const k in n) if (!SHARED.has(k)) look(n[k]);
      const at = n.kind === 'Program' ? 'body' : 'stmts'; if (!Array.isArray(n[at])) return;
      const to = n[at].map((s) => { if (s.kind !== 'For' || s.iter.kind !== 'Range' || s.iter.says) return s; if (!known.has(s)) known.set(s, split(s)); return known.get(s) || s; });
      if (to.some(Array.isArray)) { undo.push([n, at, n[at]]); n[at] = to.flat(); }
    };
    if (!V.noMiddle) look(prog); V.treeChanged();
    try { return f(); } finally { for (const [n, at, was] of undo) n[at] = was; V.treeChanged(); }
  }
})(globalThis.Sprout = globalThis.Sprout || {});
