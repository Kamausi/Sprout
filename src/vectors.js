// A stretch of rounds of a loop over whole numbers in WebAssembly, two rounds in each vector. stretch.js says which loops can do that;
// wasm.js calls the function that this writes, and does the rest of the rounds as written.
(function (V) {
  'use strict';
  const F64 = 0x7c, I32 = 0x7f, I64 = 0x7e, V128 = 0x7b, EMPTY = 0x40, SAFE = 2 ** 53 - 1, TYPE = { int: I64, float: F64, bool: I32 }, isInt = (e) => !!e.ty && e.ty.k === 'int';
  // vector instructions, by number
  const LOAD = 0, SPLATTED = 10, STORE = 11, SHUFFLE = 13, LANE = 87, ONE = 93, SPLAT = { int: 18, float: 20 }, NOT = 77, AND = 78, ANDNOT = 79, OR = 80, XOR = 81, SELECT = 82, ANY = 83, ALL = 195, OUT = 29, IN = 30;
  const NEG = 193, SHL = 203, SHR = 204, USHR = 205, ADD = 206, SUB = 209, MUL = 213, MUL32 = 220, TRUNC = 122, FABS = 236, FNEG = 237, SQRT = 239, FADD = 240, FSUB = 241, FMUL = 242, FDIV = 243, FMIN = 244, FMAX = 245, PMIN = 246, PMAX = 247;
  const CMP = { '==': [214, 71], '!=': [215, 72], '<': [216, 73], '>': [217, 74], '<=': [218, 75], '>=': [219, 76] };
  // MAGIC: a whole number from -2^51 to 2^51 added to it stands in the lowest bits of the float, so one addition and one subtraction make a
  // float of an int, or the other way round. HIGH: added to an int, its bits are those of a float above 0, and those floats come in the same order.
  const MAGIC = 6755399441055744, HIGH = 2n ** 62n, NO = {};
  const made = (map, key, f) => { if (!map.has(key)) map.set(key, f()); return map.get(key); };
  // c as a few powers of two, added up or taken away: [[1, 3], [-1, 0]] is 7
  const powers = (c) => { const out = []; for (let k = 0; c; k++, c /= 2) if (c % 2) { const d = c % 4 === 1 ? 1 : -1; out.unshift([d, k]); c -= d; } return out; };
  // 1 / c, rounded up: x times that is never below x / c, and above it by less than 1 / c as long as x is at most 2^51. So cutting off what comes after the point gives x / c exactly.
  const inverse = (c) => {
    const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, 1 / c); const b = v.getBigUint64(0), e = Number(b >> 52n);
    if (((b & (1n << 52n) - 1n) | 1n << 52n) * BigInt(c) < 1n << BigInt(1075 - e)) v.setBigUint64(0, b + 1n); return v.getFloat64(0);
  };

  // k: T, env, typeOf as in wasm.js, and how it writes numbers. Returns { index, args, outs }: the function's number, what it's given (one after
  // another: { data } or { len } of a list, { e }: what this expression from outside the loop gives, { rec }: a variable that the loop
  // changes, { from } and { top }: the rounds), and the variables it hands back, followed by how far it got. Null if something here is beyond it.
  // It does at most STRETCH rounds, a block at a time: a block counts if every number it read turned out to be small enough, and what
  // it's to hand back fits. There are no branches in a round. What's under an `if` is worked out for every round, and a mask says for which it counts.
  V.wasmStretch = function (s, plan, k) {
    const a = write(s, plan, k), more = plan.tighter && plan.tighter(), b = more && write(s, more, k), best = b && (!a || b.size < 0.9 * a.size) ? b : a;
    return best && best.finish();
  };
  function write(s, plan, { T, env, typeOf, leb: { uleb, sleb, sleb64, f64, vec } }) {
    const { R } = env, { bounds, spotOf, reads } = plan, params = [], locals = [], overList = s.iter.kind !== 'Range', ids = new Map(), id = (x) => made(ids, x, () => ids.size);
    let code = [], size = 0; const labels = [], once = [], body = [], op = (...b) => { for (const x of b) code.push(x); }, sd = (n, ...imm) => { size++; op(0xfd, ...uleb(n), ...imm); };
    const local = (t = V128) => { const l = { t }; locals.push(l); return l; }, param = (t, arg) => { const l = { t, arg }; params.push(l); return l; };
    const get = (...ls) => ls.forEach((l) => code.push(0x20, l)), set = (l) => code.push(0x21, l), tee = (l) => code.push(0x22, l), i32 = (n) => op(0x41, ...sleb(n)), i64 = (n) => op(0x42, ...sleb64(n));
    const inside = (f, to = []) => { const had = code; code = to; f(); code = had; return to; }, put = (x) => { for (const b of x) code.push(b); };
    const open = (kind, f) => { const l = {}; op(kind, EMPTY); labels.push(l); f(l); labels.pop(); op(0x0b); }, block = (f) => open(0x02, f), loop = (f) => open(0x03, f), back = (l) => op(0x0d, labels.length - 1 - labels.lastIndexOf(l));
    // ---- what comes from outside: as it's given, and in both lanes of a vector. Those are made once, before the rounds.
    const datas = new Map(), lens = new Map(), outer = new Map(), fixed = new Map(), data = (rec) => made(datas, rec || null, () => param(I32, { data: rec })), len = (rec) => made(lens, rec, () => param(I64, { len: rec }));
    const text = (e) => (e.kind === 'Field' ? text(e.obj) + '.' + e.name : e.kind === 'Call' ? '#' + id(e.args[0].rec) : id(e.rec)), given = (e) => (e.kind === 'Call' ? len(e.args[0].rec) : made(outer, text(e), () => param(TYPE[e.ty.k], { e })));
    const steady = (key, f) => made(fixed, key, () => { const l = local(); inside(() => { f(); set(l); }, once); return l; });
    const num = (n, kind = 'int') => steady(kind + (Object.is(n, -0) ? '-0' : n), () => { if (kind === 'float') op(0x44, ...f64(Number(n))); else i64(n); sd(SPLAT[kind]); });
    const wide = (e) => steady('v' + text(e), () => { const bool = e.ty.k === 'bool'; if (bool) i64(0); get(given(e)); if (bool) op(0xad, 0x7d); sd(SPLAT[e.ty.k] || SPLAT.int); });
    const toFloat = () => { get(num(MAGIC, 'float')); sd(ADD); get(num(MAGIC, 'float')); sd(FSUB); }, toInt = () => { get(num(MAGIC, 'float')); sd(FADD); get(num(MAGIC, 'float')); sd(SUB); };
    const running = new Map(plan.changes.map((rec) => [rec, { rec, kind: plan.kinds.get(rec), at: param(TYPE[rec.type.k], { rec }), to: local(TYPE[rec.type.k]), acc: [] }]));
    if ([...running.values()].some((r) => r.kind === 'odd')) return null;
    const alone = new Map();         // fields of structs from outside that have to be small
    const from = param(I64, { from: true }), top = param(I64, { top: true }), n = local(I64), turns = local(I32), here = local(I32), k = local(I32), seen = local(), iv = local(), look = plan.top > 0;
    const assigned = new Set(), lets = new Map(); V.laneWalk(s.body, (x) => { if (x.kind === 'Assign' && x.target.kind === 'Ident') assigned.add(x.target.rec); if (x.kind === 'Let') lets.set(x.rec, x.value); });
    // is this a number that's looked at, and so at least -2^31 and less than 2^31 if 2^31 is the most it can be?
    const tested = (e) => reads.has(e) || (e.kind === 'Or' && tested(e.l)) || (e.kind === 'Ident' && !!e.rec && (e.rec === s.rec ? plan.item || !overList : lets.has(e.rec) ? !assigned.has(e.rec) && tested(lets.get(e.rec)) : plan.limits.some(([r]) => r === e.rec)));
    // ---- lists: a pointer for each place, which moves on with the rounds if the place does
    const ITEM = { obj: { rec: s.iter.kind === 'Ident' ? s.iter.rec : null, ty: s.iter.ty }, moves: true, terms: [], sure: true }, pointers = new Map();
    const leaves = (at) => { const t = at.obj.ty.of; if (t.k === 'bool') throw NO; return T.flat(t); };
    const scalar = (e) => {
      if (e.kind === 'Num') i64(e.raw || e.value); else if (e.kind === 'Unary') { i64(0); scalar(e.e); op(0x7d); } else if (e.kind === 'Bin') { scalar(e.l); scalar(e.r); op({ '+': 0x7c, '-': 0x7d, '*': 0x7e }[e.op]); } else get(given(e));
    };
    const pointer = (at) => made(pointers, at, () => {        // test: is it there, in all of these rounds? n: for how many it is
      const p = local(I32), stride = 8 * leaves(at).length, x = local(I64), room = () => { get(len(at.obj.rec), x); op(0x7d); };
      const test = inside(() => {
        if (at.moves) get(from); else i64(0); for (const t of at.terms) { scalar(t.e); op(t.minus ? 0x7d : 0x7c); } set(x); if (at.sure) return;
        get(x, len(at.obj.rec)); op(0x5a, 0x0d, 0); if (at.moves) { room(); get(n); room(); get(n); op(0x54, 0x1b); set(n); }
      });
      inside(() => { get(data(at.obj.rec), x); op(0xa7); i32(stride); op(0x6c, 0x6a); set(p); }, once); return { p, stride, test, x };
    });
    const where = (e) => {      // a number, a struct or a field of one that's in a list: { at, leaf }
      if (e.kind === 'Field') { const w = where(e.obj); return w && { at: w.at, leaf: w.leaf + T.fieldRange(e.obj.ty, e.name)[0] }; }
      if (e.kind === 'Index') return { at: spotOf.get(e), leaf: 0 }; if (overList && e.rec === s.rec) return { at: ITEM, leaf: 0 }; return own.get(e.rec) || null;
    };
    // ---- masks: null, or all bits on in the lanes that it's for. Worked out where they're first used (a round is one straight line).
    let h, cache, cond, on, masks, checked, ahead = null, counts = false; const own = new Map(), homes = new Map(), steadied = new Set(), asked = new Map(), costs = new Map();
    const mask = (make) => ({ make, l: null }), use = (m) => { if (m.l) get(m.l); else { m.make(); m.l = local(); tee(m.l); } };
    const both = (a, b) => (!a ? b : !b || a === b ? a : made(made(masks, a, () => new Map()), b, () => mask(() => { use(a); use(b); sd(AND); }))), full = () => both(cond, on), without = (a, b) => mask(() => { if (a) { use(a); use(b); sd(ANDNOT); } else { use(b); sd(NOT); } });
    const under = (c, f) => { const had = cond; cond = both(cond, c); f(); cond = had; }, otherwise = (c, f) => { const had = cond; cond = without(cond, c); f(); cond = had; }, asMask = (e) => { const l = local(); raw(e); set(l); return { l }; };
    // ---- numbers: I is a whole number as an int, F as a float that is exactly that. Whichever is asked for first is worked out, and the other from that one.
    const I = (v) => { if (!v.I) { v.I = local(); get(v.F); toInt(); set(v.I); } return v.I; }, F = (v) => { if (!v.F) { v.F = local(); get(v.I); toFloat(); set(v.F); } return v.F; };
    const load = ({ at, leaf }) => made(cache, id(at) + '.' + leaf, () => {
      const kind = leaves(at)[leaf].k, l = local(), out = { I: null, F: null, at: null }; if (!TYPE[kind]) throw NO; out[kind === 'int' ? 'I' : 'at'] = l;
      const flag = () => { if (kind === 'bool') { get(num(0)); sd(CMP['!='][0]); } };
      if (!at.moves) { out[kind === 'int' ? 'I' : 'at'] = steady('at' + id(at) + '.' + leaf, () => { const { p } = pointer(at); get(p); sd(SPLATTED, 3, ...uleb(8 * leaf)); flag(); }); return out; }
      const { p, stride } = ahead ? ahead(at) : pointer(at), off = 8 * leaf + 2 * h * stride; get(p);
      if (stride === 8) sd(LOAD, 3, ...uleb(off)); else { sd(ONE, 3, ...uleb(off)); set(l); get(p, l); sd(LANE, 3, ...uleb(off + stride), 1); } flag(); set(l); return out;
    });
    const check = (l, m) => { get(l, num(plan.top)); sd(ADD); if (m) { use(m); sd(AND); } get(seen); sd(OR); set(seen); };
    const small = (w) => {      // this number has to be. One that stays the same is looked at once; the others here, or before the block starts.
      const key = id(w.at) + '.' + w.leaf; if (!look || checked.has(key) || steadied.has(key)) return;
      if (!w.at.moves) { const { I: l } = load(w); steadied.add(key); inside(() => check(l, null), once); } else if (plan.first) asked.set(key, w); else { const m = full(); check(load(w).I, m); if (!m) checked.add(key); }
    };
    const power = (e) => (e.kind === 'Num' && Number.isInteger(Math.log2(Number(e.value))) ? Math.log2(Number(e.value)) : -1), fixedNum = (e) => (e.kind === 'Num' ? Number(e.value) : e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num' ? -Number(e.e.value) : NaN);
    const fromZero = (e) => (e.kind === 'Num' ? Number(e.value) : R.of(e)[0]) >= 0, half = (e) => bounds.get(e) < 2 ** 31 || (bounds.get(e) === 2 ** 31 && tested(e)), low = (e) => (e.kind === 'Num' ? Number(e.value) : R.of(e)[1]) < 2 ** 31 && fromZero(e);
    const last = (b) => { if (b.kind !== 'Block') return b; const x = b.stmts[b.stmts.length - 1]; return x && x.kind === 'ExprStmt' && !b.voidTail ? x.expr : null; }, only = (b) => (b.kind !== 'Block' ? b : b.stmts.length === 1 ? last(b) : null);
    const like = (a, b) => (a.kind === 'Ident' ? b.kind === 'Ident' && a.rec === b.rec : a.kind === 'Index' && b.kind === 'Index' && spotOf.get(a) === spotOf.get(b)), zero = (b) => { const e = b && only(b); return !!e && e.kind === 'Num' && Number(e.value) === 0; };
    const minus = (a, b) => { a = a && only(a); b = b && only(b); if (!a || !b) return false; const x = a.kind === 'Unary' && a.op === '-' ? a.e : a.kind === 'Bin' && a.op === '-' && isInt(a) && zero(a.l) ? a.r : null; return !!x && like(x, b); };       // a is -b
    // how many instructions a whole number takes, as an int and as a float: [this way itself, or by way of the other one]
    const NEVER = Infinity, close = (e) => bounds.get(e) <= 2 ** 51, exact = (e) => bounds.get(e) <= SAFE;
    const cost = (e) => { if (!e) return { i: 0, f: 0, i0: 0, f0: 0 }; return made(costs, e, () => { const [i0, f0] = weigh(e), by = close(e) ? 2 : NEVER; return { i0, f0, i: Math.min(i0, f0 + by), f: Math.min(f0, i0 + by) }; }); };
    const weigh = (e) => {
      const two = (a, b, i, f) => { const x = cost(a), y = cost(b); return [x.i + y.i + i, exact(e) ? x.f + y.f + f : NEVER]; }, any = (v) => [v.I ? 0 : 2, v.F ? 0 : close(e) ? 2 : NEVER];
      switch (e.kind) {
        case 'Num': return [0, exact(e) ? 0 : NEVER];
        case 'Ident': { if (overList && e.rec === s.rec) return any(load({ at: ITEM, leaf: 0 })); const v = own.get(e.rec); return v && !assigned.has(e.rec) ? any(v) : [0, v || e.rec === s.rec || running.has(e.rec) || !close(e) ? NEVER : 0]; }
        case 'Index': case 'Field': { const w = where(e); return w ? any(load(w)) : [0, close(e) ? 0 : NEVER]; }
        case 'Unary': if (e.e.kind === 'Num') return [0, exact(e) ? 0 : NEVER]; return two(e.e, null, 1, 1);
        case 'Or': return two(e.l, null, 0, 0);
        case 'Block': case 'Try': { const x = cost(last(e.kind === 'Try' ? e.body : e)); return [x.i, x.f]; }
        case 'If': return minus(e.then, e.else) || minus(e.else, e.then) ? [2 + cost(only(e.then)).i, NEVER] : two(last(e.then), last(e.else), zero(e.then) || zero(e.else) ? 1 : 3, zero(e.then) || zero(e.else) ? 1 : 3);
        case 'Call': return e.callee.name === 'len' ? [0, NEVER] : e.args.length > 1 ? two(e.args[0], e.args[1], 4, 1) : two(e.args[0], null, 0, 0);
      }
      const { l, r, op: o } = e, p = power(r);
      switch (o) {
        case '+': case '-': return two(l, r, 1, 1);
        case '*': return two(l, r, multiply(l, r).cost, 1);
        case '/': return p < 0 ? [NEVER, cost(l).f + 3] : [cost(l).i + (!p ? 0 : fromZero(l) ? 1 : 7), cost(l).f + 3];
        case '%': return p < 0 ? [NEVER, cost(l).f + 5] : [cost(l).i + (fromZero(l) ? 1 : 5), NEVER];
      }
      return [cost(l).i + cost(r).i + 1, NEVER];
    };
    // a times b as ints: by shifting and adding for some numbers, or 32 bits times 32 bits, or all 64
    const multiply = (a, b) => {
      const c = Number.isNaN(fixedNum(b)) ? fixedNum(a) : fixedNum(b), x = c === fixedNum(b) ? a : b, ps = Number.isNaN(c) || !c ? null : powers(Math.abs(c));
      if (ps && ps.length <= 3) return { cost: ps.filter(([, k]) => k).length + ps.length - 1 + (c < 0 ? 1 : 0), emit: () => {
        const l = local(); int(x); set(l); if (c < 0) get(num(0)); ps.forEach(([d, k], i) => { get(l); if (k) { i32(k); sd(SHL); } if (i) sd(d > 0 ? ADD : SUB); }); if (c < 0) sd(SUB); } };
      if (!half(a) || !half(b)) return { cost: 8, emit: () => { int(a); int(b); sd(MUL); } };
      const squeeze = (l) => { get(l, l); sd(SHUFFLE, 0, 1, 2, 3, 8, 9, 10, 11, 0, 1, 2, 3, 8, 9, 10, 11); }, side = (e) => { const c = fixedNum(e); if (!Number.isNaN(c)) { get(steady('low' + c, () => squeeze(num(c)))); return; } const l = local(); int(e); set(l); squeeze(l); };
      return { cost: like(a, b) ? 4 : 6, emit: () => { side(a); if (like(a, b)) { const l = local(); set(l); get(l, l); } else side(b); sd(MUL32); } };
    };
    const int = (e) => { const c = cost(e); if (c.i < c.i0) { float0(e); toInt(); } else int0(e); }, float = (e) => { const c = cost(e); if (c.f < c.f0) { int0(e); toFloat(); } else float0(e); };
    const known = (e) => (e.kind === 'Num' ? (e.raw || e.value) : e.kind === 'Unary' ? -BigInt(e.e.raw || e.e.value) : null);
    // `v`: a number that's in a list, or one that a round made: { I, F }, or { at } if it isn't a whole number
    const find = (e) => {
      if (e.kind === 'Ident') { if (overList && e.rec === s.rec) { const w = { at: ITEM, leaf: 0 }; if (plan.item) small(w); return load(w); } return own.get(e.rec) || null; }
      if (e.kind !== 'Index' && e.kind !== 'Field') return null; const w = where(e); if (reads.has(e)) { if (w) small(w); else alone.set(text(e), e); } return w && load(w);
    };
    const int0 = (e) => {
      const v = find(e); if (v) { get(I(v)); return; }
      switch (e.kind) {
        case 'Num': get(num(known(e))); return;
        case 'Ident': if (e.constInt) throw NO; if (e.rec === s.rec) { counts = true; get(iv); } else get(running.has(e.rec) ? running.get(e.rec).acc[h] : wide(e)); return;
        case 'Field': get(wide(e)); return;
        case 'Unary': if (e.e.kind === 'Num') { get(num(known(e))); return; } int(e.e); sd(NEG); return;
        case 'If': either(e, 'I'); return;
        case 'Call':
          if (e.callee.name === 'len') { get(wide(e)); return; } if (e.callee.name.startsWith('wrap_')) throw NO; if (e.args.length < 2) { int(e.args[0]); return; }
          { const [a, b] = e.args.map((x) => { int(x); const l = local(); set(l); return l; }); get(a, b, a, b); sd(CMP[e.callee.name === 'min' ? '<' : '>'][0]); sd(SELECT); } return;
        case 'Bin': break;
        default: through(e, 'I'); return;
      }
      const { l, r, op: o } = e, p = power(r);
      switch (o) {
        case '+': case '-': int(l); int(r); sd(o === '+' ? ADD : SUB); return;
        case '*': multiply(l, r).emit(); return;
        case '/': case '%': {
          if (fromZero(l)) { int(l); if (o === '%') { get(num(2 ** p - 1)); sd(AND); } else if (p) { i32(p); sd(USHR); } return; }
          if (!p) { if (o === '/') int(l); else get(num(0)); return; }
          const x = local(); int(l); set(x); if (o === '%') get(x); get(x, x, num(0)); sd(CMP['<'][0]); i32(64 - p); sd(USHR); sd(ADD);       // below 0, 2^p - 1 more: then it's rounded towards 0
          if (o === '/') { i32(p); sd(SHR); } else { get(num(-(2 ** p))); sd(AND); sd(SUB); } return;
        }
        case '&': if (!low(l) && !low(r) && !(half(l) && half(r))) throw NO; int(l); int(r); sd(AND); return;
        case '|': case '^': if (!half(l) || !half(r)) throw NO; int(l); int(r); sd(o === '|' ? OR : XOR); return;
        case '>>>': { const by = r.kind === 'Num' ? Number(r.value) : -1; if (!(by >= 0 && by < 32)) throw NO; int(l); get(num(2 ** 32 - 1)); sd(AND); if (by) { i32(by); sd(USHR); } return; }
        case '<<': case '>>': {
          const by = r.kind === 'Num' ? Number(r.value) : -1; if (!(by >= 0 && by < 32) || !half(l) || (o === '<<' && !(bounds.get(l) * 2 ** by < 2 ** 31))) throw NO;
          int(l); if (by) { i32(by); sd(o === '<<' ? SHL : fromZero(l) ? USHR : SHR); } return;
        }
      }
      throw NO;
    };
    const float0 = (e) => {       // (0 can come out as -0 here)
      const v = find(e); if (v) { get(F(v)); return; }
      switch (e.kind) {
        case 'Num': get(num(Number(known(e)), 'float')); return;
        case 'Ident': case 'Field': get(steady('f' + text(e), () => { get(wide(e)); toFloat(); })); return;
        case 'Unary': if (e.e.kind === 'Num') { get(num(Number(known(e)), 'float')); return; } get(num(0, 'float')); float(e.e); sd(FSUB); return;
        case 'If': either(e, 'F'); return;
        case 'Call': float(e.args[0]); if (e.args.length > 1) { float(e.args[1]); sd(e.callee.name === 'min' ? PMIN : PMAX); } return;
        case 'Bin': break;
        default: through(e, 'F'); return;
      }
      const { l, r, op: o } = e; float(l); if (o === '+' || o === '-' || o === '*') { float(r); sd({ '+': FADD, '-': FSUB, '*': FMUL }[o]); return; }
      const c = Number(r.value), divide = () => { get(num(inverse(c), 'float')); sd(FMUL); sd(TRUNC); }; if (o === '/') { divide(); return; }
      const f = local(); set(f); get(f, f); divide(); get(num(c, 'float')); sd(FMUL); sd(FSUB);
    };
    // Any value: a float as it is, a bool as a mask. `mode`: 'I' and 'F' for whole numbers as above, 'D' for a real float (an int is made into one), 'B' for a bool
    const modeOf = (type) => ({ int: 'I', float: 'D', bool: 'B' }[type.k]), value = (e, mode) => { if (mode === 'I') int(e); else if (mode === 'F') float(e); else if (mode === 'D' && isInt(e)) { const c = cost(e); float(e); if (c.f === c.f0 && Number.isNaN(fixedNum(e))) { get(num(0, 'float')); sd(FADD); } } else raw(e); };
    const through = (e, mode) => { if (e.kind === 'Or') value(e.l, mode); else if (e.kind === 'Block') tail(e, mode); else if (e.kind === 'Try') tail(e.body, mode); else throw NO; };
    const either = (e, mode) => {
      const c = asMask(e.cond), a = () => under(c, () => tail(e.then, mode)), b = () => otherwise(c, () => tail(e.else, mode));
      if (mode === 'I' && minus(e.then, e.else)) { b(); get(c.l); sd(XOR); get(c.l); sd(SUB); return; } if (mode === 'I' && minus(e.else, e.then)) { const d = local(); get(c.l); sd(NOT); set(d); a(); get(d); sd(XOR); get(d); sd(SUB); return; }
      if (zero(e.else)) { a(); get(c.l); sd(AND); return; } if (zero(e.then)) { b(); get(c.l); sd(ANDNOT); return; }
      const x = local(), y = local(); a(); set(x); b(); set(y); get(x, y, c.l); sd(SELECT);
    };
    const raw = (e) => {
      if (isInt(e)) { int(e); return; }
      const v = find(e); if (v) { get(v.at); return; }
      switch (e.kind) {
        case 'Num': get(num(Number(e.value), 'float')); return;
        case 'Bool': get(num(e.value ? -1 : 0)); return;
        case 'Ident': if (e.constPI) { get(num(Math.PI, 'float')); return; } get(running.has(e.rec) ? running.get(e.rec).acc[h] : wide(e)); return;
        case 'Field': get(wide(e)); return;
        case 'Unary': if (e.op === '-' && e.e.kind === 'Num') { get(num(-Number(e.e.value), 'float')); return; } raw(e.e); sd(e.op === '!' ? NOT : FNEG); return;
        case 'If': either(e, modeOf(e.ty)); return;
        case 'Call': { const f = e.callee.name, number = (x) => (x.kind === 'Unary' && x.op === '-' ? number(x.e) : x.kind === 'Num' && x.value !== 0), quick = e.args.length > 1 && [0, 1].find((i) => number(e.args[1 - i])); if (quick !== undefined && quick !== false) { value(e.args[quick], 'D'); value(e.args[1 - quick], 'D'); sd(f === 'min' ? PMIN : PMAX); return; }      // (one look is enough if one of them is a number, and not 0: that has to come second)
          for (const a of e.args) value(a, 'D'); if (e.args.length > 1) sd(f === 'min' ? FMIN : FMAX); else if (f === 'sqrt') sd(SQRT); else if (f === 'abs') sd(FABS); return; }
        case 'Bin': break;
        default: through(e, modeOf(e.ty)); return;
      }
      const { l, r, op: o } = e;
      if (o === '&&' || o === '||') { const a = asMask(l); (o === '&&' ? under : otherwise)(a, () => { get(a.l); raw(r); }); sd(o === '&&' ? AND : OR); return; }
      if (!CMP[o]) { if (o === '%') throw NO; value(l, 'D'); value(r, 'D'); sd({ '+': FADD, '-': FSUB, '*': FMUL, '/': FDIV }[o]); return; }
      if (l.ty.k === 'bool') { raw(l); raw(r); sd(CMP[o][0]); return; } if (!isInt(l) || !isInt(r)) { value(l, 'D'); value(r, 'D'); sd(CMP[o][1]); return; }
      const c = l.kind === 'Bin' && l.op === '%' && r.kind === 'Num' && (o === '==' || o === '!=') ? Number(r.value) : -1, p = c >= 0 ? power(l.r) : -1;
      if (p >= 0) { int(l.l); get(num(c && !fromZero(l.l) ? BigInt.asIntN(64, 1n << 63n | BigInt(2 ** p - 1)) : 2 ** p - 1)); sd(AND); get(num(c)); sd(CMP[o][0]); return; }      // are these its last bits (and it's above 0)?
      if (cost(l).f + cost(r).f < cost(l).i + cost(r).i) { float(l); float(r); sd(CMP[o][1]); } else { int(l); int(r); sd(CMP[o][0]); }
    };
    const tail = (b, mode) => { if (b.kind !== 'Block') { value(b, mode); return; } const l = last(b); for (const x of b.stmts) if (!l || x.expr !== l) st(x); if (l) value(l, mode); else get(num(0)); };       // (it goes on with the next round: any number will do)
    // `if x > m { m = x }` and `m = max(m, x)`: what m is measured against
    const extreme = (x) => {
      const max = (r) => r && (r.kind === 'max' || r.kind === 'min') && r; if (x.kind === 'Assign') { const r = max(running.get(x.target.rec)); return r && { r, e: x.value.args.find((a) => a.kind !== 'Ident' || a.rec !== r.rec) }; }
      const c = x.kind === 'ExprStmt' && x.expr.kind === 'If' && x.expr.cond, r = c && c.kind === 'Bin' && [c.l, c.r].map((y) => y.kind === 'Ident' && max(running.get(y.rec))).find((y) => y); return r && { r, e: x.expr.then.stmts[0].value };
    };
    const st = (x) => {
      const ex = extreme(x);
      if (ex) {
        const { r, e } = ex, max = r.kind === 'max'; if (!(bounds.get(e) <= 2 ** 60)) throw NO;
        get(r.acc[h]); int(e); get(num(HIGH)); sd(ADD); const m = full(); if (m) { use(m); if (!max) sd(NOT); sd(max ? AND : OR); } sd(max ? PMAX : PMIN); set(r.acc[h]); return;       // (in lanes it isn't for: 0, or all bits on, which is no number)
      }
      switch (x.kind) {
        case 'Let': {
          const t = x.rec.type; if (!TYPE[t.k]) { const w = where(x.value); if (!w) throw NO; own.set(x.rec, w); return; }
          const l = local(); homes.set(x.rec, cond); if (t.k !== 'int') { value(x.value, modeOf(t)); set(l); own.set(x.rec, { at: l }); return; }
          const asF = !assigned.has(x.rec) && cost(x.value).f < cost(x.value).i; value(x.value, asF ? 'F' : 'I'); set(l); own.set(x.rec, { I: asF ? null : l, F: asF ? l : null }); return;
        }
        case 'Assign': {
          const g = x.target, type = g.ty || g.rec.type, place = g.kind === 'Index', run = !place && running.get(g.rec), o = x.op[0], v = x.value;
          if (run && run.kind === 'sum' && x.op !== '=') {      // (a mask is -1 where it's on)
            const one = !!full() && v.kind === 'Num' && Number(v.value) === 1; get(run.acc[h]); if (one) use(full()); else { int(v); const m = full(); if (m) { use(m); sd(AND); } } sd((o === '+') !== one ? ADD : SUB); set(run.acc[h]); return;
          }
          const w = place && where(g), slot = type.k === 'int' ? 'I' : 'at', old = () => (run ? run.acc[h] : place && slot === 'I' ? I(load(w)) : (place ? load(w) : own.get(g.rec))[slot]);
          if (place && reads.has(g) && x.op !== '=') small(w);
          if (x.op === '=') value(v, modeOf(type)); else if (type.k === 'float') { get(old()); value(v, 'D'); sd({ '+': FADD, '-': FSUB, '*': FMUL }[o]); } else if (o === '*') multiply(g, v).emit(); else { get(old()); int(v); sd(o === '+' ? ADD : SUB); }
          const m = place || run ? full() : homes.get(g.rec) === cond ? null : cond; if (m) { get(old()); use(m); sd(SELECT); } if (!place) { set(old()); return; }
          const l = local(); set(l); cache.set(id(w.at) + '.0', { I: slot === 'I' ? l : null, F: null, at: slot === 'I' ? null : l }); get(pointer(w.at).p, l); sd(STORE, 3, ...uleb(16 * h)); return;
        }
        case 'Continue': on = cond ? without(on, cond) : mask(() => get(num(0))); return;
        case 'ExprStmt': {
          const e = x.expr, all = (b) => { if (b.kind === 'Block') b.stmts.forEach(st); else st({ kind: 'ExprStmt', expr: b }); };
          if (e.kind === 'Block') all(e); else if (e.kind === 'Try') all(e.body); else if (e.kind === 'If') { const c = asMask(e.cond); under(c, () => all(e.then)); if (e.else) otherwise(c, () => all(e.else)); } return;
        }
      }
      throw NO;
    };
    // the h-th two rounds of a turn
    const pair = () => { cache = new Map(); masks = new Map(); checked = new Set(); cond = on = null; own.clear(); homes.clear(); for (const r of running.values()) r.acc.push(local()); inside(() => { s.body.stmts.forEach(st); if (counts) { get(iv, num(2)); sd(ADD); set(iv); } }, body); };
    // two of these a turn if they're short, and four if it waits for the largest of the round before
    try {
      h = 0; pair(); const one = size, slow = [...running.values()].some((r) => r.kind === 'max' || r.kind === 'min'), vecs = one > 28 ? 1 : slow && one <= 10 ? 4 : 2;
      while (h + 1 < vecs && 2 * (h + 2) <= V.STRETCH_BLOCK) { h++; pair(); } size = one;
    } catch (e) { if (e !== NO) throw e; return null; }
    return { size, finish };

    function finish() {
      const vecs = h + 1, each = 2 * vecs, BLOCK = V.STRETCH_BLOCK / each, near = (l, m) => { get(l); i64(m); op(0x7c); i64(2 * m); op(0x5a, 0x0d, 0); };      // back at once if it isn't from -m up to m
      const tests = inside(() => {
        get(top, from); op(0x7d); tee(n); i64(V.STRETCH); get(n); i64(V.STRETCH); op(0x53, 0x1b); set(n);
        for (const [rec, m] of plan.limits) if (m < SAFE) near(given({ kind: 'Ident', rec, ty: rec.type }), m); if (plan.ends && plan.ends < SAFE) { near(from, plan.ends); near(top, plan.ends); }
        if (look) for (const e of alone.values()) near(given(e), plan.top);
        for (const [a, b] of plan.apart) { get(data(a), data(b)); op(0x46, 0x0d, 0); }
        for (const { test } of pointers.values()) put(test);
        if (V.stretchDoubt) for (const [at, { x }] of pointers) if (at.firm) { get(x, len(at.obj.rec)); op(0x5a); if (at.moves) { get(len(at.obj.rec), x); op(0x7d); get(n); op(0x54, 0x72); } op(0x04, 0x40, 0x00, 0x0b); }
        get(n); i64(vecs); op(0x87, 0xa7); tee(turns); i32(Math.ceil(V.STRETCH_FEW / each)); op(0x48, 0x0d, 0);
      });
      const on1 = (ps) => { for (const { p, stride } of ps) { get(p); i32(stride * each); op(0x6a); set(p); } }, again = (l) => { get(k); i32(1); op(0x6b); tee(k); back(l); };
      code = []; block((leave) => {
        put(tests);
        const fits = () => { get(seen, num(-2 * plan.top)); sd(AND); sd(ANY); back(leave); };
        const main = inside(() => loop((more) => {
          get(turns); i32(BLOCK); get(turns); i32(BLOCK); op(0x48, 0x1b); tee(here); set(k); for (const r of running.values()) if (r.kind === 'sum') r.acc.forEach((l) => { get(num(0)); set(l); });
          if (asked.size) {                  // what's written can't be taken back
            const qs = new Map(); for (const { at } of asked.values()) made(qs, at, () => { const q = local(I32); get(pointer(at).p); set(q); return { p: q, stride: pointer(at).stride }; }); ahead = (at) => qs.get(at);
            loop((next) => { for (h = 0; h < vecs; h++) { cache = new Map(); for (const w of asked.values()) check(load(w).I, null); } on1(qs.values()); again(next); }); ahead = null; fits(); get(here); set(k);
          }
          loop((turn) => { put(body); on1([...pointers].filter(([at]) => at.moves).map(([, x]) => x)); again(turn); });
          if (look && !asked.size) fits();
          for (const r of running.values()) {
            const all = (n) => r.acc.forEach((l, i) => { get(l); if (i) sd(n); });
            if (r.rec.type.k === 'bool') { all(r.kind.flag ? OR : AND); sd(r.kind.flag ? ANY : ALL); set(r.to); continue; }
            const v = local(), a = local(I64), b = local(I64); all(r.kind === 'sum' ? ADD : r.kind === 'max' ? PMAX : PMIN); set(v); get(v); sd(OUT, 0); set(a); get(v); sd(OUT, 1); set(b);
            if (r.kind === 'sum') { get(r.at, a, b); op(0x7c, 0x7c); } else { get(a, b, a, b); op(r.kind === 'min' ? 0x53 : 0x55, 0x1b); i64(HIGH); op(0x7d); }
            tee(r.to); i64(SAFE); op(0x7c); i64(2 * SAFE); op(0x56); back(leave);
          }
          for (const r of running.values()) { get(r.to); set(r.at); }
          get(from, here); op(0xad); i64(each); op(0x7e, 0x7c); set(from); get(turns, here); op(0x6b); tee(turns); back(more);
        }));
        inside(() => {
          for (const r of running.values()) if (r.kind !== 'sum') r.acc.forEach((l) => { if (r.rec.type.k === 'bool') { i64(0); get(r.at); op(0xad, 0x7d); } else { get(r.at); i64(HIGH); op(0x7c); } sd(SPLAT.int); set(l); });
          if (counts) { get(from); sd(SPLAT.int); get(from); i64(1); op(0x7c); sd(IN, 1); set(iv); }
        }, once);
        put(once); put(main);
      });
      for (const r of running.values()) get(r.at); get(from);
      // number the locals, those of a kind together
      const kinds = [I32, I64, V128].map((t) => [t, locals.filter((l) => l.t === t)]).filter(([, ls]) => ls.length); [...params, ...kinds.flatMap(([, ls]) => ls)].forEach((l, i) => { l.i = i; });
      const bytes = [...vec(kinds.map(([t, ls]) => [...uleb(ls.length), t])), ...code.flatMap((x) => (typeof x === 'number' ? [x] : uleb(x.i))), 0x0b], out = { args: params.map((l) => l.arg), outs: plan.changes };
      const type = typeOf(params.map((l) => l.t), [...plan.changes.map((r) => TYPE[r.type.k]), I64]), key = type + ' ' + bytes.join(), all = env.splitters || (env.splitters = new Map()), had = all.get(key);
      if (had && env.outlined[had.index - env.outlinedBase] === had) return { index: had.index, ...out };
      const o = { index: env.outlinedBase + env.outlined.length, type, bytes }; env.outlined.push(o); all.set(key, o); env.stretches = (env.stretches || 0) + 1; return { index: o.index, ...out };
    }
  }
})(globalThis.Sprout = globalThis.Sprout || {});
