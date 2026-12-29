

// Sprout -> LLVM IR backend.
// Covers: int/float/bool, str (UTF-8, NUL-terminated, with a header just before the bytes that
// holds the length in UTF-16 units so len/index/slice match the JS backend), typed maps (map[T]),
// bytes, arrays [T], structs, raw C
// pointers, failure (<fails> fns, if/if let/try/or) with rollback of writes, modules (only
// reachable fns), and extern C functions with exact C ABI types (i32, u8, f32, ...) linked
// from real libraries.
// Structs are values: heap boxes of 8-byte slots, one per field, copied (deeply for nested
// structs; arrays inside stay shared) whenever they are stored, exactly where the JS backend
// copies. `inout` parameters and `for &x` pass the box itself.
// Small structs of numbers (see flat.js) aren't boxes but those numbers themselves: in registers, or side by side in a list or
// in whatever holds them. `inout` parameters and `for &x` have the address of the first.
// Not native yet (falls back to the JS backend, with the exact line named): untyped maps, any,
// closures, concurrency.
// Memory: structs, arrays, maps, strings and bytes are reference counted and freed when the last
// owner lets go (no pauses). Inside a failure context, frees wait until it commits or rolls back.
// Opt-in manual memory: inside `arena { ... }`, structs and strings come from a bump allocator and
// are freed all at once when the block ends; whatever outlives the block is copied to the heap.
(function (V) {
  class NotNative extends Error { constructor(msg, n) { super(msg); this.line = n && n.line; this.file = n && n.file; } }
  const C_TYPES = { i8: 'i8', u8: 'i8', i16: 'i16', u16: 'i16', i32: 'i32', u32: 'i32', i64: 'i64', u64: 'i64', isize: 'i64', usize: 'i64', f32: 'float', f64: 'double' };
  const UNSIGNED = new Set(['u8', 'u16', 'u32']);

  function genLLVM(prog) {
    const no = (msg, n) => { throw new NotNative(msg, n); };
    const ty = (t, n) => {
      if (!t) no('a value of unknown type', n);
      switch (t.k) {
        case 'int': return 'i64'; case 'float': return 'double'; case 'bool': return 'i1'; case 'void': return 'void';
        case 'str': case 'bytes': case 'arr': case 'ptr': return 'ptr';
        case 'any': return no('untyped code (any) has no native form; add type annotations', n);
        case 'map': if (!t.of || t.of.k === 'any') return no('a plain map holds values of any type, which has no native form; declare it with a value type, like `map[int]`', n); ty(t.of, n); return 'ptr';
        case 'struct': { const st = structDefs.get(t.name); if (!st) no(`unknown struct '${t.name}'`, n); if (flat(t)) return flatType(t.name); st.fields.forEach(f => ty(f.type, n)); return 'ptr'; }
        case 'enum': { const en = enumDefs.get(t.name); if (!en) no(`unknown enum '${t.name}'`, n); if (!checkedEnums.has(t.name)) { checkedEnums.add(t.name); en.variants.forEach(v => v.fields.forEach(f => ty(f.type, n))); } return 'ptr'; }
        case 'fn': return no('closures and function values aren\'t native yet', n);
      }
      return no(`type '${V.showType(t)}' has no native form yet`, n);
    };
    const structDefs = prog.structs || new Map(), enumDefs = prog.enums || new Map(), checkedEnums = new Set();
    // A flat struct is a %S.Name in LLVM, with 8 bytes for each number (a bool too): the same in memory as that many slots in a row.
    const flats = V.boxStructs ? new Map() : V.flatStructs(prog), flat = (t) => (t && t.k === 'struct' && flats.get(t.name)) || null, slotsOf = (t) => (flat(t) || { slots: 1 }).slots;
    const flatTypes = new Map(), flatType = (name) => {
      if (!flatTypes.has(name)) { flatTypes.set(name, ''); flatTypes.set(name, `%S.${name} = type { ${flats.get(name).fields.map((f) => (flat(f.type) ? flatType(f.type.name) : f.type.k === 'float' ? 'double' : 'i64')).join(', ')} }`); }
      return `%S.${name}`;
    };
    const cnt = (type) => !type || flat(type) ? null : type.k === 'struct' || type.k === 'enum' ? 'S' : type.k === 'arr' ? 'a' : type.k === 'map' ? 'm' : type.k === 'str' ? 's' : type.k === 'bytes' ? 'y' : null;
    const cc = (type) => cnt(type).charCodeAt(0);
    const STR = { k: 'str' };
    const zero = (t) => t === 'double' ? '0.0' : t === 'ptr' ? 'null' : t[0] === '%' ? 'zeroinitializer' : '0';
    const countedGlobals = [], globals = [], strings = new Map(), decls = new Set(), fns = [], libs = new Set();
    let tmp = 0, lbl = 0; const R = V.ranges(prog, true);
    const names = new Map(), uniq = new Map();
    const nameOf = (rec, prefix) => {
      if (!names.has(rec)) {
        const base = (rec.module ? rec.module + '.' : '') + rec.name;
        const k = uniq.get(prefix + base) || 0; uniq.set(prefix + base, k + 1);
        names.set(rec, `${prefix}${base}${k ? '.' + k : ''}`);
      }
      return names.get(rec);
    };
    const declare = (d) => decls.add(d);

    // Contracts: a broken clause stops the program with its text (exit code 3).
    function checkClause(c, kind, fname) {
      if (!c || c.proven) return;
      if (/"kind":"(Index|Quant|Old)"/.test(JSON.stringify(c.expr, (k, v) => (['rec', 'ty', 'scope', 'sig', 'fn', 'module', 'modRec', 'refs', 'resultRec'].includes(k) ? undefined : v))))
        no(`this ${kind} reads an array or uses forall/exists/old, so it runs natively once \`sprout verify\` proves it; until then it's checked in JavaScript`, c);
      const x = expr(c.expr); const ok = L('c.ok'), bad = L('c.bad');
      emit(`br i1 ${x.v}, label %${ok}, label %${bad}`);
      label(bad);
      const msg = `contract broken: ${kind} ${c.text}${fname ? ` of '${fname}'` : ''} (line ${c.line})`;
      call('void', '@sprout_contract_fail', `ptr ${strConst(msg)}`); emit('unreachable');
      label(ok);
    }
    const fits = ([lo, hi]) => lo > -Infinity && hi < Infinity;
    // int arithmetic that stops the program when the result doesn't fit in 64 bits. `range`: what the result can be
    function intOp(op, a, b, line, node, range) {
      if (quick || fits(range) || tested(node)) {   // known to fit, or its whole range was tested before the loop
        const r = t(); emit(`${r} = ${{ '+': 'add', '-': 'sub', '*': 'mul' }[op]}${!quick || quick.exact.has(node) ? ' nsw' : ''} i64 ${a}, ${b}`); return r;
      }
      const name = { '+': 'sadd', '-': 'ssub', '*': 'smul' }[op], p = t(), r = t(), o = t(), bad = L('ovf'), ok = L('ok');
      emit(`${p} = call { i64, i1 } @llvm.${name}.with.overflow.i64(i64 ${a}, i64 ${b})`);
      emit(`${r} = extractvalue { i64, i1 } ${p}, 0`); emit(`${o} = extractvalue { i64, i1 } ${p}, 1`);
      emit(`br i1 ${o}, label %${bad}, label %${ok}, !prof !910`);
      label(bad); overflowed(op, a, b, line); label(ok);
      return r;
    }
    // a / b or a % b, for whole numbers. What's known about them saves checks, and there are quicker ways than a processor's
    // 64-bit divide with a sign: LLVM finds them for a fixed number on the right, given that the left isn't below 0, and small.
    function divide(e, a, b) {
      const rem = e.op === '%', right = R.of(e.r), c = e.r.kind === 'Num' && e.r.value !== 0 ? Number(e.r.value) : right[0] === right[1] && right[0] > 0 && right[0] < 2 ** 53 ? right[0] : null, [lo, hi] = R.of(e.l), [from, to] = c === null ? right : [c, c], W = 2 ** 32; if (c !== null && e.r.kind !== 'Num') b = String(c);      // (it can only ever be one number)
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
      if (from <= 0 && to >= 0 && !surely(e)) { const ok = L('div.ok'), bad = L('div.zero'); emit(`br i1 ${ins(`icmp eq i64 ${b}, 0`)}, label %${bad}, label %${ok}`); label(bad); failHere(e); label(ok); }
      // the smallest int divided by -1 doesn't fit (and would crash the CPU's divide)
      if (from <= -1 && to >= -1 && lo === -Infinity) {
        const m1 = ins(`icmp eq i64 ${b}, -1`);
        if (rem) b = ins(`select i1 ${m1}, i64 1, i64 ${b}`);     // x % -1 is 0, as x % 1 is
        else {
          const bad = L('ovf'), ok = L('ok'), z = ins(`and i1 ${m1}, ${ins(`icmp eq i64 ${a}, -9223372036854775808`)}`);
          emit(`br i1 ${z}, label %${bad}, label %${ok}, !prof !910`); label(bad); overflowed('/', a, b, e.line); label(ok);
        }
      }
      if (lo < 0 || from < 0) return ins(`${rem ? 'srem' : exact.has(e) ? 'sdiv exact' : 'sdiv'} i64 ${a}, ${b}`);
      if (rem && hi < from) return a;
      const k = V.log2(c + 1);
      const fold = (y) => ins(`add nuw nsw i64 ${ins(`and i64 ${y}, ${c}`)}, ${ins(`lshr i64 ${y}, ${k}`)}`), once = Math.floor(hi / 2 ** k) < c;      // y = h * 2^k + l, so h + l has the same remainder
      if (rem && c > 1 && k > 0 && c < 2 ** 53 && (once || k >= 22)) {      // and that's less than two times c; if not, then once more it is
        const x = once ? fold(a) : fold(fold(a));
        return ins(`select i1 ${ins(`icmp ult i64 ${x}, ${c}`)}, i64 ${x}, i64 ${ins(`sub i64 ${x}, ${c}`)}`);
      }
      const how = rem ? 'urem' : 'udiv'; if (hi >= W || to >= W) return ins(`${how} i64 ${a}, ${b}`);
      return ins(`zext i32 ${ins(`${how} i32 ${ins(`trunc i64 ${a} to i32`)}, ${ins(`trunc i64 ${b} to i32`)}`)} to i64`);
    }
    function overflowed(op, a, b, line) { call('void', '@sprout_overflow', `i32 ${op.charCodeAt(0)}, i64 ${a}, i64 ${b}, i64 ${line || 0}`); emit('unreachable'); }
    // A loop none of whose deciding variables moved in a whole round will never end (see V.stuckVars).
    // resetL runs before the loop is entered, check at the top of each round.
    function stuckCheck(s) {
      const vars = fast && fast.moving.has(s) ? null : V.stuckVars(s, prog.structs); if (!vars) return null;
      const st = alloca('i1'), cells = vars.map((r) => ({ sl: slot(r, ty(r.type, s)), t: ty(r.type, s) })).map((c) => ({ ...c, old: alloca(c.t) }));
      emit(`store i1 0, ptr ${st}`);
      return () => {
        let all = t(); emit(`${all} = load i1, ptr ${st}`);
        for (const c of cells) {
          const v = t(), o = t(), q = t(), n = t(); emit(`${v} = load ${c.t}, ptr ${c.sl}`); emit(`${o} = load ${c.t}, ptr ${c.old}`);
          if (c.t === 'double') { const vb = t(), ob = t(); emit(`${vb} = bitcast double ${v} to i64`); emit(`${ob} = bitcast double ${o} to i64`); emit(`${q} = icmp eq i64 ${vb}, ${ob}`); }
          else emit(`${q} = icmp eq ${c.t} ${v}, ${o}`);
          emit(`${n} = and i1 ${all}, ${q}`); all = n; emit(`store ${c.t} ${v}, ptr ${c.old}`);
        }
        const bad = L('stuck'), ok = L('moving');
        emit(`br i1 ${all}, label %${bad}, label %${ok}, !prof !910`);
        label(bad); call('void', '@sprout_contract_fail', `ptr ${strConst(V.stuckText(s))}`); emit('unreachable');
        label(ok); emit(`store i1 1, ptr ${st}`);
      };
    }
    // ---- checked once, not every round ----
    // Before an outermost `for` over a range, work out the smallest and largest value every array
    // index in the nest can take. One test up front then decides which of two copies runs:
    //   fast: every such index is in bounds, no write needs undo logging, and the written arrays are
    //         different arrays from the others (so LLVM may keep elements in registers and use SIMD);
    //   slow: the loop as written, with every check.
    // Both do the same thing. Anything the analysis isn't sure of keeps its checks in both copies.
    let planned = false;              // inside a slow copy: don't plan its inner loops again
    let fast = null;                  // while emitting a fast copy: {ok: what finds all it looks up, at: the indexes that are inside, nsw: the sums that fit, fresh, scopes}
    const vouched = { ok: new Set(), at: new Set(), nsw: new Set() };      // the same, of what was tested before the copy of a try that needs no undo log, or before an `if` that only picks a number (V.planPick)
    // (In `ys[xs[i]]`, `xs[i]` finds something, and it's an index too: that it's there says nothing about what's at that place in ys. So these never go together.)
    const laneFns = new Set();        // vector intrinsics to declare
    const scopeMeta = []; let scopeId = 1000;
    // What a test in front of a loop or a try is made of (see fastloops.js). all(): the i1 that says everything held.
    function tester(arrOf, start = (rec) => { const r = t(); emit(`${r} = load i64, ptr ${slot(rec, 'i64')}`); return r; }) {
      let ok = 'true'; const and = (c) => { const r = t(); emit(`${r} = and i1 ${ok}, ${c}`); ok = r; };
      const cmp = (op, a, b) => { const r = t(); emit(`${r} = icmp ${op} i64 ${a}, ${b}`); return r; };
      const w = {
        start, len: (rec) => (rec.packed ? bitLen(rec) : rec.type.k === 'bytes' ? blen(arrOf(rec)) : alen(arrOf(rec))),
        op(o, a, b) {   // exact, or the copy is off
          if (o === 'min' || o === 'max') { if (a === b) return a; const c = cmp(o === 'min' ? 'slt' : 'sgt', a, b), r = t(); emit(`${r} = select i1 ${c}, i64 ${a}, i64 ${b}`); return r; }
          if (/^-?\d+$/.test(a) && /^-?\d+$/.test(b)) { const z = V.exactly(o, BigInt(a), BigInt(b)); if (z >= -(2n ** 63n) && z < 2n ** 63n) return String(z); }
          if (o === '/' || o === '%') { const r = t(); emit(`${r} = ${o === '/' ? 'sdiv' : 'srem'} i64 ${a}, ${b}`); return r; }      // (by a number above 0)
          if (o === '>>' || o === '&') { const n = t(), m = t(), r = t(); emit(`${n} = trunc i64 ${a} to i32`); emit(`${m} = ${o === '&' ? 'and' : 'ashr'} i32 ${n}, ${b}`); emit(`${r} = sext i32 ${m} to i64`); return r; }
          const p2 = t(), r = t(), f = t(), g = t();
          emit(`${p2} = call { i64, i1 } @llvm.${{ '+': 'sadd', '-': 'ssub', '*': 'smul' }[o]}.with.overflow.i64(i64 ${a}, i64 ${b})`);
          emit(`${r} = extractvalue { i64, i1 } ${p2}, 0`); emit(`${f} = extractvalue { i64, i1 } ${p2}, 1`); emit(`${g} = xor i1 ${f}, true`); and(g);
          return r;
        },
        add(a, n) { const r = t(); emit(`${r} = add i64 ${a}, ${n}`); return r; }, never: () => and('false'), least: -(2n ** 63n), most: 2n ** 63n - 1n,
        atLeast: (v, n) => and(cmp('sge', v, n)), atMost: (v, n) => and(cmp('sle', v, n)), below: (v, n, len) => and(cmp('slt', v, n ? w.add(len, -n) : len)),
      };
      const asks = V.testing(w); return { w: asks.w, and, cmp, len: asks.w.len, real: asks.real, places: asks.places, all() { asks.done(); return ok; } };
    }
    function planFast(s, climbs) {
      const plan = V.planFast(s, { plain: (t) => !cnt(t), flat, risks, climbs, within: V.places(prog, F.fn, true).within, placed: V.places(prog, F.fn, true).placed, fixed: (rec) => names.has(rec) || !!rec.global }); if (!plan || (!plan.known.length && plan.s === s)) return null;
      const { known, nsw, logs, writes: W, arrays: all } = plan, arrs = new Map(), logged = W.filter((rec) => !rec.packed && !quiet(rec)), whole = logs && logged.length && plan.covers && plan.rounds;
      const arrOf = (rec) => { if (!arrs.has(rec)) { const r = t(); emit(`${r} = load ptr, ptr ${slot(rec, 'ptr')}`); arrs.set(rec, r); } return arrs.get(rec); }, not = new Set(known.filter((k) => !k.always).map((k) => k.n));
      const info = (lists, moving) => ({ ok: new Set(known.map((k) => k.n)), at: new Set(indexes(known)), always: new Set(known.filter((k) => k.always).map((k) => k.n.idx)), ever: new Set(known.map((k) => k.n).filter((n) => !not.has(n))), fresh: new Set(logs ? W : []), scopes: W.length ? lists : new Map(), nsw, moving });
      return {
        s: plan.s,
        // what would be known in the fast copy, with nothing written yet. (Then this plan is used up)
        dry() { const some = () => '?', w = { start: some, len: some, op: some, atLeast0() {}, atLeast1() {} }; for (const k of known) { k.lo(w); k.hi(w); } return info(new Map(all.map((r) => [r, ''])), plan.finish(w)); },
        // what the fast copy starts with: a failure further out can put all of these lists back
        start() { if (whole) for (const rec of logged) { const a = arrOf(rec); if (rec.type.k === 'bytes') call('void', '@sprout_tx_log_piece', `ptr ${bdata(a)}, ptr ${a}, i64 ${blen(a)}`); else call('void', '@sprout_arr_whole', `ptr ${a}`); } },
        // emit the test; returns the i1 that says the fast copy may run
        test() {
          const { w, and, cmp, len, real, places, all: held } = tester(arrOf); places(known);
          const moving = plan.finish(w);
          if (logs && logged.length) {
            const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, D = (v) => ins(`sitofp i64 ${v} to double`), mul = (a, b) => ins(`fmul double ${a}, ${b}`);
            const d = t(), dz = t(), inn = t(); emit(`${d} = ${depth()}`); emit(`${dz} = icmp eq i64 ${d}, 0`); emit(`${inn} = load i64, ptr @sprout_tx_inner`);
            let free = 'true'; for (const rec of logged) { const f = cmp('sge', rec.type.k === 'bytes' ? field(arrOf(rec), '%VBF', 4, 'i64') : field(arrOf(rec), '%VAF', 5, 'i64'), inn); free = free === 'true' ? f : ins(`and i1 ${free}, ${f}`); }
            free = ins(`or i1 ${dz}, ${free}`);
            if (whole) {                // or remembering all of them first costs little next to what the loop does: a plain copy, 8 numbers for the price of a round
              const times = whole.map(({ lo, hi }) => { const x = ins(`fsub double ${D(real(hi(w)))}, ${D(real(lo(w)))}`); return ins(`select i1 ${ins(`fcmp ogt double ${x}, 0.0`)}, double ${x}, double 0.0`); }).reduce(mul);
              const size = logged.map((rec) => {
                if (rec.type.k === 'bytes') return ins(`select i1 ${ins(`icmp eq ptr ${field(arrOf(rec), '%VBF', 3, 'ptr')}, null`)}, double ${mul(D(len(rec)), '0.125')}, double 0x7FF0000000000000`);      // (a slice: all that it's cut from would have to be remembered, however much that is)
                const n = slotsOf(rec.type.of), l = D(len(rec)); return n > 1 ? mul(l, `${n}.0`) : l; }).reduce((a, b) => ins(`fadd double ${a}, ${b}`)); free = ins(`or i1 ${free}, ${ins(`fcmp oge double ${mul(times, '8.0')}, ${size}`)}`);
            }
            and(free);
          }
          for (const a of W) for (const b of all) if (a !== b && a.type.k === b.type.k && !(W.includes(b) && all.indexOf(b) < all.indexOf(a))) {
            const r = t(), A = arrOf(a), B = arrOf(b); if (a.type.k !== 'bytes') { emit(`${r} = icmp ne ptr ${A}, ${B}`); and(r); continue; }
            const [x, y] = [A, B].map(bdata), [p, q] = [[A, x], [B, y]].map(([o, d]) => { const e = t(); emit(`${e} = getelementptr i8, ptr ${d}, i64 ${blen(o)}`); return e; }), before = t(), after = t();      // two slices may share some of their bytes
            emit(`${before} = icmp ule ptr ${p}, ${y}`); emit(`${after} = icmp ule ptr ${q}, ${x}`); emit(`${r} = or i1 ${before}, ${after}`); and(r);
          }
          const dom = scopeId++, ids = new Map(all.map((r) => [r, scopeId++]));
          const lists = new Map(); scopeMeta.push(`!${dom} = distinct !{!${dom}, !"sprout.loop"}`);
          for (const [, id] of ids) scopeMeta.push(`!${id} = distinct !{!${id}, !${dom}}`);
          for (const [r, id] of ids) {
            const mine = scopeId++, others = scopeId++, rest = [...ids.values()].filter((x) => x !== id);
            scopeMeta.push(`!${mine} = !{!${id}}`, `!${others} = !{${rest.map((x) => '!' + x).join(', ')}}`);
            lists.set(r, `, !alias.scope !${mine}` + (rest.length ? `, !noalias !${others}` : ''));
          }
          // `all` may hold two names of one array when neither is written: harmless, reads don't conflict
          this.info = info(lists, moving);
          return held();
        },
      };
    }
    // an unproven loop `decreases`: the measure must be >= 0 and below last round's
    function decreasesCheck(c, prev, has) {
      if (/"kind":"(Index|Quant|Old)"/.test(JSON.stringify(c.expr, (k, v) => (['rec', 'ty', 'scope', 'sig', 'fn', 'module', 'modRec', 'refs', 'resultRec'].includes(k) ? undefined : v))))
        no('this decreases reads an array, so it runs natively once `sprout verify` proves it; until then it\'s checked in JavaScript', c);
      const x = expr(c.expr); const m = conv(x.v, x.t, 'i64', c);
      const p = t(), h = t(), neg = t(), notLess = t(), stuck = t(), bad1 = t();
      emit(`${p} = load i64, ptr ${prev}`); emit(`${h} = load i1, ptr ${has}`);
      emit(`${neg} = icmp slt i64 ${m}, 0`); emit(`${notLess} = icmp sge i64 ${m}, ${p}`);
      emit(`${stuck} = and i1 ${h}, ${notLess}`); emit(`${bad1} = or i1 ${neg}, ${stuck}`);
      const ok = L('d.ok'), bad = L('d.bad');
      emit(`br i1 ${bad1}, label %${bad}, label %${ok}`);
      label(bad);
      call('void', '@sprout_contract_fail', `ptr ${strConst(`contract broken: decreases ${c.text} (line ${c.line})`)}`); emit('unreachable');
      label(ok); emit(`store i64 ${m}, ptr ${prev}`); emit(`store i1 1, ptr ${has}`);
    }
    // as the runtime keeps a text: UTF-8, and half of a pair (an emoji cut in two) in three bytes
    const utf8 = (s) => [...s].flatMap((c) => { const x = c.codePointAt(0); return x >= 0xD800 && x < 0xE000 ? [0xE0 | x >> 12, 0x80 | x >> 6 & 63, 0x80 | x & 63] : [...new TextEncoder().encode(c)]; });
    const quoted = (text) => {      // -> how many bytes it takes, and how LLVM writes them: zeros up to 16, and 16 more that can be read
      const bytes = [...text, ...Array(((Math.max(text.length, 15) + 16) & ~15) + 16 - text.length).fill(0)];
      return [bytes.length, bytes.map(b => (b >= 32 && b < 127 && b !== 34 && b !== 92) ? String.fromCharCode(b) : '\\' + b.toString(16).padStart(2, '0')).join('')];
    };
    function strConst(s) {
      if (!strings.has(s)) {
        const text = utf8(s), [n, enc] = quoted(text), g = `@.str.${strings.size}`;
        // Same layout as runtime strings: { rc (-1: never freed), bytes, UTF-16 length, hash, room, born }, then the text.
        globals.push(`${g} = private global { i64, i64, i64, i64, i64, i64, [${n} x i8] } { i64 -1, i64 ${text.length}, i64 ${s.length}, i64 0, i64 1, i64 0, [${n} x i8] c"${enc}" }, align 16`);
        strings.set(s, `getelementptr inbounds (i8, ptr ${g}, i64 48)`);
      }
      return strings.get(s);
    }

    // a file that the program carries (`embed_bytes`), just as it is -> where it lies, and how long it is
    const files = new Map();
    function fileConst(b64) {
      if (!files.has(b64)) {
        const all = atob(b64), g = `@.file.${files.size}`; let hex = ''; for (let i = 0; i < all.length; i++) hex += '\\' + all.charCodeAt(i).toString(16).padStart(2, '0');
        globals.push(`${g} = private unnamed_addr constant [${all.length} x i8] c"${hex}", align 16`); files.set(b64, [g, all.length]);
      }
      return files.get(b64);
    }

    // ---------------- per-function state
    let F;
    const newF = (ret, fails, main) => ({ entry: [], body: [], ret, fails, loops: [], live: [], had: [], failTo: [], failArenas: [], arenas: [], region: 0, open: [], heads: new Map(), headOf: new Map(), fn: null, term: false, counted: main ? null : [] });
    // Programs with an `arena` block anywhere (modules included) store counted values through
    // arena-aware runtime calls; programs without one compile exactly as before.
    const usesArena = (function find(n, seen) {
      if (!n || typeof n !== 'object') return false;
      if (Array.isArray(n)) return n.some(x => find(x, seen));
      if (n.kind === 'Arena') return true;
      if (n.kind === 'Import' && n.module && !seen.has(n.module)) { seen.add(n.module); if (find(n.module.body, seen)) return true; }
      for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn'].includes(k) && find(n[k], seen)) return true;
      return false;
    })(prog.body, new Set());
    let arenaId = 0;
    // Type-based alias tags. Only pointers made below are tagged; anything untagged is still
    // assumed to alias everything, so a missed site costs speed, never correctness.
    const hdrPtrs = new Set(), eltPtrs = new Set(), lenPtrs = new Set(), eltScope = new Map();
    const tagged = (s) => {
      if (s === undefined) return s;
      let m = /^%\S+ = load [^,]+, ptr (\S+?)(?:, align 1)?$/.exec(s) || /^store [^,]+, ptr (\S+?)(?:, align 1)?$/.exec(s);
      if (!m) return s;
      if (m[1].startsWith('@sprout_tx_depth') || m[1] === '@sprout_tx_inner') return s + ', !tbaa !903';
      if (lenPtrs.has(m[1]) && s[0] === '%') return s + ', !tbaa !901, !range !911';   // a length is never negative: i < len means i + 1 can't overflow
      if (hdrPtrs.has(m[1])) return s + ', !tbaa !901';
      if (eltPtrs.has(m[1])) return s + ', !tbaa !902' + (eltScope.get(m[1]) || '');
      return s;
    };
    const emit = (s) => { if (F.term) label(L('dead')); F.body.push('  ' + tagged(s)); F.term = /^(br|ret|unreachable)\b/.test(s); };
    const hdr = (p) => (hdrPtrs.add(p), p), elt = (p) => (eltPtrs.add(p), p);
    const label = (l) => { F.body.push(`${l}:`); F.term = false; };
    const t = () => `%t${tmp++}`;
    const L = (p) => `${p}${lbl++}`;
    const alloca = (type) => { const s = `%s${tmp++}`; F.entry.push(`  ${s} = alloca ${type}`); return s; };
    // Storing into a local's slot is written out (what sprout_set does: retain, store, release the old
    // value) rather than called: the slot's address then never leaves the function, so LLVM keeps the
    // variable in a register and can lift loads of the array it names out of loops.
    const slotTypes = new Map();      // slot -> the type of what it holds
    const always = (v) => /^getelementptr inbounds \(i8, ptr @\.(str|case)\./.test(v);      // part of the program: never counted
    const retain = (v, c) => { if (!always(v)) rawCall('void', ...(c === 115 ? ['@sprout_.keep', `ptr ${v}`] : c === 83 ? [boxes.more(), `ptr ${v}`] : ['@sprout_retain', `ptr ${v}, i8 ${c}`])); };
    const release = (v, c, type) => rawCall('void', ...(c === 115 ? ['@sprout_.drop', `ptr ${v}`] : c === 83 && type ? [boxes.free(type), `ptr ${v}`] : ['@sprout_.free', `ptr ${v}, i8 ${c}`]));
    const call = (rt, fn, args) => {
      const m = fn === '@sprout_set' && /^ptr (%\S+), ptr (\S+|getelementptr inbounds \([^()]*\)), i8 (\d+), i1 ([01])$/.exec(args);
      if (!m) return rawCall(rt, fn, args);
      const [, sl, v, c, own] = m, old = t();
      if (own === '0') retain(v, +c);
      emit(`${old} = load ptr, ptr ${sl}`); emit(`store ptr ${v}, ptr ${sl}`);
      release(old, +c, slotTypes.get(sl));
      return null;
    };
    const rawCall = (rt, fn, args) => { if (rt === 'void') { emit(`call void ${fn}(${args})`); return null; } const r = t(); emit(`${r} = call ${rt} ${fn}(${args})`); return r; };

    let quick = null;                 // while emitting a stretch of rounds with plain sums (see stretches): { at: variable -> its copy, look(v), reads, exact }
    const slot = (rec, type) => {
      if (quick && quick.at.has(rec)) return quick.at.get(rec);
      if (type === 'void') no(`'${rec.name || 'this'}' holds nothing, which isn't native yet`, rec);
      if (rec.global) {
        const g = nameOf(rec, '@g.');
        if (!rec.llvmGlobal) { rec.llvmGlobal = true; globals.push(`${g} = internal global ${type} ${zero(type)}`); if (cnt(rec.type)) countedGlobals.push({ s: g, c: cc(rec.type), rec }); }
        return g;
      }
      if (!names.has(rec)) {
        const n = nameOf(rec, '%v.'); F.entry.push(`  ${n} = alloca ${type}`); rec.region = F.region; slotTypes.set(n, rec.type);
        if (cnt(rec.type) && !lent(rec)) { F.entry.push(`  store ptr null, ptr ${n}`); if (F.counted) F.counted.push({ s: n, c: cc(rec.type), rec }); }
      }
      return names.get(rec);
    };
    // a float to an int stops the program when it doesn't fit (NaN never does)
    function toInt(v, x, name, line) {
      const a = t(), b = t(), ok = t(), r = t(), good = L('fit'), bad = L('nofit');
      emit(`${a} = fcmp oge double ${v}, ${fmtF(-(2 ** 63))}`); emit(`${b} = fcmp olt double ${v}, ${fmtF(2 ** 63)}`); emit(`${ok} = and i1 ${a}, ${b}`);
      emit(`br i1 ${ok}, label %${good}, label %${bad}, !prof !912`); label(bad);
      call('void', '@sprout_no_int', `i32 ${name.charCodeAt(0)}, double ${x}, i64 ${line || 0}`); emit('unreachable'); label(good);
      emit(`${r} = fptosi double ${v} to i64`); return { v: r, t: 'i64' };
    }
    const conv = (v, from, to, n) => {
      if (from === to) return v;
      if (from === 'i64' && to === 'double') { const r = t(); emit(`${r} = sitofp i64 ${v} to double`); return r; }
      return no(`can't convert ${from} to ${to} natively`, n);
    };

    // ---------------- failure
    // A failure jumps to the innermost handler; with none, a <fails> function sets the global
    // flag and returns, and its caller checks the flag right after the call.
    function failHere(n) {
      const to = F.failTo[F.failTo.length - 1];
      if (to) { leaveArenas(F.failArenas[F.failArenas.length - 1]); emit(`br label %${to}`); return; }
      if (F.fails) { leaveArenas(0); emit('store i1 1, ptr @sprout_.failed'); emit(`br label %${F.exitL}`); return; }
      no('a failure here has no handler', n);
    }
    // A failure context ("region"): locals it may overwrite are snapshotted on entry, heap and global writes go to the runtime
    // undo log, and a failure restores both before the handler. Only what's written before something can still fail counts, and
    // where that's no memory, there's no undo log.
    const regions = new Map();
    const COMPUTES = new Set(['Ident', 'Num', 'Bool', 'Str', 'Null', 'Bin', 'Unary', 'Index', 'Field', 'Or', 'Range', 'Array', 'Fail', 'If', 'Block', 'ExprStmt', 'StructLit', 'EnumLit']);
    // What's known about a function's code: places that are always there (places.js), and what a failure in it has to put
    // back (undo.js). In memory are globals, maps, every struct in a box, and what an inout parameter stands for. (Not if that's a flat
    // struct: whoever calls the function sees to it that it can be put back, and what fails inside the function has a copy of it.)
    const facts = new Map(), about = (f) => {
      if (!facts.has(f)) { const sure = V.places(prog, f, true).sure; facts.set(f, { sure: (e) => sure.has(e), at: new Set([...sure].filter((e) => e.kind === 'Index').map((e) => e.idx)), maps: true, memory: (r) => !!r.global || (!!r.inout && !flat(r.type)), boxed: (e) => !flat(e.ty || (e.rec && e.rec.type)) }); }
      return facts.get(f);
    }, allDeeds = V.callDeeds(about), surely = (e) => about(F.fn).sure(e);
    // In the copy of a function that can't fail, its calls to that copy can't either (V.planFirm)
    const firmly = (e) => !!F.firm && F.firm.calls.has(e), cant = (e) => ({ ...allDeeds(e), fails: false, dirty: false }), deeds = (e) => (firmly(e) ? cant(e) : allDeeds(e));
    // A variable that needs no reference of its own (lent.js): what it stands for is somebody else's
    const lentOf = V.lentVars({ counted: (type) => !!cnt(type), structs: structDefs, enums: enumDefs }), lent = (rec) => !!rec && (!!rec.view || (!!F.borrowed && F.borrowed.has(rec)));      // (view: see $room)
    // a variable gets its value where it's declared
    const begin = (rec, sl, x) => { if (!cnt(rec.type) || lent(rec)) { emit(`store ptr ${x.v}, ptr ${sl}`); return; } setSlot(sl, x, rec.type); declared(rec, sl); };
    // owner: the `try`, `or` or `if` that takes over when something in `node` fails
    function risks(owner, node, sure) {
      const f = F.fn, own = f && V.ownLists(f), lost = f && V.lostLists(f).get(owner);
      return V.risks(node, { ...about(f), calls: deeds, sure: (e) => finds(e) || !!(sure && sure(e)), lost: (r) => !!lost && own.has(r) && lost.has(own.get(r)) });
    }
    // Writes to a list that only this function can see, and that no open region of its own has to put back, need no log.
    // (whole: nor has any of them anything else to put back)
    const quiet = (rec, whole) => { const at = F.fn && rec && V.ownLists(F.fn).get(rec); return !!at && F.open.every((c) => !c.mem || (!whole && !!c.lost && c.lost.has(at))); };
    function region(owner, failL, nodes, body) {
      const r = risks(owner, nodes), mem = r.mem || r.maps, had = F.had.length;
      const inside = new Set(); if (r.locals.size) walkNodes(nodes, (n) => { if (n.kind === 'Let') inside.add(n.rec); });       // (gone after a failure. In a loop's second copy they have names already)
      const saved = [...r.locals].filter((rec) => rec && !rec.global && names.has(rec) && !inside.has(rec)).map(rec => {
        const type = ty(rec.type), ref = isRef(rec), v = ref ? getRaw(varAt(rec), rec.type) : t();
        if (!ref) emit(`${v} = load ${type}, ptr ${names.get(rec)}`);
        if (rec.type.k === 'str') { const sh = countedSlot(null, HELD), n = alloca('i64'); emit(`store i64 ${call('i64', '@sprout_str_hold', `ptr ${sh}, ptr ${v}`)}, ptr ${n}`); return { rec, type, sh, n }; }   // may grow meanwhile
        if (cnt(rec.type)) { const sh = countedSlot(rec.type); call('void', '@sprout_set', `ptr ${sh}, ptr ${v}, i8 ${cc(rec.type)}, i1 0`); return { rec, type, sh, c: cc(rec.type) }; }
        const sh = alloca(type); emit(`store ${type} ${v}, ptr ${sh}`);
        return { rec, type, sh, ref };
      });
      const mark = mem ? call('i64', '@sprout_tx_enter', '') : null;      // nothing in memory to put back: no undo log
      regions.set(failL, { mark, saved, had });
      F.failTo.push(failL); F.failArenas.push(F.arenas.length); F.open.push({ mem, lost: F.fn && V.lostLists(F.fn).get(owner) }); if (mem) F.region++;
      try { return body(); } finally { if (mem) F.region--; F.open.pop(); F.failTo.pop(); F.failArenas.pop(); }
    }
    const txOk = () => call('void', '@sprout_tx_ok', '');
    // A region finished without failing: drop its snapshots and commit.
    function regionOk(failL) {
      const r = regions.get(failL);
      for (const sv of r.saved) if (sv.n || sv.c) letGo(sv.sh, sv.n ? HELD : sv.c);
      if (r.mark) txOk();
    }
    // How many failure contexts are open. A function that nobody calls while one is has nothing to note down but in its own; which those are is
    // known once all code is written (`outside`), so until then this says whose code it's in.
    const callsMade = [], whose = [], depth = () => {
      if (F.region || !F.fn) return 'load i64, ptr @sprout_tx_depth'; const rec = F.fn.rec; if (!whose.includes(rec)) whose.push(rec); return `load i64, ptr @sprout_tx_depth.${whose.indexOf(rec)}`;
    };
    function outside(text) {
      const within = new Set(); for (let size = -1; size !== within.size;) { size = within.size; for (const { from, to, open } of callsMade) if (open || within.has(from)) within.add(to); }
      return text.replace(/load i64, ptr @sprout_tx_depth\.(\d+), !tbaa !903/g, (w, k) => (within.has(whose[k]) ? 'load i64, ptr @sprout_tx_depth, !tbaa !903' : 'add i64 0, 0'));
    }
    // Log a write for rollback. The depth test is inline, so code outside any failure context
    // pays one predictable branch instead of a call.
    function txLog(kind, p, i, cflag = 0) {
      remember(kind >= 2 && kind <= 4 && (!cflag || kind === 4) ? '%VAF' : null, p, () => call('void', '@sprout_tx_log', `i32 ${kind}, ptr ${p}, i64 ${i}, i8 ${cflag}`));
    }
    // the same for n slots in a row
    const txLogs = (kind, p, i, n) => (n === 1 ? txLog(kind, p, i) : remember(kind === 2 ? '%VAF' : null, p, () => call('void', '@sprout_tx_log_slots', `i32 ${kind}, ptr ${p}, i64 ${i}, i64 ${n}`)));
    // the same for n slots from p on, of a struct in a box of its own: p is slot k in there. The note says which struct it's about, because that may
    // be let go of before the `try` is over.
    const boxOf = (p, k) => { if (!k) return p; const b = t(); emit(`${b} = getelementptr inbounds i64, ptr ${p}, i64 ${-k}`); return b; }, asInt = (p) => { const i = t(); emit(`${i} = ptrtoint ptr ${p} to i64`); return i; };
    const boxLogs = (p, k, n) => remember(null, p, () => { const i = asInt(boxOf(p, k)); if (n === 1) call('void', '@sprout_tx_log', `i32 0, ptr ${p}, i64 ${i}, i8 0`); else call('void', '@sprout_tx_log_slots', `i32 0, ptr ${p}, i64 ${i}, i64 ${n}`); });
    // born: p knows when it was made. It's a list (%VAF), bytes (%VBF) or a map (%MAP)
    function remember(born, p, log) {
      const d = t(), c = t(), lg = L('log'), go = L('st');
      emit(`${d} = ${depth()}`); emit(`${c} = icmp ne i64 ${d}, 0`);
      if (born) {
        // an array born inside the innermost open context needs no undo: test its clock inline
        // (all loads and one branch: nothing here depends on the index, so in a loop it's worked out once)
        const bp = born === '%MAP' ? t() : hdr(t()), b = t(), inn = t(), old = t(), need = t();
        emit(`${bp} = getelementptr ${born}, ptr ${p}, i32 0, i32 ${{ '%VAF': 5, '%VBF': 4, '%MAP': 9 }[born]}`); emit(`${b} = load i64, ptr ${bp}`);
        emit(`${inn} = load i64, ptr @sprout_tx_inner`); emit(`${old} = icmp slt i64 ${b}, ${inn}`);
        emit(`${need} = and i1 ${c}, ${old}`); emit(`br i1 ${need}, label %${lg}, label %${go}, !prof !910`);
      } else emit(`br i1 ${c}, label %${lg}, label %${go}`);
      label(lg); log(); emit(`br label %${go}`);
      label(go);
    }
    function handler(l) {
      label(l);
      const r = regions.get(l);
      for (const { rec, type, sh, c, n, ref } of r.saved) if (!ref) {
        const v = t(); emit(`${v} = load ${type}, ptr ${sh}`);
        if (n) { const k = t(); emit(`${k} = load i64, ptr ${n}`); call('void', '@sprout_str_back', `ptr ${v}, i64 ${k}`); }
        if (n || c) { call('void', '@sprout_set', `ptr ${names.get(rec)}, ptr ${v}, i8 ${c || 115}, i1 0`); letGo(sh, n ? HELD : c); }
        else emit(`store ${type} ${v}, ptr ${names.get(rec)}`);
      }
      if (r.mark) call('void', '@sprout_tx_undo', `i64 ${r.mark}`);
      for (const { rec, type, sh, ref } of r.saved) if (ref) { const v = t(); emit(`${v} = load ${type}, ptr ${sh}`); putRaw(varAt(rec), rec.type, v); }      // last: what stands in the log came after this
      emit('store i1 0, ptr @sprout_.failed');
      if (F.loops.length) letGoOf(F.had.slice(r.had));
    }
    function checkBounds(i, len, n) {
      const ok = L('in'), bad = L('oob'), c = t();
      emit(`${c} = icmp ult i64 ${i}, ${len}`); emit(`br i1 ${c}, label %${ok}, label %${bad}`);
      label(bad); failHere(n); label(ok);
    }

    // ---------------- bytes + arrays: %VB = {i64 len, ptr data}; %VA = {i64 len, i64 cap, ptr data}
    const field = (p, ty2, idx, ft) => { const g = hdr(t()), r = t(); if (idx === 0) lenPtrs.add(g); emit(`${g} = getelementptr ${ty2}, ptr ${p}, i32 0, i32 ${idx}`); emit(`${r} = load ${ft}, ptr ${g}`); return r; };
    // (F.heads: the parameters whose length and place are known since the function began, see fnText. F.headOf: the same for what was read out of one)
    const headed = (p, what, read) => { const h = F.headOf.get(p); return h ? h[what] : read(); };
    const blen = (b) => headed(b, 'len', () => field(b, '%VB', 0, 'i64'));
    const bdata = (b) => headed(b, 'data', () => field(b, '%VB', 1, 'ptr'));
    const alen = (a) => headed(a, 'len', () => field(a, '%VA', 0, 'i64'));
    const adata = (a) => headed(a, 'data', () => field(a, '%VA', 2, 'ptr'));
    // An array or bytes argument always points at a live header (the caller holds it), so LLVM may read
    // its length, data pointer and birth stamp once, before a loop, instead of on every access.
    const headAttr = (tp) => tp && tp.k === 'arr' ? ' nonnull align 8 dereferenceable(56)' : tp && tp.k === 'bytes' ? ' nonnull align 8 dereferenceable(40)' : '';
    // [bool] keeps one byte per element (the runtime's VA.w == 1); every other array, 8
    const boolArr = (tp) => !!(tp && tp.k === 'arr' && tp.of && tp.of.k === 'bool');
    const loadBool = (p) => { const x = t(), b = t(); emit(`${x} = load i8, ptr ${p}`); emit(`${b} = icmp ne i8 ${x}, 0`); return b; };
    const noBits = (tt) => { if (tt[0] === '%') throw new Error(`internal: a flat struct (${tt}) where one number should be`); };
    const toBits = (v, tt) => { if (tt === 'i64') return v; noBits(tt); const r = t(); emit(tt === 'double' ? `${r} = bitcast double ${v} to i64` : tt === 'ptr' ? `${r} = ptrtoint ptr ${v} to i64` : `${r} = zext i1 ${v} to i64`); return r; };
    const fromBits = (v, tt) => { if (tt === 'i64') return v; noBits(tt); const r = t(); emit(tt === 'double' ? `${r} = bitcast i64 ${v} to double` : tt === 'ptr' ? `${r} = inttoptr i64 ${v} to ptr` : `${r} = trunc i64 ${v} to i1`); return r; };

    // ---- flat structs, and the slots of boxes ----
    // Where the fields of a box (or of a case of an enum) are: `at` counts in slots.
    const layouts = new Map(), layout = (fields) => { if (!layouts.has(fields)) { let n = 0; const at = fields.map((f) => { const k = n; n += slotsOf(f.type); return k; }); layouts.set(fields, { at, n }); } return layouts.get(fields); };
    // k: which field it is, at: its first slot
    function fieldAt(type, name, n) {
      if (!type || type.k !== 'struct') no(`fields of ${type ? V.showType(type) : '?'} aren't native`, n);
      const st = structDefs.get(type.name), k = st.fields.findIndex((f) => f.name === name); if (k < 0) no(`${type.name} has no field '${name}'`, n);
      return { k, at: layout(st.fields).at[k], type: st.fields[k].type };
    }
    const boxes = V.boxCode({ structs: structDefs, enums: enumDefs, letter: cnt, layout, quoted: (text) => quoted(utf8(text)), arena: usesArena });
    const whatIs = (type, vi, n) => boxes.what(vi === undefined ? type.name : `${type.name}.${vi}`, type, vi === undefined ? desc(type, n) : caseDesc(type.name, vi, n));
    const step = (p, k) => { if (!k) return p; const r = t(); if (eltPtrs.has(p)) { elt(r); if (eltScope.has(p)) eltScope.set(r, eltScope.get(p)); } emit(`${r} = getelementptr inbounds i64, ptr ${p}, i64 ${k}`); return r; };
    // A flat struct put together from its fields (of(type, slot, k): the value of the k-th), and one field of it.
    function build(type, of) {
      const T = ty(type); let v = 'poison';
      flat(type).fields.forEach((f, k) => { let x = of(f.type, f.at, k), tt = ty(f.type); if (tt === 'i1') { x = toBits(x, tt); tt = 'i64'; } const r = t(); emit(`${r} = insertvalue ${T} ${v}, ${tt} ${x}, ${k}`); v = r; });
      return v;
    }
    const part = (v, type, k) => { const r = t(), f = flat(type).fields[k]; emit(`${r} = extractvalue ${ty(type)} ${v}, ${k}`); return f.type.k === 'bool' ? fromBits(r, 'i1') : r; };
    // A value of any type from slots, and into them. A flat struct goes number by number: LLVM sees through that better than through a whole one.
    function getRaw(p, type, n) {
      if (flat(type)) return build(type, (f, at) => getRaw(step(p, at), f));
      const tt = ty(type, n), r = t(); if (tt === 'double') { emit(`${r} = load double, ptr ${p}`); return r; }
      emit(`${r} = load i64, ptr ${p}`); return fromBits(r, tt);
    }
    function putRaw(p, type, v) {
      const f = flat(type); if (f) { f.fields.map((g, k) => part(v, type, k)).forEach((x, k) => putRaw(step(p, f.fields[k].at), f.fields[k].type, x)); return; }
      const tt = ty(type); emit(tt === 'double' ? `store double ${v}, ptr ${p}` : `store i64 ${toBits(v, tt)}, ptr ${p}`);
    }
    // in memory of its own, for the runtime to look at
    const spill = (v, type) => { const p = alloca(ty(type)); emit(`store ${ty(type)} ${v}, ptr ${p}`); return p; };
    const sameFlat = (a, b, type) => flat(type).fields.map((f, k) => {
      const x = part(a, type, k), y = part(b, type, k); if (flat(f.type)) return sameFlat(x, y, f.type);
      const r = t(); emit(f.type.k === 'float' ? `${r} = fcmp oeq double ${x}, ${y}` : `${r} = icmp eq ${ty(f.type)} ${x}, ${y}`); return r;
    }).reduce((x, y) => { const r = t(); emit(`${r} = and i1 ${x}, ${y}`); return r; });
    // A variable that stands for a struct somewhere else (an inout parameter, or the x of `for &x`) holds its address. varAt: where a flat struct's numbers are.
    const isRef = (rec) => (!!rec.inout || !!rec.byRef) && !!flat(rec.type);
    const varAt = (rec, n) => { if (!isRef(rec)) return slot(rec, ty(rec.type, n)); const r = elt(t()); emit(`${r} = load ptr, ptr ${slot(rec, 'ptr')}`); return r; };
    // The x of `for &x`: also which list it's in, and which slot it starts at. That's what the undo log wants, as a list can move when it grows.
    const homes = new Map(), homeOf = (rec) => { if (!homes.has(rec)) homes.set(rec, ['list', 'slot'].map((k) => ({ name: `${rec.name}.${k}`, module: rec.module, global: rec.global }))); return homes.get(rec); };
    // Where a flat struct or a field is right now, to read it. Null if it's nowhere: what a call gives back, say.
    function home(e) {
      if (e.kind === 'Ident') return e.rec && !e.rec.kind && flat(e.rec.type) ? varAt(e.rec, e) : null;
      if (e.kind === 'Index') return e.obj.ty && e.obj.ty.k === 'arr' && flat(e.obj.ty.of) ? elemPtr(e.obj, e.idx).p : null;
      if (e.kind !== 'Field' || e.modRec) return null;
      const f = fieldAt(e.obj.ty, e.name, e); if (!flat(e.obj.ty)) return step(elt(expr(e.obj).v), f.at);
      const p = home(e.obj); return p && step(p, f.at);
    }

    // A packed list (planPacked in lanes.js): an ordinary list of ints that holds 64 flags each, and how many flags
    // there are in a variable of its own. Nothing about it ever has to be undone.
    const packed = (node) => node.kind === 'Ident' && !!node.rec && !!node.rec.packed;
    const bitLens = new Map(), bitLenAt = (rec) => { if (!bitLens.has(rec)) bitLens.set(rec, alloca('i64')); return bitLens.get(rec); };
    const bitLen = (rec) => { const r = t(); emit(`${r} = load i64, ptr ${bitLenAt(rec)}`); return r; };
    const lenOf = (node, a) => (packed(node) ? bitLen(node.rec) : alen(a));
    const bitAt = (i) => { const a = t(), k = t(); emit(`${a} = trunc i64 ${i} to i8`); emit(`${k} = and i8 ${a}, 7`); return k; };      // which of the byte's flags
    const loadBit = (p, i) => { const x = t(), s = t(), b = t(); emit(`${x} = load i8, ptr ${p}`); emit(`${s} = lshr i8 ${x}, ${bitAt(i)}`); emit(`${b} = trunc i8 ${s} to i1`); return b; };
    const flagPtr = (objNode, a, i) => { let k = i; if (packed(objNode)) { k = t(); emit(`${k} = lshr i64 ${i}, 3`); } const p = scoped(elt(t()), objNode); emit(`${p} = getelementptr i8, ptr ${adata(a)}, i64 ${k}`); return p; };
    const loadFlag = (objNode, p, i) => (packed(objNode) ? loadBit(p, i) : loadBool(p));

    const there = (idxNode) => (!!quick && quick.there.has(idxNode)) || (!!fast && fast.at.has(idxNode)) || vouched.at.has(idxNode) || about(F.fn).at.has(idxNode);      // this index is always inside the list
    const finds = (e) => surely(e) || vouched.ok.has(e) || (!!fast && fast.ok.has(e));      // whatever e looks up is there
    const tested = (sum) => !!sum && (vouched.nsw.has(sum) || vouched.at.has(sum) || (!!fast && fast.nsw.has(sum)));      // it was found to fit
    const indexes = (known) => known.map((k) => k.n.idx).filter(Boolean);
    // what f writes runs only after a test that all of this is there
    function vouching(known, f) {
      const add = (set, l) => l.filter((x) => !set.has(x) && set.add(x)), ok = add(vouched.ok, known.map((k) => k.n)), at = add(vouched.at, indexes(known));
      try { return f(); } finally { ok.forEach((x) => vouched.ok.delete(x)); at.forEach((x) => vouched.at.delete(x)); }
    }
    const inBounds = (i, arr, idxNode, objNode) => { if (!there(idxNode)) checkBounds(i, lenOf(objNode, arr), idxNode); };
    const scoped = (p, objNode) => { const m = fast && objNode.kind === 'Ident' && fast.scopes.get(objNode.rec); if (m) eltScope.set(p, m); return p; };
    // xs[i] on a named array of plain values, where neither part can itself fail
    const cantFail = (e) => e.kind === 'Num' || (e.kind === 'Ident' && e.ty && e.ty.k === 'int') || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && cantFail(e.l) && cantFail(e.r));
    const plainIndex = (e) => e.kind === 'Index' && e.obj.kind === 'Ident' && e.obj.ty && e.obj.ty.k === 'arr' && (['int', 'float', 'bool'].includes(e.obj.ty.of && e.obj.ty.of.k) || !!flat(e.obj.ty.of)) && cantFail(e.idx);
    // the address of an element that's there, in a list with 8 bytes for each number
    const cellPtr = (objNode, arr, i) => { const of = objNode.ty.of, p = scoped(elt(t()), objNode); emit(`${p} = getelementptr ${flat(of) ? ty(of) : 'i64'}, ptr ${adata(arr)}, i64 ${i}`); return p; };
    // slot k of element i
    const slotAt = (i, n, k) => { let r = i; if (n > 1) { r = t(); emit(`${r} = mul nsw i64 ${i}, ${n}`); } if (k) { const q = t(); emit(`${q} = add nsw i64 ${r}, ${k}`); r = q; } return r; };
    const elemPtr = (objNode, idxNode) => { const o = expr(objNode); return elemAt(objNode, idxNode, o, expr(idxNode)); };
    // the bounds check and the address: any code run after this may move the elements
    function elemAt(objNode, idxNode, o, i) {
      const k = objNode.ty.k;
      if (k === 'bytes') { if (!there(idxNode)) checkBounds(i.v, blen(o.v), idxNode); const p = scoped(elt(t()), objNode); emit(`${p} = getelementptr i8, ptr ${bdata(o.v)}, i64 ${i.v}`); return { p, kind: 'bytes', vb: o.v }; }
      if (k === 'arr' && boolArr(objNode.ty)) { inBounds(i.v, o.v, idxNode, objNode); const p = flagPtr(objNode, o.v, i.v); return { p, kind: 'bools', arr: o.v, i: i.v, bits: packed(objNode) }; }
      if (k === 'arr') { inBounds(i.v, o.v, idxNode, objNode); return { p: cellPtr(objNode, o.v, i.v), kind: 'arr', elt: ty(objNode.ty.of, objNode), arr: o.v, i: i.v }; }
      return no(`indexing ${V.showType(objNode.ty)} isn't native yet`, objNode);
    }

    // What leads to a struct (the last list on the way and its index, or the variable) is worked out once, in its turn. The struct
    // itself is looked up when it's needed, by calling at(): code that ran in between can have put another in its place.
    // later: code that does more than compute runs in between. hold(v, type) keeps a list or map alive for as long as it's needed.
    // keep: a flat struct's address is used while other code runs, which may let go of what it's in: then that's held as well.
    // log(p, k, n): n numbers from slot k of the struct on are about to change, and p is where the first of them is.
    // at(r): r is the same place, written elsewhere in the program, and this look-up is that one: it checks what that one has to.
    function placeAt(e, later, hold, keep) {
      if (e.kind === 'Ref') return placeAt(e.e, later, hold, keep);
      const log = (p, k, n) => txLogs(0, p, 0, n), none = () => {}, mine = (x) => x.kind === 'Ident' && !!x.rec && !x.rec.global && !lent(x.rec);       // (mine: nobody else can put another list there)
      if (e.kind === 'Ident') {
        if (!flat(e.rec && e.rec.type)) return { at: () => elt(expr(e).v), log: boxLogs };
        // our own variable, or an inout parameter: whoever wants it put back has a copy of it
        return { at: () => varAt(e.rec, e), log: e.rec.byRef ? (p, k, n) => logHome(e.rec, k, n) : e.rec.global && !e.rec.inout ? log : none };
      }
      if (e.kind === 'Field' && !e.modRec) {
        const f = fieldAt(e.obj.ty, e.name, e), o = placeAt(e.obj, later, hold, keep), box = !flat(e.obj.ty);
        if (flat(f.type)) return { at: (r) => { const p = o.at(r && r.obj); if (box && keep) hold(p, e.obj.ty); return step(p, f.at); }, log: (p, k, n) => o.log(p, f.at + k, n) };
        return { at: (r) => elt(getRaw(step(o.at(r && r.obj), f.at), f.type, e)), log: boxLogs };
      }
      const k = e.kind === 'Index' && e.obj.ty && e.obj.ty.k;
      if (k === 'arr' || k === 'map') {
        const of = e.obj.ty.of, f = flat(of), et = ty(of, e); ty(e.obj.ty, e); const o = expr(e.obj); if (later || !onlyComputes(e.idx) || (f && keep && !mine(e.obj))) hold(o.v, e.obj.ty);
        const i = expr(e.idx);
        if (f) return { at: (r = e) => elemAt(e.obj, r.idx, o, i).p, log: (p, j, n) => { if (!noLog(e.obj)) txLogs(2, o.v, slotAt(i.v, f.slots, j), n); } };
        if (k === 'arr') return { at: (r = e) => elt(getRaw(elemAt(e.obj, r.idx, o, i).p, of, e)), log: boxLogs };
        if (later) hold(i.v, STR); return { at: () => { const p = call('ptr', '@sprout_map_get', `ptr ${o.v}, ptr ${i.v}`); nullFails(p, e); const r = t(); emit(`${r} = load i64, ptr ${p}`); return elt(fromBits(r, et)); }, log: boxLogs };
      }
      const x = expr(e); if (flat(e.ty)) { const p = spill(x.v, e.ty); return { at: () => p, log: none }; }
      if (later) hold(x.v, e.ty); return { at: () => elt(x.v), log: boxLogs };
    }
    // the x of `for &x in xs`: n of its numbers, from the k-th on, are about to change
    function logHome(rec, k, n) {
      const [list, at] = homeOf(rec); if (list.of && noLog(list.of)) return;
      const a = t(), i = t(); emit(`${a} = load ptr, ptr ${slot(list, 'ptr')}`); emit(`${i} = load i64, ptr ${slot(at, 'i64')}`); txLogs(2, a, slotAt(i, 1, k), n);
    }
    // What a statement or a call works on is kept alive until drop().
    function holder() {
      const hs = [];
      return { hold(v, type) { const h = countedSlot(type); call('void', '@sprout_set', `ptr ${h}, ptr ${v}, i8 ${cc(type)}, i1 0`); hs.push([h, type]); }, drop() { if (!F.term) for (const [h, type] of hs) call('void', '@sprout_set', `ptr ${h}, ptr null, i8 ${cc(type)}, i1 1`); } };
    }

    const clone = (v, type) => { ty(type); return call('ptr', boxes.copy(type, whatIs) || '@sprout_struct_clone', `ptr ${v}`); };
    // Values worked out one after the other, each as it was at that moment: a struct that a later one changes is copied, and what a
    // later one could free is held.
    function inTurn(es) {
      const later = V.changedLater(es, structDefs);
      return es.map((a, i) => {
        const x = expr(a); if (flat(a.ty)) return x; if (later[i]) return { v: fresh(clone(x.v, a.ty), a.ty), t: x.t };
        if (cnt(a.ty) && es.slice(i + 1).some((b) => V.mayMutate(b) && !onlyComputes(b))) { retainV(x.v, a.ty); fresh(x.v, a.ty); }
        return x;
      });
    }
    // Copies come back owned (+1).
    const cp = (node, x) => (!x.own && V.needsCopy(node) && node.ty.k === 'struct' && !flat(node.ty)) ? { v: clone(x.v, node.ty), t: x.t, own: true } : x;
    const cpRet = (node, x) => (!x.own && (V.needsCopyOnReturn(node) || (node.kind === 'Ident' && lent(node.rec))) && node.ty.k === 'struct' && !flat(node.ty)) ? { v: clone(x.v, node.ty), t: x.t, own: true } : x;

    // ---------------- reference counting (structs, arrays, maps and strings)
    // Every place that holds a struct, array, map or string (variable, field, element, undo-log entry) owns
    // one reference. Expression results are borrowed; a result that comes back owned (a call's
    // return, a copy) is parked in a per-site slot that is released when the site runs again or
    // the function returns.
    // (HELD: a text that a failure may have to bring back, as long as it was then. See sprout_str_hold.)
    // A struct or enum value in a box of its own. What goes into it is worked out first, so nobody ever has one that's half done.
    function contents(cells) {
      return cells.map(({ at, type, value }, i) => {
        const tt = ty(type, value); let x = storable(value);
        if (x.own && cells.slice(i + 1).some((c) => leaves(c.value))) x = { v: fresh(x.v, type), t: x.t };      // (what's let go of if a later one fails)
        return { at, type, own: x.own, v: conv(x.v, x.t, tt, value) };
      });
    }
    const newBox = (n, what) => { const make = boxes.make(n); return make ? call('ptr', make, `ptr ${what}`) : call('ptr', '@sprout_struct_new', `i64 ${n}, ptr ${what}`); };
    function filled(box, cells) {
      for (const { at, type, own, v } of cells) {
        if (usesArena && cnt(type)) { call('void', '@sprout_field_init', `ptr ${box}, i64 ${at}, ptr ${v}, i8 ${cc(type)}, i1 ${own ? 1 : 0}`); continue; }
        if (!own) retainV(v, type); putRaw(step(elt(box), at), type, v);
      }
      return { v: box, t: 'ptr', own: true };
    }
    // Can the code jump away from the middle of this?
    const leaves = (n) => { let away = risks(null, n).fails; walkNodes(n, (x) => { if (['Return', 'Break', 'Continue'].includes(x.kind)) away = true; }); return away; };

    const HELD = 107, letGo = (sl, c) => (c === HELD ? call('void', '@sprout_str_unheld', `ptr ${sl}`) : call('void', '@sprout_set', `ptr ${sl}, ptr null, i8 ${c}, i1 1`));
    function countedSlot(type, c = cc(type)) { const s2 = alloca('ptr'); slotTypes.set(s2, type); F.entry.push(`  store ptr null, ptr ${s2}`); if (F.counted) F.counted.push({ s: s2, c }); if (c !== HELD) mayHold(s2, c); return s2; }
    function fresh(v, type) { if (!cnt(type) || v == null) return v; const s2 = countedSlot(type); call('void', '@sprout_set', `ptr ${s2}, ptr ${v}, i8 ${cc(type)}, i1 1`); return v; }
    function expr(e) { const x = exprRaw(e); return x.own ? { v: fresh(x.v, e.ty), t: x.t } : x; }
    // The value to store somewhere: copied if it's a struct someone else can see; may be owned.
    const storable = (node) => cp(node, exprRaw(node));
    // Store into a variable's slot,
    const setSlot = (sl, x, type) => call('void', '@sprout_set', `ptr ${sl}, ptr ${x.v}, i8 ${cc(type)}, i1 ${x.own ? 1 : 0}`);
    // into slot k of a struct in a box of its own,
    const setField = (p, k, x, type) => call('void', '@sprout_set_logged', `ptr ${p}, ptr ${x.v}, i8 ${cc(type)}, i1 ${x.own ? 1 : 0}, ptr ${boxOf(p, k)}`);
    // and where a map's value is.
    const setValue = (m, p, x, type) => call('void', '@sprout_map_store', `ptr ${m}, ptr ${p}, ptr ${x.v}, i8 ${cc(type)}, i1 ${x.own ? 1 : 0}`);
    // Assigning a variable: one declared outside the current arena block takes a lifted value;
    // a global declared inside it needs only the undo log.
    function setVar(rec, sl, x) {
      const fn = rec.global ? (F.arenas.length && !outerVar(rec) ? '@sprout_set_logged_keep' : '@sprout_set_logged') : outerVar(rec) ? '@sprout_set_out' : '@sprout_set';
      call('void', fn, `ptr ${sl}, ptr ${x.v}, i8 ${cc(rec.type)}, i1 ${x.own ? 1 : 0}${rec.global ? ', ptr null' : ''}`);
    }
    const retainV = (v, type) => { if (cnt(type)) retain(v, cc(type)); };
    // Return through the function's exit block, which releases every counted slot.
    function retVia(x, type) {
      if (x && x.v != null) { if (cnt(type) && !x.own) retainV(x.v, type); emit(`store ${F.ret} ${x.v}, ptr ${F.retSlot}`); }
      emit(`br label %${F.exitL}`);
    }

    // ---------------- texts that are let go of early
    // A text only grows where it is while nobody else has it. So in a loop nobody keeps one longer than needed: a temporary lets go of it
    // when its statement is done (or its condition), a variable after the last statement that uses it, and whatever a failure or a jump
    // leaves behind, then. F.live: the slots that may have a text here. F.had: every slot that was ever in it, in turn.
    const kinds = new Map(), mayHold = (sl, c) => { kinds.set(sl, c); F.live.push(sl); F.had.push(sl); }, declared = (rec, sl) => { if (cnt(rec.type)) mayHold(sl, cc(rec.type)); };
    const letGoOf = (slots) => {
      if (!F.term) for (const sl of new Set(slots)) {
        const x = t(); emit(`${x} = load ptr, ptr ${sl}`); emit(`store ptr null, ptr ${sl}`); release(x, kinds.get(sl), slotTypes.get(sl));
      }
    };
    const doneSince = (n, always) => { const l = F.live.splice(n); if (always || F.loops.length) letGoOf(l); };
    // statement number -> the text variables of these statements that aren't used after it
    function lastUses(stmts) {
      const at = new Map(), out = new Map();
      const used = (rec, i) => { if (at.has(rec)) at.set(rec, i); if (lent(rec) && F.lent.has(rec)) for (const r of F.lent.get(rec)) if (at.has(r)) at.set(r, i); };      // (what's lent is there for as long as what it was read out of)
      stmts.forEach((s, i) => { if (s.kind === 'Let' && cnt(s.rec.type) && !lent(s.rec)) at.set(s.rec, i); if (at.size) walkNodes(s, (n) => { if (n.kind === 'Ident') used(n.rec, i); }); });
      for (const [rec, i] of at) { if (!out.has(i)) out.set(i, []); out.get(i).push(rec); } return out;
    }

    // ---------------- arenas (see the runtime): `arena { ... }`
    // Every way out of the block (its end, return, break, continue, a failure) releases what the
    // block's own variables and temporaries hold, then ends the arena. The exit code is written
    // once the whole block is generated, so it covers slots that appear after an early exit.
    function leaveArenas(depth) {
      if (F.arenas.length <= depth) return;
      if (F.term) label(L('dead'));
      for (let i = F.arenas.length - 1; i >= depth; i--) F.body.push(`  ;@arena-exit ${F.arenas[i].id}`);
    }
    // A variable declared before (outside) the innermost arena block of this function.
    const outerVar = (rec) => F.arenas.length > 0 && !((rec.arenaLevel || 0) >= F.arenas.length);
    // The value as one that may outlive any arena: a +1 heap reference.
    const keepV = (v, type, own) => ({ v: call('ptr', '@sprout_arena_keep', `ptr ${v}, i8 ${cc(type)}, i1 ${own ? 1 : 0}`), own: true });
    function arenaBlock(e, into, rt) {
      const tok = alloca('i64'); emit(`store i64 ${call('i64', '@sprout_arena_enter', '')}, ptr ${tok}`);
      const a = { id: arenaId++, tok, start: F.counted.length, gstart: countedGlobals.length, level: F.arenas.length + 1 };
      F.arenas.push(a);
      const inner = into ? alloca(rt) : null;
      if (into) blockInto(e.body, inner, rt); else block(e.body);
      if (!F.term) {
        if (into) {
          const r = t(); emit(`${r} = load ${rt}, ptr ${inner}`);
          emit(`store ${rt} ${cnt(e.ty) ? keepV(r, e.ty, false).v : r}, ptr ${into}`);
        }
        leaveArenas(a.level - 1);
      }
      F.arenas.pop();
      const lines = [];
      for (const { s: sl, c } of F.counted.slice(a.start)) lines.push(c === HELD ? `  call void @sprout_str_unheld(ptr ${sl})` : `  call void @sprout_set(ptr ${sl}, ptr null, i8 ${c}, i1 1)`);
      for (const { s: sl, c, rec } of countedGlobals.slice(a.gstart)) if (rec && rec.arenaLevel >= a.level) lines.push(`  call void @sprout_set(ptr ${sl}, ptr null, i8 ${c}, i1 1)`);
      const mark = `  ;@arena-exit ${a.id}`;
      F.body = F.body.flatMap(l => { if (l !== mark) return [l]; const x = t(); return [...lines, `  ${x} = load i64, ptr ${tok}`, `  call void @sprout_arena_exit(i64 ${x})`]; });
    }

    // ---------------- expressions -> { v, t }
    // `t + reset()`: t's text is read first, then reset() may drop the last reference to it. So a
    // reference read before a sibling that does more than compute is held until this runs again.
    const holds = new Set(), SPLIT = new Set(['Bin', 'Call', 'Index', 'Array', 'StructLit', 'EnumLit', 'Range']);
    function markHolds(e) {
      const parts = [], add = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) x.forEach(add); else if (x.kind) parts.push(x); else for (const k in x) if (!SKIP.has(k)) add(x[k]); };
      for (const k in e) if (!SKIP.has(k)) add(e[k]);
      let risky = false;
      for (let i = parts.length - 1; i >= 0; i--) { if (risky && parts[i].ty && cnt(parts[i].ty)) holds.add(parts[i]); if (!onlyLooks(parts[i])) risky = true; }
    }
    function held(v, type) { const h = countedSlot(type); call('void', '@sprout_set', `ptr ${h}, ptr ${v}, i8 ${cc(type)}, i1 0`); return v; }
    function exprRaw(e) {
      if (SPLIT.has(e.kind)) markHolds(e);
      const x = exprOf(e);
      if (holds.has(e) && !x.own && x.t === 'ptr') held(x.v, e.ty);
      return x;
    }
    function exprOf(e) {
      switch (e.kind) {
        case 'Num': return e.isFloat || (e.ty && e.ty.k === 'float') ? { v: fmtF(e.value), t: 'double' } : { v: e.raw || String(e.value), t: 'i64' };
        case 'Bool': return { v: e.value ? '1' : '0', t: 'i1' };
        case 'Str': return { v: strConst(e.value), t: 'ptr' };
        case 'Null': return no('null has no native form; use null_ptr() for C pointers', e);
        case 'Ident': {
          if (e.opened && packed(e)) { const a = t(); emit(`${a} = load ptr, ptr ${slot(e.rec, 'ptr')}`); return { v: call('ptr', '@sprout_bits_open', `ptr ${adata(a)}, i64 ${bitLen(e.rec)}`), t: 'ptr', own: true }; }
          if (e.constPI) return { v: fmtF(Math.PI), t: 'double' };
          if (e.constInt) return { v: e.constInt, t: 'i64' };
          if (!e.rec || e.rec.kind) no(`'${e.name}' can't be used as a value natively`, e);
          const type = ty(e.rec.type, e); if (flat(e.rec.type) && (e.rec.global || isRef(e.rec))) return { v: getRaw(varAt(e.rec, e), e.rec.type), t: type };
          const r = t(); emit(`${r} = load ${type}, ptr ${slot(e.rec, type)}`); if (F.heads.has(e.rec)) F.headOf.set(r, F.heads.get(e.rec)); return { v: r, t: type };
        }
        case 'Unary': {
          const a = expr(e.e);
          if (e.op === '-' && a.t === 'i64' && e.e.kind !== 'Num' && !quick && !tested(e) && !fits(R.of(e))) {
            const z = t(), bad = L('ovf'), ok = L('ok'), n = t(); emit(`${z} = icmp eq i64 ${a.v}, -9223372036854775808`); emit(`br i1 ${z}, label %${bad}, label %${ok}, !prof !910`);
            label(bad); overflowed('n', a.v, 0, e.line); label(ok); emit(`${n} = sub nsw i64 0, ${a.v}`); return { v: n, t: 'i64' };
          }
          const r = t();
          if (e.op === '!') emit(`${r} = xor i1 ${a.v}, 1`);
          else emit(a.t === 'double' ? `${r} = fneg double ${a.v}` : `${r} = sub i64 0, ${a.v}`);
          return { v: r, t: a.t };
        }
        case 'Bin': return bin(e);
        case 'Call': return callExpr(e);
        case 'Index': {
          const ok = e.obj.ty && e.obj.ty.k;
          if (ok === 'str') { const x = expr(e.obj), i = expr(e.idx); const v = call('ptr', '@sprout_str_at', `ptr ${x.v}, i64 ${i.v}`); nullFails(v, e); return { v, t: 'ptr', own: true }; }
          if (ok === 'map') {
            const et = ty(e.obj.ty.of, e), tw = twins.get(e); ty(e.obj.ty, e); const m = tw ? tw.m : expr(e.obj), k = tw ? tw.k : expr(e.idx);
            const p = call('ptr', '@sprout_map_get', `ptr ${m.v}, ptr ${k.v}`); if (tw) emit(`store ptr ${p}, ptr ${tw.at}`); nullFails(p, e);
            const x = t(); emit(`${x} = load i64, ptr ${p}`); return { v: fromBits(x, et), t: et };
          }
          const ep = elemPtr(e.obj, e.idx); const r = t();
          if (ep.kind === 'bytes') { const x = t(); emit(`${x} = load i8, ptr ${ep.p}`); emit(`${r} = zext i8 ${x} to i64`); return { v: r, t: 'i64' }; }
          if (ep.kind === 'bools') return { v: loadFlag(e.obj, ep.p, ep.i), t: 'i1' };
          const v = getRaw(ep.p, e.obj.ty.of); if (quick && quick.reads.has(e)) quick.look(v); return { v, t: ep.elt };
        }
        case 'Array': {
          if (e.items.length && !cnt(e.ty.of) && !boolArr(e.ty)) {     // numbers: it's as long as it will be from the start, and nobody sees it before it's done
            const of = e.ty.of, et = ty(of, e), n = slotsOf(of), a = fresh(call('ptr', '@sprout_arr_new_w', `i64 ${e.items.length}, i64 ${8 * n}`), e.ty), once = e.items.every(onlyComputes) && adata(a);
            e.items.forEach((it, i) => { const x = storable(it), v = conv(x.v, x.t, et, it), p = elt(t()); emit(`${p} = getelementptr i64, ptr ${once || adata(a)}, i64 ${i * n}`); putRaw(p, of, v); });
            return { v: a, t: 'ptr' };
          }
          // [] fits any element type: it has no room yet, and how wide its elements are is settled at the first push
          const a = e.items.length && boolArr(e.ty) ? call('ptr', '@sprout_arr_new_w', 'i64 0, i64 1') : call('ptr', '@sprout_arr_new', 'i64 0');
          if (!e.items.length) return { v: a, t: 'ptr', own: true };
          const et = ty(e.ty.of, e); fresh(a, e.ty);   // parked first, so a failing item can't leak it
          if (cnt(e.ty.of)) call('void', '@sprout_arr_set_desc', `ptr ${a}, ptr ${strConst(desc(e.ty.of))}`);
          for (const it of e.items) {
            let x = storable(it);
            if (usesArena && cnt(e.ty.of)) x = { ...x, ...keepV(x.v, e.ty.of, x.own) };   // arrays live on the heap
            else if (!x.own) retainV(x.v, e.ty.of);
            call('void', '@sprout_arr_push', `ptr ${a}, i64 ${toBits(conv(x.v, x.t, et, it), et)}`);
          }
          return { v: a, t: 'ptr' };
        }
        case 'Or': {
          if (e.ty && e.ty.k === 'void') {   // a statement like  py.exec(code) or print("no python")
            const failL = L('or.fail'), end = L('or.end');
            region(e, failL, e.l, () => { exprRaw(e.l); regionOk(failL); });
            emit(`br label %${end}`);
            handler(failL); exprRaw(e.r); emit(`br label %${end}`);
            label(end); return { v: null, t: 'void' };
          }
          const rt = ty(e.ty, e); if (plainIndex(e.l) && there(e.l.idx)) { const x = expr(e.l); return { v: conv(x.v, x.t, rt, e), t: rt }; }       // it's never the other
          const sl = alloca(rt);
          if (plainIndex(e.l)) {   // `xs[i] or d`: a bounds test and nothing else
            const o = expr(e.l.obj), i = expr(e.l.idx), c = t(), yes = L('at'), no2 = L('past'), end = L('or.end');
            emit(`${c} = icmp ult i64 ${i.v}, ${lenOf(e.l.obj, o.v)}`); emit(`br i1 ${c}, label %${yes}, label %${no2}`);
            label(yes); let v;
            if (boolArr(e.l.obj.ty)) v = { v: loadFlag(e.l.obj, flagPtr(e.l.obj, o.v, i.v), i.v), t: 'i1' };
            else v = { v: getRaw(cellPtr(e.l.obj, o.v, i.v), e.l.obj.ty.of, e), t: ty(e.l.obj.ty.of, e) };
            emit(`store ${rt} ${conv(v.v, v.t, rt, e)}, ptr ${sl}`); emit(`br label %${end}`);
            label(no2); const b = expr(e.r); emit(`store ${rt} ${conv(b.v, b.t, rt, e)}, ptr ${sl}`); emit(`br label %${end}`);
            label(end); const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt };
          }
          const failL = L('or.fail'), end = L('or.end');
          const own = handsOver(e, sl);
          region(e, failL, e.l, () => { giveTo(e.l, sl, rt, e); regionOk(failL); });
          emit(`br label %${end}`);
          handler(failL); giveTo(e.r, sl, rt, e); emit(`br label %${end}`);
          label(end); const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt, own };
        }
        case 'If': { const rt = ty(e.ty, e); if (rt === 'void') { ifStmt(e, null); return { v: null, t: 'void' }; } const sl = alloca(rt), own = handsOver(e, sl); ifStmt(e, sl, rt); const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt, own }; }
        case 'Arena': {
          const rt = ty(e.ty, e);
          if (rt === 'void') { arenaBlock(e, null); return { v: null, t: 'void' }; }
          const sl = alloca(rt); arenaBlock(e, sl, rt);
          const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt, own: !!cnt(e.ty) };
        }
        case 'Block': case 'Unsafe': case 'Try': {
          const rt = ty(e.ty, e), b = e.kind === 'Unsafe' ? e.body : e; if (rt === 'void') { if (e.kind === 'Try') tryStmt(e, null); else b.stmts.forEach((s) => stmt(s)); return { v: null, t: 'void' }; }
          const sl = alloca(rt), own = handsOver(e, sl); if (e.kind === 'Try') tryStmt(e, sl, rt); else blockInto(b, sl, rt);
          const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt, own };
        }
        case 'Field': {
          if (e.modRec) no(`module functions can't be used as values natively`, e);
          const f = fieldAt(e.obj.ty, e.name, e), t0 = ty(f.type, e), p = home(e);
          const v = p ? getRaw(p, f.type, e) : part(expr(e.obj).v, e.obj.ty, f.k); if (quick && quick.reads.has(e)) quick.look(v); return { v, t: t0 };
        }
        case 'Ref': return expr(e.e);   // inout: the callee works on the caller's struct itself
        case 'EnumLit': {
          ty(e.ty, e);
          const v = enumDefs.get(e.en).variants[e.idx];
          if (!v.fields.length) return { v: caseConst(e.en, e.idx, e), t: 'ptr' };
          const { at, n } = layout(v.fields), cells = contents(v.fields.map((f, k) => ({ at: at[k] + 1, type: f.type, value: e.args[k] }))), box = newBox(n + 1, whatIs(e.ty, e.idx, e));
          emit(`store i64 ${e.idx}, ptr ${box}`); return filled(box, cells);
        }
        case 'Match': {
          const rt = ty(e.ty, e);
          if (rt === 'void') { matchStmt(e, null); return { v: null, t: 'void' }; }
          const sl = alloca(rt), own = handsOver(e, sl); matchStmt(e, sl, rt); const r = t(); emit(`${r} = load ${rt}, ptr ${sl}`); return { v: r, t: rt, own };
        }
        case 'StructLit': {
          const st = structDefs.get(e.name); if (!st) no(`unknown struct '${e.name}'`, e);
          if (flat(e.ty)) {
            const t0 = ty(e.ty, e), vals = []; for (const g of e.fields) { const f = fieldAt(e.ty, g.name, e), x = storable(g.value); vals[f.k] = conv(x.v, x.t, ty(f.type, e), g.value); }
            return { v: build(e.ty, (f, at, k) => vals[k]), t: t0 };
          }
          const { at, n } = layout(st.fields), cells = contents(e.fields.map((g) => { const k = st.fields.findIndex((x) => x.name === g.name); return { at: at[k], type: st.fields[k].type, value: g.value }; }));      // in the order they're written
          return filled(newBox(Math.max(1, n), whatIs(e.ty, undefined, e)), cells);
        }
      }
      return no(`${e.kind === 'Lambda' ? 'closures' : e.kind === 'Sync' || e.kind === 'Race' || e.kind === 'Spawn' ? 'concurrency' : e.kind} isn't native yet`, e);
    }

    // The low half of a whole number: 32 bits, all that a bit operation looks at. What only goes into those is worked out in 32 bits too: a
    // variable's low half is read out of its place (when nobody wants the rest, LLVM keeps no more of it than that), and the low half of a
    // sum hangs on nothing but the low halves of what's in it. A sum that may be too large for 64 bits is worked out in full, to notice.
    const BITS = { '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'ashr' };
    function low(e) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, sure = () => !!quick || tested(e);
      if (e.kind === 'Num' && e.ty && e.ty.k === 'int') return String(BigInt.asIntN(32, BigInt(e.raw || e.value)));
      if (e.kind === 'Ident' && e.rec && !e.rec.kind && !e.constInt && !e.constPI && e.rec.type && e.rec.type.k === 'int') return ins(`load i32, ptr ${slot(e.rec, 'i64')}`);
      if (e.kind === 'Unary' && e.op === '-' && e.ty && e.ty.k === 'int' && (e.e.kind === 'Num' || sure() || fits(R.of(e)))) return ins(`sub i32 0, ${low(e.e)}`);
      if (e.kind === 'Bin' && e.l.ty && e.l.ty.k === 'int' && e.r.ty && e.r.ty.k === 'int') {
        const bits = BITS[e.op], sum = { '+': 'add', '-': 'sub', '*': 'mul' }[e.op];
        if (bits || (sum && (sure() || fits(R.bin(e.op, e.l, e.r))))) {      // (how far to shift counts mod 32, as on the other backends)
          const x = low(e.l), y = low(e.r); return ins(`${bits || sum} i32 ${x}, ${e.op === '<<' || e.op === '>>' ? ins(`and i32 ${y}, 31`) : y}`);
        }
      }
      const x = expr(e); if (x.t !== 'i64') no('bits of something that is no whole number', e); return ins(`trunc i64 ${x.v} to i32`);
    }

    function bin(e) {
      if (e.op === '&&' || e.op === '||') {
        if (quick && easy(e.r)) { const a = expr(e.l), b = expr(e.r), r = t(); emit(`${r} = select i1 ${a.v}, i1 ${e.op === '&&' ? `${b.v}, i1 false` : `true, i1 ${b.v}`}`); return { v: r, t: 'i1' }; }
        const sl = alloca('i1');
        const a = expr(e.l); emit(`store i1 ${a.v}, ptr ${sl}`);
        const rhs = L('sc.rhs'), end = L('sc.end');
        emit(e.op === '&&' ? `br i1 ${a.v}, label %${rhs}, label %${end}` : `br i1 ${a.v}, label %${end}, label %${rhs}`);
        label(rhs); const b = expr(e.r); emit(`store i1 ${b.v}, ptr ${sl}`); emit(`br label %${end}`);
        label(end); const r = t(); emit(`${r} = load i1, ptr ${sl}`); return { v: r, t: 'i1' };
      }
      const lk = e.l.ty && e.l.ty.k, rk = e.r.ty && e.r.ty.k;
      if (lk === 'str' || rk === 'str') {
        if (e.op === '+') {
          return joined(pieces(textParts(e)));
        }
        if (lk === 'str' && rk === 'str' && (e.op === '==' || e.op === '!=')) {
          const lit = [e.l, e.r].find((x) => x.kind === 'Str' && utf8(x.value).length < 16), a = e.l === lit ? null : expr(e.l), b = e.r === lit && a ? null : expr(e.r);
          const c = lit ? isText((a || b).v, lit.value) : call('i1', '@sprout_str_eq', `ptr ${a.v}, ptr ${b.v}`);
          if (e.op === '==') return { v: c, t: 'i1' }; const r = t(); emit(`${r} = xor i1 ${c}, 1`); return { v: r, t: 'i1' };
        }
        if (lk === 'str' && rk === 'str' && ['<', '<=', '>', '>='].includes(e.op)) {
          const a = expr(e.l), b = expr(e.r); const c = call('i32', '@sprout_str_cmp', `ptr ${a.v}, ptr ${b.v}`); const r = t();
          emit(`${r} = icmp ${{ '==': 'eq', '!=': 'ne', '<': 'slt', '<=': 'sle', '>': 'sgt', '>=': 'sge' }[e.op]} i32 ${c}, 0`); return { v: r, t: 'i1' };
        }
      }
      if (lk === 'enum' && rk === 'enum' && (e.op === '==' || e.op === '!=')) {
        const a = expr(e.l), b = expr(e.r); const c = call('i1', '@sprout_val_eq', `i64 ${toBits(a.v, 'ptr')}, i64 ${toBits(b.v, 'ptr')}, ptr ${strConst(desc(e.l.ty, e))}`);
        if (e.op === '==') return { v: c, t: 'i1' }; const r = t(); emit(`${r} = xor i1 ${c}, 1`); return { v: r, t: 'i1' };
      }
      if ((lk === 'struct' || lk === 'arr' || lk === 'map') && rk === lk && (e.op === '==' || e.op === '!=')) {   // by value, all the way down
        // [] has no element type of its own: describe the pair by whichever side knows it
        const untyped = (tp) => !tp || tp.k === 'any' || ((tp.k === 'arr' || tp.k === 'map') && untyped(tp.of));
        const pt = untyped(e.l.ty) ? e.r.ty : e.l.ty, dt = desc(pt, e);
        const [a, b] = inTurn([e.l, e.r]); const c = flat(pt) ? sameFlat(a.v, b.v, pt) : call('i1', '@sprout_val_eq', `i64 ${toBits(a.v, 'ptr')}, i64 ${toBits(b.v, 'ptr')}, ptr ${strConst(dt)}`);
        if (e.op === '==') return { v: c, t: 'i1' }; const r = t(); emit(`${r} = xor i1 ${c}, 1`); return { v: r, t: 'i1' };
      }
      if (lk === 'bytes' && (e.op === '==' || e.op === '!=')) {
        const a = expr(e.l), b = expr(e.r); const c = call('i1', '@sprout_bytes_eq', `ptr ${a.v}, ptr ${b.v}`);
        if (e.op === '==') return { v: c, t: 'i1' }; const r = t(); emit(`${r} = xor i1 ${c}, 1`); return { v: r, t: 'i1' };
      }
      if (BITS[e.op]) { const r = t(), x = low(e); emit(`${r} = sext i32 ${x} to i64`); return { v: r, t: 'i64' }; }
      let a = expr(e.l), b = expr(e.r);
      const isF = a.t === 'double' || b.t === 'double';
      if (a.t !== b.t && [a.t, b.t].some((x) => x !== 'i64' && x !== 'double')) no(`'${e.op}' on two different types of value`, e);
      if (isF) { a = { v: conv(a.v, a.t, 'double', e), t: 'double' }; b = { v: conv(b.v, b.t, 'double', e), t: 'double' }; }
      const r = t();
      const cmp = { '==': ['eq', 'oeq'], '!=': ['ne', 'une'], '<': ['slt', 'olt'], '<=': ['sle', 'ole'], '>': ['sgt', 'ogt'], '>=': ['sge', 'oge'] }[e.op];
      if (cmp) { emit(isF ? `${r} = fcmp ${cmp[1]} double ${a.v}, ${b.v}` : `${r} = icmp ${cmp[0]} ${a.t} ${a.v}, ${b.v}`); return { v: r, t: 'i1' }; }
      if ((e.op === '/' || e.op === '%') && !isF) return { v: divide(e, a.v, b.v), t: 'i64' };
      const op = { '+': ['add', 'fadd'], '-': ['sub', 'fsub'], '*': ['mul', 'fmul'], '/': [null, 'fdiv'], '%': [null, 'frem'] }[e.op];
      if (!op) no(`operator '${e.op}' isn't native yet`, e);
      if (!isF && a.t === 'i64' && op[0]) return { v: intOp(e.op, a.v, b.v, e.line, e, R.bin(e.op, e.l, e.r)), t: 'i64' };
      emit(`${r} = ${isF ? op[1] : op[0]} ${a.t} ${a.v}, ${b.v}`);
      return { v: r, t: a.t };
    }

    // ---------------- text (its header is what strConst writes; under 16 bytes it's followed by zeros, and 16 can be read from anywhere in it)
    const textField = (p, at) => { const q = t(), r = t(); emit(`${q} = getelementptr inbounds i8, ptr ${p}, i64 ${at}`); emit(`${r} = load i64, ptr ${q}`); return r; };
    const textBytes = (p) => textField(p, -40), textUnits = (p) => textField(p, -32);
    // is p this text of less than 16 bytes?
    function isText(p, s) {
      const b = utf8(s), w = b.length > 8 ? 128 : 64, same = t(); emit(`${same} = icmp eq i64 ${textBytes(p)}, ${b.length}`); if (!b.length) return same;
      const x = t(), eq = t(), r = t(); emit(`${x} = load i${w}, ptr ${p}, align 8`); emit(`${eq} = icmp eq i${w} ${x}, ${b.reduce((n, y, k) => n | BigInt(y) << BigInt(8 * k), 0n)}`); emit(`${r} = and i1 ${same}, ${eq}`); return r;
    }
    // `a + b + c`: the pieces are worked out one after the other and then make one text, all at once. A whole number goes in without
    // becoming a text of its own. What a later piece could free is held.
    const textParts = (e) => (e.kind === 'Bin' && e.op === '+' && e.ty && e.ty.k === 'str' ? [...textParts(e.l), ...textParts(e.r)] : [e]);
    function pieces(es) {      // -> [{ text } or { v } (a text) or { n } (a whole number)]
      let busy = false; for (let i = es.length - 1; i >= 0; i--) { if (busy && es[i].ty.k === 'str') holds.add(es[i]); if (!onlyComputes(es[i])) busy = true; }
      const out = [];
      for (const p of es) {
        const last = out[out.length - 1], n = p.kind === 'Call' && p.callee.builtin && p.callee.name === 'str' ? p.args[0] : p;
        if (p.kind !== 'Str') out.push(n.ty.k === 'int' ? { n: expr(n).v } : { v: toStr(p, false) }); else if (last && last.text !== undefined) last.text += p.value; else if (p.value) out.push({ text: p.value });
      }
      return out.length ? out : [{ text: '' }];
    }
    const pieceText = (p) => (p.n !== undefined ? fresh(call('ptr', '@sprout_str_of_int', `i64 ${p.n}`), STR) : p.v || strConst(p.text));
    // up to 16 pieces in memory, for the runtime: how many, where, and which of them are numbers
    function laidOut(ps) {
      const a = alloca(`[${ps.length} x i64]`);
      ps.forEach((p, i) => { const q = t(); emit(`${q} = getelementptr inbounds i64, ptr ${a}, i64 ${i}`); emit(p.n !== undefined ? `store i64 ${p.n}, ptr ${q}` : `store ptr ${p.v || strConst(p.text)}, ptr ${q}`); });
      return `i64 ${ps.length}, ptr ${a}, i64 ${ps.reduce((x, p, i) => x + (p.n !== undefined ? 2 ** i : 0), 0)}`;
    }
    // The same written out right here, for what's nearly always the case: no more than 128 bytes of other texts, and nothing but ASCII in them.
    // What's known about the pieces while compiling then needs no code. They go down in a row from `to` on, each as 16 bytes of which the next
    // one overwrites the rest. Null if it isn't worth it.
    const QUICK = 128;
    function quickCat(ps, only) {   // only(room): one more thing that has to hold, if they need this many bytes -> { to, done(length, units) }
      const lit = ps.map((p) => p.text !== undefined && utf8(p.text)), fixed = lit.reduce((n, b) => n + (b ? b.length : 0), 0), texts = ps.filter((p) => p.v !== undefined), nums = ps.filter((p) => p.n !== undefined).length;
      if (ps.length > 12 || fixed > 200 || lit.some((b) => b && b[0] === 0xED)) return null;
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, add = (a, b) => (a === '0' ? b : b === '0' ? a : ins(`add i64 ${a}, ${b}`)), room = (fixed + nums * 24 + (texts.length ? QUICK : 0) + 31) & ~15;
      const size = new Map(texts.map((p) => [p, textBytes(p.v)])), sum = texts.reduce((n, p) => add(n, size.get(p)), '0'), units = texts.reduce((n, p) => add(n, textUnits(p.v)), '0');
      const fast = L('cat.fast'), slow = L('cat.slow'), end = L('cat.end'), tests = texts.length ? [ins(`icmp eq i64 ${sum}, ${units}`), ins(`icmp ule i64 ${sum}, ${QUICK}`)] : [], to = only(room, tests);
      if (tests.length) emit(`br i1 ${tests.reduce((a, b) => ins(`and i1 ${a}, ${b}`))}, label %${fast}, label %${slow}`); else emit(`br label %${fast}`);
      label(fast); let at = '0', n = 0;     // written so far: at + n
      const here = () => { const k = n ? add(at, String(n)) : at; return k === '0' ? to.to : ins(`getelementptr inbounds i8, ptr ${to.to}, i64 ${k}`); };
      ps.forEach((p, i) => {
        if (lit[i]) { for (let k = 0; k < lit[i].length; k += 16) { emit(`store i128 ${lit[i].slice(k, k + 16).reduce((x, b, j) => x | BigInt(b) << BigInt(8 * j), 0n)}, ptr ${here()}, align 1`); n += Math.min(16, lit[i].length - k); } return; }
        const o = here(); if (p.n !== undefined) { at = add(at, call('i64', '@sprout_put_int', `ptr ${o}, i64 ${p.n}`)); return; }
        const k = size.get(p), few = L('cat.few'), many = L('cat.many'), next = L('cat.next'); emit(`br i1 ${ins(`icmp ule i64 ${k}, 16`)}, label %${few}, label %${many}`);
        label(few); emit(`store i128 ${ins(`load i128, ptr ${p.v}, align 1`)}, ptr ${o}, align 1`); emit(`br label %${next}`); label(many); call('void', '@sprout_put_text', `ptr ${o}, ptr ${p.v}, i64 ${k}`); emit(`br label %${next}`); label(next); at = add(at, k);
      });
      const len = n ? add(at, String(n)) : at, u = lit.reduce((x, b, i) => x + (b ? b.length - ps[i].text.length : 0), 0); to.done(len, u ? ins(`sub i64 ${len}, ${u}`) : len); emit(`br label %${end}`);
      if (!tests.length) { label(end); return true; }
      label(slow); to.slow(); emit(`br label %${end}`); label(end); return true;
    }
    function joined(ps) {
      while (ps.length > 16) ps = [{ v: fresh(call('ptr', '@sprout_str_cat', laidOut(ps.slice(0, 16))), STR) }, ...ps.slice(16)];
      if (ps.length === 1) return { v: pieceText(ps[0]), t: 'ptr' };
      if (ps.length > 2 || ps[0].n !== undefined || ps[0].text !== undefined && ps[1].n !== undefined) {
        const r = alloca('ptr'), whole = () => emit(`store ptr ${call('ptr', '@sprout_str_cat', laidOut(ps))}, ptr ${r}`);
        if (!quickCat(ps, (room) => { const to = alloca(`[${room} x i8], align 16`); return { to, slow: whole, done: (n, u) => emit(`store ptr ${call('ptr', '@sprout_str_from', `ptr ${to}, i64 ${n}, i64 ${u}`)}, ptr ${r}`) }; })) whole();
        const v = t(); emit(`${v} = load ptr, ptr ${r}`); return { v, t: 'ptr', own: true };
      }
      return { v: ps[1].n !== undefined ? call('ptr', '@sprout_str_cat_int', `ptr ${pieceText(ps[0])}, i64 ${ps[1].n}`) : call('ptr', '@sprout_str_concat', `ptr ${pieceText(ps[0])}, ptr ${pieceText(ps[1])}`), t: 'ptr', own: true };
    }

    // Type descriptor for the runtime printer: i f b s y(bytes) a<elem>
    // Structs: S<name>{<field>=<desc>;...}. A flat one: P<slots>:<name>{...}
    // An enum value is a struct box whose slot 0 holds the case number; each case has its own
    // descriptor (the box carries it), and an enum-typed slot elsewhere is just 'E', or 'E~' if there can be a float in it.
    const caseDescs = new Map();
    function caseDesc(name, vi, n) {
      const k = name + '.' + vi;
      if (!caseDescs.has(k)) {
        const v = enumDefs.get(name).variants[vi];
        caseDescs.set(k, `S${V.plainName(name)}.${v.name}{#=i;${v.fields.map(f => `${f.name}=${desc(f.type, n)};`).join('')}}`);
      }
      return caseDescs.get(k);
    }
    const caseConsts = new Map();
    function caseConst(name, vi, n) {   // a case without fields: one shared box that is never freed
      const k = name + '.' + vi;
      if (!caseConsts.has(k)) {
        const g = `@.case.${caseConsts.size}`;
        globals.push(`${g} = private global { i64, ptr, i64 } { i64 -1, ptr ${strConst(caseDesc(name, vi, n))}, i64 ${vi} }, align 8`);
        caseConsts.set(k, `getelementptr inbounds (i8, ptr ${g}, i64 16)`);
      }
      return caseConsts.get(k);
    }
    function desc(tp, n, seen = new Set()) {
      switch (tp.k) {
        case 'enum': ty(tp, n); return V.holdsFloat(tp, structDefs, enumDefs) ? 'E~' : 'E'; case 'int': return 'i'; case 'float': return 'f'; case 'bool': return 'b'; case 'str': return 's'; case 'bytes': return 'y'; case 'arr': return 'a' + desc(tp.of, n, seen);
        case 'map': ty(tp, n); return 'm' + desc(tp.of, n, seen);
        case 'struct': {
          if (seen.has(tp.name)) no(`printing a struct that contains itself isn't native yet`, n);
          const st = structDefs.get(tp.name); const inner = new Set([...seen, tp.name]);
          return `${flat(tp) ? `P${slotsOf(tp)}:` : 'S'}${V.plainName(tp.name)}{${st.fields.map(f => `${f.name}=${desc(f.type, n, inner)};`).join('')}}`;
        }
      }
      return no(`printing ${V.showType(tp)} isn't native yet`, n);
    }

    // Text of a value. top: str(x), where a whole float keeps its ".0" and arrays, structs and maps
    // print as they would; otherwise "a" + x, which follows JavaScript's String(x).
    function toStr(n, top) {
      const k = n.ty && n.ty.k;
      if (!top && !['str', 'int', 'float', 'bool'].includes(k)) no(`'+' between a string and ${V.showType(n.ty)} isn't native`, n);
      const d = (k === 'arr' || k === 'struct' || k === 'map' || k === 'bytes' || k === 'enum') ? desc(n.ty, n) : null;
      const y = expr(n), x = flat(n.ty) ? { v: spill(y.v, n.ty), t: 'ptr' } : y;
      if (k === 'str') return x.v;
      // a new string: parked in a temporary that releases it (the result is borrowed)
      if (x.t === 'i64') return fresh(call('ptr', '@sprout_str_of_int', `i64 ${x.v}`), STR);
      if (x.t === 'double') return fresh(call('ptr', top ? '@sprout_str_of_float' : '@sprout_str_of_float_js', `double ${x.v}`), STR);
      if (x.t === 'i1') return fresh(call('ptr', '@sprout_str_of_bool', `i1 ${x.v}`), STR);
      if (d) return fresh(call('ptr', '@sprout_str_of_val', `i64 ${toBits(x.v, 'ptr')}, ptr ${strConst(d)}`), STR);
      return no(`can't turn ${V.showType(n.ty)} into text natively yet`, n);
    }

    const MATH1 = { sqrt: 'llvm.sqrt.f64', abs: 'llvm.fabs.f64', tan: 'tan', exp: 'llvm.exp.f64', log: 'llvm.log.f64' };

    function callExpr(e) {
      let rec = null, name;
      if (e.callee.kind === 'Ident') { name = e.callee.name; rec = e.callee.rec; }
      else if (e.callee.kind === 'Field' && e.callee.modRec) { rec = e.callee.modRec; name = rec.name; }
      else no('only direct calls are native', e);
      if (e.callee.builtin) return builtin(e, name);
      const sig = rec.type;
      if (rec.kind === 'extern') return externCall(e, rec);
      if (!rec.fn || rec.kind !== 'fn') no('only direct calls are native', e);
      // By value, a struct is what it is now; `&place` is looked up once all the others are known.
      const later = V.changedLater(e.args, structDefs), h = holder();
      const args = e.args.map((a, i) => {
        const want = ty(sig.params[i], a), rest = e.args.slice(i + 1), f = flat(sig.params[i]);
        // (a flat struct is written where it is, by a function that doesn't know where that is: all of it is remembered here)
        if (a.kind === 'Ref') { const o = placeAt(a.e, !rest.every(onlyComputes), h.hold, !!f && !freesNothing(rec.fn)); return () => { const p = o.at(); if (f) o.log(p, 0, f.slots); return `ptr ${p}`; }; }
        const x = expr(a); let v = x.v;
        if (later[i] && !f) v = fresh(clone(v, a.ty), a.ty);      // (what a later argument could let go of is held already, see markHolds)
        const arg = `${want} ${conv(v, x.t, want, a)}`; return () => arg;
      }).map((f) => f());
      const rt = ty(sig.ret, e);
      callsMade.push({ from: F.fn && F.fn.rec, to: rec, open: F.region > 0 });
      const down = F.self && F.self.rec === rec && F.self.by && (!F.firm || firmly(e)) && F.self.by.get(e);   // the function's own call: how far it goes down (see fnDef)
      const firm = firmly(e), r = call(rt, `@${nameOf(rec, 'sprout.')}${firm ? '$firm' : ''}${down ? `$d${down}` : ''}`, args.join(', ')); h.drop();
      if ((sig.effects || []).includes('fails') && !firm) {
        const f = t(), bad = L('call.fail'), ok = L('call.ok');
        emit(`${f} = load i1, ptr @sprout_.failed`); emit(`br i1 ${f}, label %${bad}, label %${ok}`);
        label(bad); failHere(e); label(ok);
      }
      return { v: r, t: rt, own: !!cnt(sig.ret) };
    }

    function externCall(e, rec) {
      const f = rec.fn; if (f.lib) libs.add(f.lib);
      if (!f.lib && /^page_/.test(f.name) && (V.STDLIB.page || '').includes(`extern fn ${f.name}(`)) no('std/page needs a browser: `sprout build` without --portable makes a page of it', e);
      const cty = (vt, n) => (vt.c ? C_TYPES[vt.c] : ty(vt, n));
      const ps = f.params.map(p => cty(p.type, p));
      const rt = f.sig.ret && f.sig.ret.k !== 'void' ? cty(f.sig.ret, f) : 'void';
      declare(`declare ${rt} @${f.name}(${ps.join(', ')})`);
      const args = e.args.map((a, i) => {
        const pt = f.params[i].type, want = ps[i];
        const x = expr(a);
        if (pt.k === 'bytes') return `ptr ${bdata(x.v)}`;          // C sees the buffer's first byte
        if (pt.k === 'str' || pt.k === 'ptr' || pt.k === 'arr') return `ptr ${x.v}`;
        if (x.t === 'i64' && want !== 'i64') {
          if (want === 'double' || want === 'float') { const r = t(); emit(`${r} = sitofp i64 ${x.v} to ${want}`); return `${want} ${r}`; }
          const r = t(); emit(`${r} = trunc i64 ${x.v} to ${want}`); return `${want} ${r}`;
        }
        if (x.t === 'double' && want === 'float') { const r = t(); emit(`${r} = fptrunc double ${x.v} to float`); return `float ${r}`; }
        if (x.t === 'i1' && want !== 'i1') { const r = t(); emit(`${r} = zext i1 ${x.v} to ${want}`); return `${want} ${r}`; }
        return `${want} ${conv(x.v, x.t, want, a)}`;
      });
      const r = call(rt, `@${f.name}`, args.join(', '));
      if (rt === 'void') return { v: null, t: 'void' };
      const vt = f.sig.ret;
      if (vt.k === 'str') return { v: call('ptr', '@sprout_ptr_str', `ptr ${r}`), t: 'ptr', own: true };   // C text: copy into a Sprout string
      if (rt === 'float') { const x = t(); emit(`${x} = fpext float ${r} to double`); return { v: x, t: 'double' }; }
      if (['i8', 'i16', 'i32'].includes(rt)) { const x = t(); emit(`${x} = ${UNSIGNED.has(vt.c) ? 'zext' : 'sext'} ${rt} ${r} to i64`); return { v: x, t: 'i64' }; }
      return { v: r, t: rt };
    }

    function builtin(e, name) {
      const r = builtinRaw(e, name);
      // a [bool] the runtime made (a map's values, a concat that started from an empty []) may be
      // 8 bytes per element: repack it, in place (a no-op when it's already packed)
      if (r && r.v && r.t === 'ptr' && boolArr(e.ty)) call('ptr', '@sprout_arr_as_bools', `ptr ${r.v}`);
      return r;
    }
    function builtinRaw(e, name) {
      const A = (i) => expr(e.args[i]);
      const K = (i) => e.args[i].ty && e.args[i].ty.k;
      const r = t();
      switch (name) {
        case 'print': {
          // every argument is evaluated before anything is written, as in the other backends: one
          // that fails prints nothing, and one that changes another's array shows in both
          const vals = inTurn(e.args);
          e.args.forEach((a, i) => {
            if (i) call('void', '@sprout_sp', '');
            const k = a.ty && a.ty.k, x = flat(a.ty) ? { v: spill(vals[i].v, a.ty), t: 'ptr' } : vals[i];
            if (k === 'str') { call('void', '@sprout_print_s', `ptr ${x.v}`); return; }
            if (x.t === 'double') call('void', '@sprout_print_f', `double ${x.v}`);
            else if (x.t === 'i1') call('void', '@sprout_print_b', `i1 ${x.v}`);
            else if (x.t === 'i64') call('void', '@sprout_print_i', `i64 ${x.v}`);
            else if (k === 'bytes') call('void', '@sprout_print_bytes', `ptr ${x.v}`);
            else if (k === 'arr' || k === 'struct' || k === 'map' || k === 'enum') call('void', '@sprout_print_arr', `ptr ${x.v}, ptr ${strConst(desc(a.ty, a))}`);
            else no(`printing ${V.showType(a.ty)} isn't native yet`, a);
          });
          call('void', '@sprout_nl', ''); return { v: null, t: 'void' };
        }
        case 'wrap_add': case 'wrap_sub': case 'wrap_mul': { const x = A(0), y = A(1); emit(`${r} = ${name.slice(5)} i64 ${x.v}, ${y.v}`); return { v: r, t: 'i64' }; }
        case 'len': {
          const x = A(0);
          if (K(0) === 'str') return { v: textUnits(x.v), t: 'i64' };
          if (K(0) === 'bytes') return { v: blen(x.v), t: 'i64' };
          if (K(0) === 'arr') return { v: lenOf(e.args[0], x.v), t: 'i64' };
          if (K(0) === 'map') { ty(e.args[0].ty, e); return { v: call('i64', '@sprout_map_len', `ptr ${x.v}`), t: 'i64' }; }
          return no(`len of ${V.showType(e.args[0].ty)} isn't native yet`, e);
        }
        case 'str': return { v: toStr(e.args[0], true), t: 'ptr' };
        case 'float': { if (K(0) === 'str') return { v: call('double', '@sprout_str_number', `ptr ${A(0).v}`), t: 'double' }; const x = A(0); return { v: conv(x.v, x.t, 'double', e), t: 'double' }; }
        case 'int': { if (K(0) === 'str') return { v: call('i64', '@sprout_str_parse_int', `ptr ${A(0).v}, i64 ${e.line || 0}`), t: 'i64' }; const x = A(0); if (x.t === 'i64') return x; if (x.t !== 'double') no(`int() of ${V.showType(e.args[0].ty)} isn't native`, e); return toInt(x.v, x.v, 'int', e.line); }
        case 'floor': case 'round': {
          const x = A(0); if (x.t === 'i64') return x;
          const f2 = t(); declare('declare double @llvm.floor.f64(double)'); emit(`${f2} = call double @llvm.floor.f64(double ${x.v})`);
          if (name === 'floor') return toInt(f2, x.v, 'floor', e.line);
          // halves round up, like JavaScript's Math.round: x - floor(x) is exact
          const d = t(), up = t(), f3 = t(), f4 = t();
          emit(`${d} = fsub double ${x.v}, ${f2}`); emit(`${up} = fcmp oge double ${d}, 5.0e-1`); emit(`${f3} = fadd double ${f2}, 1.0e0`); emit(`${f4} = select i1 ${up}, double ${f3}, double ${f2}`);
          return toInt(f4, x.v, 'round', e.line);
        }
        case 'pow': case 'atan2': case 'min': case 'max': {
          if ((name === 'min' || name === 'max') && e.ty.k === 'int') {
            const a = A(0), b = A(1), c = t(); emit(`${c} = icmp ${name === 'min' ? 'slt' : 'sgt'} i64 ${a.v}, ${b.v}`); emit(`${r} = select i1 ${c}, i64 ${a.v}, i64 ${b.v}`); return { v: r, t: 'i64' };
          }
          const a = A(0), b = A(1); const av = conv(a.v, a.t, 'double', e), bv = conv(b.v, b.t, 'double', e);
          // one compare is enough when one side is known not to be NaN, and the sign of a zero can't matter
          const plain = (k) => k.kind === 'Num' && Number(k.value) !== 0, whole = (k) => name === 'min' && k.kind === 'Call' && k.callee.builtin && k.callee.name === 'float' && k.args[0].ty.k === 'int';
          const safe = (k) => plain(k) || whole(k);
          if ((name === 'min' || name === 'max') && (safe(e.args[0]) || safe(e.args[1]))) {
            const [x, k] = safe(e.args[1]) ? [av, bv] : [bv, av], c = t();
            emit(`${c} = fcmp ${name === 'min' ? 'ogt' : 'olt'} double ${x}, ${k}`); emit(`${r} = select i1 ${c}, double ${k}, double ${x}`); return { v: r, t: 'double' };
          }
          const fn = { pow: 'llvm.pow.f64', atan2: 'atan2', min: 'llvm.minimum.f64', max: 'llvm.maximum.f64' }[name];
          if (name === 'min' || name === 'max') {     // different and neither is NaN: one instruction. Otherwise the exact, slower one
            const slot = t(), c = t(), c2 = t(), q = t(), x = t(), fast = L('mm.fast'), slow = L('mm.slow'), done = L('mm.done');
            declare(`declare double @${fn}(double, double)`); F.entry.push(`  ${slot} = alloca double`);
            emit(`${c} = fcmp one double ${av}, ${bv}`); emit(`br i1 ${c}, label %${fast}, label %${slow}, !prof !912`);
            label(fast); emit(`${c2} = fcmp ${name === 'min' ? 'olt' : 'ogt'} double ${av}, ${bv}`); emit(`${q} = select i1 ${c2}, double ${av}, double ${bv}`); emit(`store double ${q}, ptr ${slot}`); emit(`br label %${done}`);
            label(slow); emit(`${x} = call double @${fn}(double ${av}, double ${bv})`); emit(`store double ${x}, ptr ${slot}`); emit(`br label %${done}`);
            label(done); emit(`${r} = load double, ptr ${slot}`); return { v: r, t: 'double' };
          }
          declare(`declare double @${fn}(double, double)`); emit(`${r} = call double @${fn}(double ${av}, double ${bv})`); return { v: r, t: 'double' };
        }
        case 'now': declare('declare double @sprout_now()'); emit(`${r} = call double @sprout_now()`); return { v: r, t: 'double' };
        case 'new_bytes': return { v: call('ptr', '@sprout_bytes_new', `i64 ${A(0).v}`), t: 'ptr', own: true };
        case 'embed_bytes': { const [g, size] = fileConst(e.embedded); return { v: call('ptr', '@sprout_bytes_from_ptr', `ptr ${g}, i64 ${size}`), t: 'ptr', own: true }; }
        case 'bytes_from': return { v: call('ptr', '@sprout_bytes_from_arr', `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'f32_bytes': case 'f64_bytes': {   // little-endian IEEE float, 4 or 8 bytes
          const x = A(0); const w = name === 'f32_bytes' ? 4 : 8;
          const b = call('ptr', '@sprout_bytes_new', `i64 ${w}`); fresh(b, { k: 'bytes' });
          const p = bdata(b), v = floatBits(conv(x.v, x.t, 'double', e), w); emit(`store i${8 * w} ${v}, ptr ${p}`); return { v: b, t: 'ptr' };
        }
        case 'bytes_of': return { v: call('ptr', '@sprout_bytes_of', `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'text': return { v: call('ptr', '@sprout_text', `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'concat': {
          if (K(0) === 'str') return { v: call('ptr', '@sprout_str_concat', `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'ptr', own: true };
          if (K(0) === 'arr') { ty(e.args[0].ty, e); return { v: call('ptr', '@sprout_arr_concat', `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'ptr', own: true }; }
          if (K(0) !== 'bytes') no(`concat of ${V.showType(e.args[0].ty)} isn't native`, e);
          return { v: call('ptr', '@sprout_bytes_concat', `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'ptr', own: true };
        }
        case 'slice': {
          if (K(0) !== 'bytes' && K(0) !== 'str' && K(0) !== 'arr') no(`slicing ${V.showType(e.args[0].ty)} isn't native`, e);
          if (K(0) === 'arr') ty(e.args[0].ty, e);
          const x = A(0), a = A(1), b = A(2);
          const v = call('ptr', { str: '@sprout_str_slice', bytes: '@sprout_bytes_slice', arr: '@sprout_arr_slice' }[K(0)], `ptr ${x.v}, i64 ${a.v}, i64 ${b.v}`);
          nullFails(v, e); return { v, t: 'ptr', own: true };
        }
        case 'read_file': { const v = call('ptr', '@sprout_read_file', `ptr ${A(0).v}`); nullFails(v, e); return { v, t: 'ptr', own: true }; }
        case 'py_exec': { const ok = call('i1', '@sprout_py_exec', `ptr ${A(0).v}`); const good = L('py.ok'), bad = L('py.bad'); emit(`br i1 ${ok}, label %${good}, label %${bad}`); label(bad); failHere(e); label(good); return { v: null, t: 'void' }; }
        case 'py_set': { const ok = call('i1', '@sprout_py_set', `ptr ${A(0).v}, ptr ${A(1).v}`); const good = L('py.ok'), bad = L('py.bad'); emit(`br i1 ${ok}, label %${good}, label %${bad}`); label(bad); failHere(e); label(good); return { v: null, t: 'void' }; }
        case 'py_eval': { const v = call('ptr', '@sprout_py_eval', `ptr ${A(0).v}, i1 ${A(1).v}`); nullFails(v, e); return { v, t: 'ptr', own: true }; }
        case 'py_error': return { v: call('ptr', '@sprout_py_error', ''), t: 'ptr', own: true };
        case 'map_file': { const v = call('ptr', '@sprout_map_file', `ptr ${A(0).v}`); nullFails(v, e); return { v, t: 'ptr', own: true }; }
        case 'write_file': {
          const p = A(0), d = A(1);
          call('void', K(1) === 'str' ? '@sprout_write_file_str' : '@sprout_write_file', `ptr ${p.v}, ptr ${d.v}`); return { v: null, t: 'void' };
        }
        case 'exists': return { v: call('i1', '@sprout_exists', `ptr ${A(0).v}`), t: 'i1' };
        case 'sort': {
          if (K(0) !== 'arr' || !['int', 'float', 'str', 'bool'].includes(e.args[0].ty.of.k)) no('sorting this type isn\'t native yet', e);
          call('void', '@sprout_arr_sort', `ptr ${A(0).v}, i8 ${e.args[0].ty.of.k.charCodeAt(0)}`); return { v: null, t: 'void' };
        }
        case 'push': {
          if (K(0) !== 'arr') no('push onto non-arrays isn\'t native', e);
          const a = A(0), of = e.args[0].ty.of, et = ty(of, e), ec = cnt(of); let x = storable(e.args[1]);
          if (!ec && !boolArr(e.args[0].ty)) {
            const n = slotsOf(of), v = conv(x.v, x.t, et, e);
            if (!(e.args[0].kind === 'Ident' && quiet(e.args[0].rec, true))) { if (n === 1) txLog(4, a.v, 0); else remember('%VAF', a.v, () => call('void', '@sprout_tx_log_push', `ptr ${a.v}, i64 ${n}`)); }
            const len = alen(a.v), c = t(), more = L('push.more'), go = L('push.go'), p = elt(t()), l2 = t(), lp = hdr(t()); emit(`${c} = icmp slt i64 ${len}, ${field(a.v, '%VA', 1, 'i64')}`);
            emit(`br i1 ${c}, label %${go}, label %${more}, !prof !912`); label(more); call('void', '@sprout_arr_room', `ptr ${a.v}, i64 ${n}`); emit(`br label %${go}`); label(go);
            emit(`${p} = getelementptr ${n > 1 || flat(of) ? et : 'i64'}, ptr ${adata(a.v)}, i64 ${len}`); putRaw(p, of, v);
            emit(`${l2} = add nuw nsw i64 ${len}, 1`); emit(`${lp} = getelementptr %VA, ptr ${a.v}, i32 0, i32 0`); emit(`store i64 ${l2}, ptr ${lp}`); return { v: null, t: 'void' };
          }
          if (ec && usesArena) x = { ...x, ...keepV(x.v, e.args[0].ty.of, x.own) };   // arrays live on the heap
          else if (ec && !x.own) retainV(x.v, e.args[0].ty.of);
          if (ec || !(e.args[0].kind === 'Ident' && quiet(e.args[0].rec, true))) txLog(4, a.v, 0, ec ? cc(e.args[0].ty.of) : 0);   // length + the slot a pop may have left
          if (ec) call('void', '@sprout_arr_set_desc', `ptr ${a.v}, ptr ${strConst(desc(e.args[0].ty.of))}`);
          call('void', boolArr(e.args[0].ty) ? '@sprout_arr_push_b' : '@sprout_arr_push', `ptr ${a.v}, i64 ${toBits(conv(x.v, x.t, et, e), et)}`); return { v: null, t: 'void' };
        }
        // A loop that makes a list longer, a block of its rounds at a time (longer.js). `$room`: a list whose place number `from` is where the first of the block's numbers goes. Only its header is one
        // of its own, and LLVM takes that apart
        case '$same': { const x = A(0), y = A(1), r = t(); emit(`${r} = icmp eq ptr ${x.v}, ${y.v}`); return { v: r, t: 'i1' }; }
        case '$room': {
          const a = A(0), from = A(1), n = A(2), noted = !(e.args[0].kind === 'Ident' && quiet(e.args[0].rec, true)), apart = e.args[4].value ? Number(e.args[3].value) : -1, ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
          const p = call('ptr', '@sprout_arr_ahead', `ptr ${a.v}, i64 ${n.v}, i64 ${apart}, i1 zeroext ${noted}`), at = alloca('%VAF'), len = ins(`add i64 ${from.v}, ${n.v}`), data = ins(`getelementptr i64, ptr ${p}, i64 ${ins(`sub i64 0, ${from.v}`)}`);
          [`i64 ${len}`, `i64 ${len}`, `ptr ${data}`, null, null, `i64 ${2n ** 62n}`].forEach((v, k) => { if (v) emit(`store ${v}, ptr ${ins(`getelementptr %VAF, ptr ${at}, i32 0, i32 ${k}`)}`); }); return { v: at, t: 'ptr' };
        }
        case '$longer': {
          const a = A(0), v = A(1), from = A(2), n = A(3), ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
          if (e.args[4].value) { call('void', '@sprout_arr_added', `ptr ${a.v}, ptr ${ins(`getelementptr i64, ptr ${adata(v.v)}, i64 ${from.v}`)}, i64 ${n.v}, i1 zeroext ${!(e.args[0].kind === 'Ident' && quiet(e.args[0].rec, true))}`); return { v: null, t: 'void' }; }
          emit(`store i64 ${ins(`add i64 ${alen(a.v)}, ${n.v}`)}, ptr ${ins(`getelementptr %VA, ptr ${a.v}, i32 0, i32 0`)}`); return { v: null, t: 'void' };
        }
        case 'pop': {
          if (K(0) !== 'arr') no('pop from non-arrays isn\'t native', e);
          const a = A(0), et = ty(e.args[0].ty.of, e);
          const len = alen(a.v), c = t(), ok = L('pop.ok'), bad = L('pop.empty');
          if (!surely(e)) { emit(`${c} = icmp eq i64 ${len}, 0`); emit(`br i1 ${c}, label %${bad}, label %${ok}`); label(bad); failHere(e); label(ok); }
          if (cnt(e.args[0].ty.of)) {   // the popped element's reference moves to the caller
            const b = call('i64', '@sprout_arr_pop_c', `ptr ${a.v}, i8 ${cc(e.args[0].ty.of)}`);
            return { v: fromBits(b, et), t: et, own: true };
          }
          if (!(e.args[0].kind === 'Ident' && quiet(e.args[0].rec, true))) txLog(3, a.v, 0);
          const n = t(), lp = hdr(t()), p = elt(t());
          emit(`${n} = sub i64 ${len}, 1`); emit(`${lp} = getelementptr %VA, ptr ${a.v}, i32 0, i32 0`); emit(`store i64 ${n}, ptr ${lp}`);
          if (boolArr(e.args[0].ty)) { emit(`${p} = getelementptr i8, ptr ${adata(a.v)}, i64 ${n}`); return { v: loadBool(p), t: 'i1' }; }
          return { v: getRaw(cellPtr(e.args[0], a.v, n), e.args[0].ty.of, e), t: et };
        }
        case 'array': {
          const n = A(0), x = A(1), et = ty(e.ty.of, e);
          if (flat(e.ty.of)) return { v: call('ptr', '@sprout_arr_fill_n', `i64 ${n.v}, ptr ${spill(x.v, e.ty.of)}, i64 ${slotsOf(e.ty.of)}`), t: 'ptr', own: true };
          if (e.ty.of.k === 'struct') return { v: call('ptr', '@sprout_arr_fill_structs', `i64 ${n.v}, ptr ${x.v}, ptr ${strConst(desc(e.ty.of))}`), t: 'ptr', own: true };
          if (cnt(e.ty.of)) return { v: call('ptr', '@sprout_arr_fill_c', `i64 ${n.v}, ptr ${x.v}, ptr ${strConst(desc(e.ty.of))}`), t: 'ptr', own: true };
          if (boolArr(e.ty)) return { v: call('ptr', '@sprout_arr_fill_w', `i64 ${n.v}, i64 ${toBits(conv(x.v, x.t, et, e), et)}, i64 1`), t: 'ptr', own: true };
          return { v: call('ptr', '@sprout_arr_fill', `i64 ${n.v}, i64 ${toBits(conv(x.v, x.t, et, e), et)}`), t: 'ptr', own: true };
        }
        case 'to_int': { const ok = alloca('i1'); const v = call('i64', '@sprout_to_int', `ptr ${A(0).v}, ptr ${ok}`); okFails(ok, e); return { v, t: 'i64' }; }
        case 'to_float': { const ok = alloca('i1'); const v = call('double', '@sprout_to_float', `ptr ${A(0).v}, ptr ${ok}`); okFails(ok, e); return { v, t: 'double' }; }
        case 'null_ptr': return { v: 'null', t: 'ptr' };
        case 'is_null': { emit(`${r} = icmp eq ptr ${A(0).v}, null`); return { v: r, t: 'i1' }; }
        case 'read_ptr': {
          const b = A(0), i = A(1); const end = t(); emit(`${end} = add i64 ${i.v}, 8`);
          const ok = t(), len = blen(b.v); emit(`${ok} = icmp ule i64 ${end}, ${len}`);
          const good = L('rp.ok'), bad = L('rp.bad'); emit(`br i1 ${ok}, label %${good}, label %${bad}`);
          label(bad); failHere(e); label(good);
          const p = t(); emit(`${p} = getelementptr i8, ptr ${bdata(b.v)}, i64 ${i.v}`); emit(`${r} = load ptr, ptr ${p}`); return { v: r, t: 'ptr' };
        }
        case 'ptr_str': return { v: call('ptr', '@sprout_ptr_str', `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'replace': return { v: call('ptr', '@sprout_str_replace', `ptr ${A(0).v}, ptr ${A(1).v}, ptr ${A(2).v}`), t: 'ptr', own: true };
        case 'trim': case 'lower': case 'upper': return { v: call('ptr', `@sprout_str_${name}`, `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'starts_with': case 'ends_with': return { v: call('i1', `@sprout_str_${name}`, `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'i1' };
        case 'repeat': return { v: call('ptr', '@sprout_str_repeat', `ptr ${A(0).v}, i64 ${A(1).v}`), t: 'ptr', own: true };
        case 'split': return { v: call('ptr', '@sprout_str_split', `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'ptr', own: true };
        case 'join': {
          const at = e.args[0].ty;
          if (!at || at.k !== 'arr') no(`join of ${V.showType(at)} isn't native`, e);
          if (at.of.k === 'str') return { v: call('ptr', '@sprout_str_join', `ptr ${A(0).v}, ptr ${A(1).v}`), t: 'ptr', own: true };
          const d = desc(at.of, e);      // other elements print the way JavaScript's join shows them
          return { v: call('ptr', '@sprout_join_vals', `ptr ${A(0).v}, ptr ${A(1).v}, ptr ${strConst(d)}`), t: 'ptr', own: true };
        }
        case 'char': return { v: call('ptr', '@sprout_str_char', `i64 ${A(0).v}`), t: 'ptr', own: true };
        case 'code': { const v = call('i64', '@sprout_str_code', `ptr ${A(0).v}`); const c = t(), ok = L('c.ok'), bad = L('c.bad'); emit(`${c} = icmp slt i64 ${v}, 0`); emit(`br i1 ${c}, label %${bad}, label %${ok}`); label(bad); failHere(e); label(ok); return { v, t: 'i64' }; }
        case 'kind': {
          const at = e.args[0].ty; const x = A(0);
          if (at.k === 'float') {      // a whole float is an "int", as on the JS backend
            declare('declare double @llvm.floor.f64(double)'); declare('declare double @llvm.fabs.f64(double)');
            const f2 = t(), w = t(), ab = t(), fin = t(), both = t();
            emit(`${f2} = call double @llvm.floor.f64(double ${x.v})`); emit(`${w} = fcmp oeq double ${f2}, ${x.v}`);
            emit(`${ab} = call double @llvm.fabs.f64(double ${x.v})`); emit(`${fin} = fcmp one double ${ab}, 0x7FF0000000000000`);
            emit(`${both} = and i1 ${w}, ${fin}`); emit(`${r} = select i1 ${both}, ptr ${strConst('int')}, ptr ${strConst('float')}`); return { v: r, t: 'ptr' };
          }
          ty(at, e);
          const k = { int: 'int', bool: 'bool', str: 'str', arr: 'array', map: 'map', bytes: 'bytes' }[at.k] || (at.k === 'struct' || at.k === 'enum' ? V.plainName(at.name) : null);
          if (!k) no(`kind(${V.showType(at)}) isn't native`, e);
          return { v: strConst(k), t: 'ptr' };
        }
        case 'dict': return { v: call('ptr', '@sprout_map_new', ''), t: 'ptr', own: true };
        case 'keys': case 'values': case 'has': case 'remove': {
          ty(e.args[0].ty, e); const m = A(0);
          if (name === 'keys') return { v: call('ptr', '@sprout_map_keys', `ptr ${m.v}`), t: 'ptr', own: true };
          if (name === 'values') return { v: call('ptr', '@sprout_map_values', `ptr ${m.v}`), t: 'ptr', own: true };
          const k = A(1);
          if (name === 'has') return { v: call('i1', '@sprout_map_has', `ptr ${m.v}, ptr ${k.v}`), t: 'i1' };
          call('void', '@sprout_map_remove', `ptr ${m.v}, ptr ${k.v}`); return { v: null, t: 'void' };
        }
        case 'find': { const v = call('i64', '@sprout_str_find', `ptr ${A(0).v}, ptr ${A(1).v}`); const c = t(), ok = L('f.ok'), bad = L('f.bad'); emit(`${c} = icmp slt i64 ${v}, 0`); emit(`br i1 ${c}, label %${bad}, label %${ok}`); label(bad); failHere(e); label(ok); return { v, t: 'i64' }; }
        case 'ptr_cell': return { v: call('ptr', '@sprout_ptr_cell', `ptr ${A(0).v}`), t: 'ptr', own: true };
        case 'ptr_bytes': return { v: call('ptr', '@sprout_bytes_from_ptr', `ptr ${A(0).v}, i64 ${A(1).v}`), t: 'ptr', own: true };
        case 'read_f32': case 'read_f64': case 'read_i32': {
          const b = A(0), i = A(1), w = V.FROM_BYTES.get(name), p = piece(b.v, i.v, w, e, e.args[0]);
          if (name === 'read_i32') { const x = t(); emit(`${x} = load i32, ptr ${p}, align 1`); emit(`${r} = sext i32 ${x} to i64`); return { v: r, t: 'i64' }; }
          if (w === 4) { const f = t(); emit(`${f} = load float, ptr ${p}, align 1`); emit(`${r} = fpext float ${f} to double`); } else emit(`${r} = load double, ptr ${p}, align 1`);
          return { v: r, t: 'double' };
        }
        case 'write_f32': case 'write_f64': case 'write_i32': {
          const b = A(0), i = A(1), x = A(2), w = V.INTO_BYTES.get(name), p = piece(b.v, i.v, w, e, e.args[0]); let v;
          if (name === 'write_i32') { v = t(); emit(`${v} = trunc i64 ${x.v} to i32`); } else v = floatBits(conv(x.v, x.t, 'double', e), w);
          noteBytes(e.args[0], b.v, p, w); emit(`store i${8 * w} ${v}, ptr ${p}, align 1`); return { v: null, t: 'void' };
        }
        case 'copy_bytes': {
          const b = A(0), at = A(1), o = A(2), from = A(3), n = A(4);
          if (!finds(e) && !(R.of(e.args[4])[0] >= 0)) { const c = t(), good = L('cp.ok'), bad = L('cp.bad'); emit(`${c} = icmp sge i64 ${n.v}, 0`); emit(`br i1 ${c}, label %${good}, label %${bad}, !prof !912`); label(bad); failHere(e); label(good); }
          const p = piece(b.v, at.v, n.v, e, e.args[0]), q = piece(o.v, from.v, n.v, e, e.args[2]); noteBytes(e.args[0], b.v, p, n.v);
          declare('declare void @llvm.memmove.p0.p0.i64(ptr, ptr, i64, i1)'); emit(`call void @llvm.memmove.p0.p0.i64(ptr ${p}, ptr ${q}, i64 ${n.v}, i1 false), !tbaa !902`); return { v: null, t: 'void' };
        }
      }
      if (name === 'sin' || name === 'cos') {      // the same bits as everywhere (sines.js)
        const x = A(0), v = conv(x.v, x.t, 'double', e); declare('declare double @llvm.fabs.f64(double)'); declare(`declare double @sprout_far_${name}(double) memory(none) nounwind`); laneFns.add(V.SINES.llvm(`@sprout_.${name}`, name === 'cos'));
        emit(`${r} = call double @sprout_.${name}(double ${v})`); return { v: r, t: 'double' };
      }
      if (MATH1[name]) {
        const x = A(0); const v = conv(x.v, x.t, 'double', e);
        declare(`declare double @${MATH1[name]}(double)`); emit(`${r} = call double @${MATH1[name]}(double ${v})`); return { v: r, t: 'double' };
      }
      return no(`builtin '${name}' isn't native yet`, e);
    }
    function nullFails(v, n) { const c = t(), ok = L('nn.ok'), bad = L('nn.bad'); emit(`${c} = icmp eq ptr ${v}, null`); emit(`br i1 ${c}, label %${bad}, label %${ok}`); label(bad); failHere(n); label(ok); }
    function okFails(okSlot, n) { const c = t(), ok = L('ok.ok'), bad = L('ok.bad'); emit(`${c} = load i1, ptr ${okSlot}`); emit(`br i1 ${c}, label %${ok}, label %${bad}`); label(bad); failHere(n); label(ok); }
    // ---------------- statements
    function ifStmt(e, into, rt) {
      if (quick && !e.bind && oneOf(e, into, rt)) return;
      const thenL = L('if.then'), elseL = L('if.else'), endL = L('if.end'), failL = L('if.fail'), n = F.live.length;
      // Does it only pick a number (see V.planPick)? Then both sides are worked out. If a sum there may be too large, that's one of two copies, and what follows
      // is the `if` as it's written. Says whether nothing's left to do. calm: the condition could fail, but not here
      let toss = ''; const pickOne = (cv, calm) => {
        if (picking) { bothSides(e, cv, into, rt); return true; }
        const pick = !quick && V.planPick(e, R, 2n ** 63n - 1n, calm, two), had = pick && pick.fits.filter((x) => !vouched.nsw.has(x)); if (!pick) return false;
        const sides = () => { for (const x of had) vouched.nsw.add(x); picking = true; try { bothSides(e, cv, into, rt); } finally { for (const x of had) vouched.nsw.delete(x); picking = false; } };
        if (!had.length || !pick.tests.length) { sides(); return true; }
        const quickL = L('pick.quick'), whole = L('pick.whole'), over = pick.tests.map(({ rec, most, up }) => {
          const v = t(), r = t(); emit(`${v} = load i64, ptr ${slot(rec, 'i64')}`); let x = v; if (!up) { x = t(); emit(`${x} = add i64 ${v}, ${most}`); }
          emit(`${r} = icmp ugt i64 ${x}, ${up ? most : 2n * most}`); return r;
        });
        let any = over[0]; for (const o of over.slice(1)) { const r = t(); emit(`${r} = or i1 ${any}, ${o}`); any = r; }
        emit(`br i1 ${any}, label %${whole}, label %${quickL}, !prof !910`); label(quickL); sides(); emit(`br label %${endL}`); label(whole); toss = ', !unpredictable !913'; return false;       // (LLVM finds the two copies are the same after all, and keeps one: then it has to know there too)
      };
      // `if i < n && a[i] < a[j]`: the first half jumps to the other side, and only the second decides the pick. (Put together again after
      // the jump, the two are one answer that LLVM takes apart into jumps.)
      const both = e.cond, two = !quick && !picking && !e.bind && both.kind === 'Bin' && (both.op === '&&' || both.op === '||') && onlyComputes(both) && !!V.planPick(e, R, 2n ** 63n - 1n, true, true), and = two && both.op === '&&';
      const ask = () => {
        if (!two) return expr(e.cond); const l = expr(both.l), go = L('if.more');
        emit(and ? `br i1 ${l.v}, label %${go}, label %${elseL}` : `br i1 ${l.v}, label %${thenL}, label %${go}`); label(go); return expr(both.r);
      };
      const rest = () => {              // after the pick: what the first half jumped to
        if (!two) return; const b = and ? e.else : e.then;
        emit(`br label %${endL}`); label(and ? elseL : thenL); if (b) { if (into) blockInto(b, into, rt); else block(b); } if (!F.term) emit(`br label %${endL}`); label(endL);
      };
      let c = null, used = true;       // c: the answer. used: something in the condition jumps to where failures go
      if ((e.condFails && !quick) || e.bind) {
        region(e, failL, e.cond, () => {
          const from = F.body.length, x = ask();
          if (e.bind) {
            const bt = ty(e.rec.type, e); if (bt === 'void') { regionOk(failL); emit(`br label %${thenL}`); return; }   // it only matters that it didn't fail
            const own = cnt(e.rec.type) && !lent(e.rec), xc = lent(e.rec) ? x : cp(e.cond, x); e.rec.arenaLevel = F.arenas.length;
            if (own) setSlot(slot(e.rec, bt), xc, e.rec.type); else emit(`store ${bt} ${conv(xc.v, xc.t, bt, e)}, ptr ${slot(e.rec, bt)}`);
            regionOk(failL); doneSince(n); if (own) declared(e.rec, slot(e.rec, bt)); emit(`br label %${thenL}`); }
          else { regionOk(failL); doneSince(n); const to = new RegExp(`%${failL.replace('.', '\\.')}\\b`); used = F.body.slice(from).some((l) => to.test(l)); c = x; }
        });
        if (c) { if (!used && pickOne(c.v, true)) { rest(); return; } emit(`br i1 ${c.v}, label %${thenL}, label %${elseL}${toss}`); }
        if (used) { handler(failL); emit(`br label %${elseL}`); }
      } else {
        c = ask(); doneSince(n); if (pickOne(c.v, false)) { rest(); return; }
        emit(`br i1 ${c.v}, label %${thenL}, label %${elseL}${toss}`);
      }
      label(thenL); if (into) blockInto(e.then, into, rt); else block(e.then); if (!F.term) emit(`br label %${endL}`);
      label(elseL); if (e.else) { if (into) blockInto(e.else, into, rt); else block(e.else); } if (!F.term) emit(`br label %${endL}`);
      label(endL);
    }
    // In a stretch (see stretches) LLVM should do several rounds at once, but a jump can keep it from that: `n == 2 || n == 3` it turns into a
    // `switch`, and that's the end of it. So what takes no time, and can be worked out in every round, is always worked out, and then taken or not.
    const easy = (e, left = { n: 40 }) => {
      if (!e || --left.n < 0) return false; const all = (...xs) => xs.every((x) => easy(x, left));
      switch (e.kind) {
        case 'Num': case 'Bool': case 'Ident': return true;
        case 'Unary': return all(e.e);
        case 'Bin': return all(e.l, e.r);
        case 'Index': return quick.free.has(e) && all(e.idx);
        case 'Field': return all(e.obj);
        case 'Or': return all(e.l);
        case 'If': return !e.bind && all(e.cond, ...V.sides(e));
        case 'Call': return e.callee.name === 'len' || all(...e.args);
      }
      return false;
    };
    const easyAll = (b, left = { n: 60 }) => !b || (b.kind === 'Block' ? b.stmts : [{ kind: 'ExprStmt', expr: b }]).every((n) => {
      if (n.kind === 'Let') return n.rec.type.k !== 'struct' && easy(n.value, left); if (n.kind === 'Assign') return n.target.kind === 'Ident' && easy(n.value, left); if (n.kind !== 'ExprStmt') return false;
      const e = n.expr; return e.kind === 'Block' ? easyAll(e, left) : e.kind === 'Try' ? easyAll(e.body, left) : e.kind === 'If' && !e.bind && easy(e.cond, left) && easyAll(e.then, left) && easyAll(e.else, left);
    });
    function oneOf(e, into, rt) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, [a, b] = V.sides(e);
      if (into) {
        if (!easy(a) || !easy(b)) return false; const c = expr(e.cond).v, x = expr(a), y = expr(b);
        emit(`store ${rt} ${ins(`select i1 ${c}, ${rt} ${conv(x.v, x.t, rt, e)}, ${rt} ${conv(y.v, y.t, rt, e)}`)}, ptr ${into}`); return true;
      }
      if (!easyAll(e.then) || !easyAll(e.else)) return false;
      const all = (b, c) => { for (const n of b.kind === 'Block' ? b.stmts : [{ kind: 'ExprStmt', expr: b }]) {          // these statements, but only what they do if c holds
        if (n.kind === 'Let') { stmt(n); continue; }
        if (n.kind === 'ExprStmt') { const e = n.expr; if (e.kind === 'If') sides(e, expr(e.cond).v, c); else all(e.kind === 'Try' ? e.body : e, c); continue; }
        const r = n.target.rec, t0 = ty(r.type, n), sl = slot(r, t0), was = ins(`load ${t0}, ptr ${sl}`);
        if (t0 === 'i64' && n.op !== '=' && n.op !== '*=') { const x = expr(n.value); emit(`store i64 ${ins(`${n.op === '+=' ? 'add' : 'sub'} i64 ${was}, ${ins(`select i1 ${c}, i64 ${x.v}, i64 0`)}`)}, ptr ${sl}`); }
        else emit(`store ${t0} ${ins(`select i1 ${c}, ${t0} ${rhs(n, n.op === '=' ? null : was, t0)}, ${t0} ${was}`)}, ptr ${sl}`);
      } };
      const sides = (e, d, c) => { all(e.then, c ? ins(`select i1 ${c}, i1 ${d}, i1 false`) : d); if (e.else) { const no = ins(`xor i1 ${d}, true`); all(e.else, c ? ins(`select i1 ${c}, i1 ${no}, i1 false`) : no); } };
      sides(e, expr(e.cond).v, null); return true;
    }
    // In the copy of an `if` that only picks a number (see V.planPick): works out both sides, and takes what one of them says.
    let picking = false; const exact = new Set();       // exact: divisions that leave nothing, on the side where they count
    function bothSides(e, c, into, rt) {
      const outs = new Map(); if (into) outs.set(into, rt);
      const find = (b) => { if (b) for (const n of b.stmts) { if (n.kind === 'Assign') outs.set(slot(n.target.rec, ty(n.target.rec.type, n)), ty(n.target.rec.type, n)); else if (n.kind === 'ExprStmt' && n.expr.kind === 'If') { find(n.expr.then); find(n.expr.else); } } };
      find(e.then); find(e.else);
      const all = () => [...outs].map(([p, t0]) => { const r = t(); emit(`${r} = load ${t0}, ptr ${p}`); return r; }), put = (vs) => { let i = 0; for (const [p, t0] of outs) emit(`store ${t0} ${vs[i++]}, ptr ${p}`); };
      const side = (b) => { if (!b) return; if (into) blockInto(b, into, rt); else block(b); };
      const whole = V.dividesWell(e); whole.forEach((n) => exact.add(n));
      const before = all(); side(e.then); const a = all(); put(before); side(e.else); const b = all(); whole.forEach((n) => exact.delete(n));
      let i = 0; put([...outs].map(([, t0]) => { const r = t(); emit(`${r} = select i1 ${c}, ${t0} ${a[i]}, ${t0} ${b[i++]}, !unpredictable !913`); return r; }));      // or clang makes a branch of it again
    }
    // If a test before it shows that nothing in it can fail once it wrote something, a copy of it runs that needs no undo log.
    function tryStmt(e, into, rt) {
      if (quick) { if (into) blockInto(e.body, into, rt); else block(e.body); return; }       // nothing in there can fail
      const plan = F.arenas.length ? null : V.planTry(e, { risks, sure: finds, within: V.places(prog, F.fn, true).within, placed: V.places(prog, F.fn, true).placed, fixed: (rec) => !isRef(rec) && (names.has(rec) || !!rec.global) });
      if (!plan) { tryAs(e, into, rt); return; }
      const arrs = new Map(), arrOf = (rec) => { if (!arrs.has(rec)) { const r = t(); emit(`${r} = load ptr, ptr ${slot(rec, 'ptr')}`); arrs.set(rec, r); } return arrs.get(rec); };
      const test = tester(arrOf), f = L('try.quick'), g = L('try.whole'), done = L('try.done'); test.places(plan.known);
      emit(`br i1 ${test.all()}, label %${f}, label %${g}`); label(f); vouching(plan.known, () => tryAs(e, into, rt));
      if (!F.term) emit(`br label %${done}`); label(g); tryAs(e, into, rt); if (!F.term) emit(`br label %${done}`); label(done);
    }
    function tryAs(e, into, rt) {
      const failL = L('try.fail'), endL = L('try.end');
      region(e, failL, e.body, () => { if (into) blockInto(e.body, into, rt); else block(e.body); if (!F.term) regionOk(failL); });
      if (!F.term) emit(`br label %${endL}`);
      handler(failL); if (into) blockInto(e.else, into, rt); else block(e.else); if (!F.term) emit(`br label %${endL}`);
      label(endL);
    }
    // match: one switch on the case number; each case reads its fields into the names it binds
    function matchStmt(e, into, rt) {
      if (!e.subj.ty || e.subj.ty.k !== 'enum') no('a match on an untyped value has no native form; give the value an enum type', e);
      const en = enumDefs.get(e.subj.ty.name);
      const x = expr(e.subj); const tag = t(); emit(`${tag} = load i64, ptr ${x.v}`);
      const endL = L('match.end'), dflt = L('match.none');
      const labels = e.arms.map(() => L('match.case'));
      const wild = e.arms.findIndex(a => a.pat.wild);
      const cases = e.arms.map((a, i) => a.pat.wild ? '' : `i64 ${a.pat.idx}, label %${labels[i]}`).filter(Boolean);
      emit(`switch i64 ${tag}, label %${wild >= 0 ? labels[wild] : dflt} [ ${cases.join(' ')} ]`);
      e.arms.forEach((a, i) => {
        label(labels[i]);
        const p = a.pat;
        if (!p.wild && p.recs) {
          const v = en.variants[p.idx];
          p.recs.forEach((r, k) => {
            if (!r) return;
            const ft = ty(v.fields[k].type, a), val = getRaw(step(elt(x.v), layout(v.fields).at[k] + 1), v.fields[k].type); r.arenaLevel = F.arenas.length;
            if (cnt(r.type) && !lent(r)) { declared(r, slot(r, ft)); setSlot(slot(r, ft), { v: val, own: false }, r.type); } else emit(`store ${ft} ${val}, ptr ${slot(r, ft)}`);
          });
        }
        if (into) giveTo(a.body, into, rt, a.body); else if (a.body.kind === 'Block') block(a.body);
        else if (['If', 'Try'].includes(a.body.kind)) stmt({ kind: 'ExprStmt', expr: a.body, line: a.line });
        else expr(a.body);
        if (!F.term) emit(`br label %${endL}`);
      });
      label(dflt); emit('unreachable');
      label(endL);
    }
    function blockInto(b, into, rt) { b.stmts.forEach((s, i) => { if (i === b.stmts.length - 1 && s.kind === 'ExprStmt') giveTo(s.expr, into, rt, s); else stmt(s); }); }
    // The value of e goes into this slot
    function giveTo(e, into, rt, n) {
      switch (e.kind) {
        case 'If': ifStmt(e, into, rt); return;
        case 'Try': tryStmt(e, into, rt); return;
        case 'Match': matchStmt(e, into, rt); return;
        case 'Block': blockInto(e, into, rt); return;
        case 'Unsafe': blockInto(e.body, into, rt); return;
      }
      const copy = takers.get(into), x = copy ? copy(e, exprRaw(e)) : expr(e); if (F.term || x.v === null) return;
      if (copy && !x.own) retainV(x.v, e.ty); emit(`store ${rt} ${conv(x.v, x.t, rt, n)}, ptr ${into}`);
    }
    // Slots that get a reference together with the value, and what copies a struct on the way there. A value that comes out of an `if` or a
    // `match` does so if that may have made it: then it needn't be kept somewhere else until the function is over.
    const takers = new Map(), endOf = (b) => { const s = b && b.kind === 'Block' ? b.stmts[b.stmts.length - 1] : null; return !b || b.kind !== 'Block' ? b : s && s.kind === 'ExprStmt' ? s.expr : null; };
    const makes = (e, all) => {
      const of = (l) => { const xs = l.map(endOf).filter(Boolean).map((x) => makes(x, all)); return all ? xs.every(Boolean) : xs.some(Boolean); };
      switch (e.kind) {
        case 'If': return of([e.then, e.else]); case 'Try': return of([e.body, e.else]); case 'Or': return of([e.l, e.r]); case 'Block': return of([e]); case 'Unsafe': return of([e.body]);
        case 'Match': return of(e.arms.map((a) => a.body));
      }
      return e.kind === 'Call' || e.kind === 'StructLit' || (e.kind === 'EnumLit' && e.args.length > 0) || (e.kind === 'Bin' && e.op === '+');
    };
    const handsOver = (e, sl) => { const own = !!cnt(e.ty) && makes(e, e.ty.k === 'struct'); if (own) takers.set(sl, cp); return own; };
    function block(b) {
      const n = F.live.length, last = F.loops.length ? lastUses(b.stmts) : null;
      b.stmts.forEach((s, i) => { stmt(s); const over = last && last.get(i); if (over) { const l = over.map((rec) => slot(rec, 'ptr')); letGoOf(l); F.live = F.live.filter((x, k) => k < n || !l.includes(x)); } });
      doneSince(n);
    }

    // ---- several rounds side by side (see lanes.js) ----
    const LANES = 8, VMATH = { sqrt: 'llvm.sqrt', abs: 'llvm.fabs' };
    const planLanes = V.planLanes, breaks = V.laneBreaks;
    // Emit the wide loop: takes rounds from `iv` while at least LANES are left, leaving `iv` at the first round not done.
    // Whether a product fits is quickly seen for one, but not for eight at once: a loop that has some where nothing shows it (see `tests` below) is
    // quicker one round after the other.
    function sideBySide(s) {
      const plan = planLanes(s, { fn: F.fn }), int = (e) => !!e.ty && e.ty.k === 'int'; if (!plan) return null;
      const dear = (n) => {
        const p = V.planFits(n, R, 2n ** 63n - 1n), ok = new Set(p && p.tests.every((x) => !x.rec.global) ? p.fits : []); let hit = false;
        V.laneWalk(n, (x) => { if (!ok.has(x) && ((x.kind === 'Bin' && x.op === '*' && int(x) && !fits(R.bin('*', x.l, x.r))) || (x.kind === 'Assign' && x.op === '*=' && int(x.target) && !fits(R.bin('*', x.target, x.value))))) hit = true; }); return hit;
      };
      const all = (b, inner) => (b.kind === 'If' ? [{ kind: 'ExprStmt', expr: b }] : b.stmts).some((n) => {
        if (n.kind === 'While' || n.kind === 'For') return (n.kind === 'While' && dear({ kind: 'ExprStmt', expr: n.cond })) || all(n.body, true);
        if (n.kind === 'ExprStmt') { const e = n.expr; return (inner && dear({ kind: 'ExprStmt', expr: e.cond })) || all(e.then, inner) || (!!e.else && all(e.else, inner)); }
        return inner && n.kind !== 'Break' && dear(n);
      });
      return all({ stmts: plan.start }, false) ? null : plan;
    }
    function wideLoop(s, plan, iv, hi, lim, end) {
      const W = LANES, vt = (t0) => `<${W} x ${t0}>`, I1 = vt('i1'), slots = new Map(), home = new Map();
      const lit = (t0, c) => `<${Array(W).fill(`${t0} ${c}`).join(', ')}>`, ALL = lit('i1', 'true');
      const splat = (t0, v) => { if (!v.startsWith('%')) return lit(t0, v); const a = t(), b = t(); emit(`${a} = insertelement ${vt(t0)} poison, ${t0} ${v}, i64 0`); emit(`${b} = shufflevector ${vt(t0)} ${a}, ${vt(t0)} poison, <${W} x i32> zeroinitializer`); return b; };
      const op2 = (o, ty0, a, b) => { const r = t(); emit(`${r} = ${o} ${ty0} ${a}, ${b}`); return r; };
      const andM = (a, b) => (a === ALL ? b : b === ALL ? a : op2('and', I1, a, b)), notM = (a) => op2('xor', I1, a, ALL);
      const any = (m) => { const a = t(), b = t(); emit(`${a} = bitcast ${I1} ${m} to i${W}`); emit(`${b} = icmp ne i${W} ${a}, 0`); return b; };
      const vload = (ty0, p2) => { const r = t(); emit(`${r} = load ${ty0}, ptr ${p2}`); return r; };
      const bad = alloca(I1); let checks = false;
      // Eight lanes cost about as much as three ordinary rounds, so about three must be busy. The loop
      // starts with some credit and earns more (up to a limit) while more are; when it's used up, that group's
      // rounds run in the ordinary loop, and so do the next 8, 24, 56...
      const budget = alloca('i64'), skip = alloca('i64'); let uneven = false; emit(`store i64 0, ptr ${skip}`); emit(`store i64 192, ptr ${budget}`);
      const same = plan.same;

      const toD = (x) => { if (x.t === 'double') return x; const r = t(); emit(`${r} = sitofp ${vt('i64')} ${x.v} to ${vt('double')}`); return { v: r, t: 'double' }; };
      const fine = new Set(), MOST = 2n ** 63n - 1n;      // sums that were shown to fit, see `tests`
      const note = (f, m) => { checks = true; emit(`store ${I1} ${op2('or', I1, vload(I1, bad), andM(f, m))}, ptr ${bad}`); };
      const iop = (o, a, b, m, node, range) => {
        if (fine.has(node) || (range && fits(range))) return op2({ '+': 'add', '-': 'sub', '*': 'mul' }[o], vt('i64'), a, b);       // (no `nsw`: in rounds that don't take part there can be any number)
        const p2 = t(), r = t(), f = t(), q = `{ ${vt('i64')}, ${I1} }`; checks = true;
        const name = `@llvm.${{ '+': 'sadd', '-': 'ssub', '*': 'smul' }[o]}.with.overflow.v${W}i64`; laneFns.add(`declare ${q} ${name}(${vt('i64')}, ${vt('i64')})`);
        emit(`${p2} = call ${q} ${name}(${vt('i64')} ${a}, ${vt('i64')} ${b})`); emit(`${r} = extractvalue ${q} ${p2}, 0`); emit(`${f} = extractvalue ${q} ${p2}, 1`);
        note(f, m); return r;
      };
      // Are the numbers this statement works with so small that all its sums fit? One look at each of them does, then
      const tests = (n, m) => {
        const p2 = V.planFits(n, R, MOST); if (!p2 || !p2.tests.every((x) => slots.has(x.rec) || !x.rec.global)) return;
        for (const { rec, most, up } of p2.tests) {
          const v = ve({ kind: 'Ident', name: rec.name, rec, ty: rec.type }, m).v, x = up ? v : op2('add', vt('i64'), v, lit('i64', most));
          note(op2('icmp ugt', vt('i64'), x, lit('i64', up ? most : 2n * most)), m);
        }
        for (const x of p2.fits) fine.add(x);
      };
      const fop = { '+': 'fadd', '-': 'fsub', '*': 'fmul', '/': 'fdiv' };
      const slotOf = (rec, blockId) => { if (!slots.has(rec)) { slots.set(rec, { p: alloca(vt(ty(rec.type))), t: ty(rec.type) }); home.set(rec, blockId); } return slots.get(rec); };
      const only = (b) => (b.kind === 'If' ? b : b.stmts[0].expr);
      function ve(e, m) {
        switch (e.kind) {
          case 'Num': case 'Bool': { const x = exprRaw(e); return { v: lit(x.t, x.v), t: x.t }; }
          case 'Ident': { const sl = slots.get(e.rec); if (sl) return { v: vload(vt(sl.t), sl.p), t: sl.t }; const x = exprRaw(e); return { v: splat(x.t, x.v), t: x.t }; }
          case 'Unary': { if (e.op === '-' && e.e.kind === 'Num') { const x = exprRaw(e); return { v: splat(x.t, x.v), t: x.t }; } const a = ve(e.e, m); if (e.op === '!') return { v: notM(a.v), t: 'i1' }; const r = t(); emit(`${r} = fneg ${vt('double')} ${a.v}`); return { v: r, t: 'double' }; }
          case 'Call': { if (e.args.length === 2) { const a = ve(e.args[0], m).v, b = ve(e.args[1], m).v, c = op2(`icmp ${e.callee.name === 'min' ? 'slt' : 'sgt'}`, vt('i64'), a, b), r = t(); emit(`${r} = select ${I1} ${c}, ${vt('i64')} ${a}, ${vt('i64')} ${b}`); return { v: r, t: 'i64' }; } const a = toD(ve(e.args[0], m)); if (e.callee.name === 'float') return a; const f = `@${VMATH[e.callee.name]}.v${W}f64`, V8 = vt('double'), r = t(); laneFns.add(`declare ${V8} ${f}(${V8})`); emit(`${r} = call ${V8} ${f}(${V8} ${a.v})`); return { v: r, t: 'double' }; }
          case 'If': { const c = ve(e.cond, m).v, a = ve(only(e.then), andM(m, c)), b = ve(only(e.else), andM(m, notM(c))), same = a.t === b.t, x = same ? a : toD(a), y = same ? b : toD(b), r = t(); emit(`${r} = select ${I1} ${c}, ${vt(x.t)} ${x.v}, ${vt(y.t)} ${y.v}`); return { v: r, t: x.t }; }
        }
        let a = ve(e.l, m), b = ve(e.r, e.op === '&&' ? andM(m, a.v) : e.op === '||' ? andM(m, notM(a.v)) : m);   // what the right side does matters only where it would run
        if (e.op === '&&' || e.op === '||') return { v: op2(e.op === '&&' ? 'and' : 'or', I1, a.v, b.v), t: 'i1' };
        const isF = a.t === 'double' || b.t === 'double'; if (isF) { a = toD(a); b = toD(b); }
        const cmp = { '==': ['eq', 'oeq'], '!=': ['ne', 'une'], '<': ['slt', 'olt'], '<=': ['sle', 'ole'], '>': ['sgt', 'ogt'], '>=': ['sge', 'oge'] }[e.op];
        if (cmp) return { v: op2(isF ? `fcmp ${cmp[1]}` : `icmp ${cmp[0]}`, vt(a.t), a.v, b.v), t: 'i1' };
        if (isF) return { v: op2(fop[e.op], vt('double'), a.v, b.v), t: 'double' };
        const bits = { '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'ashr' }[e.op];
        if (bits) {      // on 32 bits, as everywhere
          const I32 = vt('i32'), cut = (v) => { const r = t(); emit(`${r} = trunc ${vt('i64')} ${v} to ${I32}`); return r; }, x = cut(a.v); let y = cut(b.v); if (bits === 'shl' || bits === 'ashr') y = op2('and', I32, y, lit('i32', 31));
          const z = op2(bits, I32, x, y), r = t(); emit(`${r} = sext ${I32} ${z} to ${vt('i64')}`); return { v: r, t: 'i64' };
        }
        if (e.op === '/' || e.op === '%') { const up = R.of(e.l)[0] >= 0; return { v: op2(e.op === '/' ? (up ? 'udiv' : 'sdiv') : up ? 'urem' : 'srem', vt('i64'), a.v, b.v), t: 'i64' }; }      // by a fixed number: LLVM knows the quick ways
        return { v: iop(e.op, a.v, b.v, m, e, R.bin(e.op, e.l, e.r)), t: 'i64' };
      }
      let blockIds = 0; const around = [];      // the blocks being written, from the outside in
      // Lanes that don't take part keep their value, if it matters where they go on (see laneWants).
      const keeps = (rec) => { for (let i = around.length - 1; i >= 0 && around[i].id !== home.get(rec); i--) if (around[i].wants.has(rec)) return true; return false; };
      const store = (rec, x, m, blockId) => {
        const sl = slotOf(rec, blockId), v = sl.t === 'double' ? toD(x).v : x.v; let w = v;
        if (m !== ALL && keeps(rec)) { w = t(); emit(`${w} = select ${I1} ${m}, ${vt(sl.t)} ${v}, ${vt(sl.t)} ${vload(vt(sl.t), sl.p)}`); }
        emit(`store ${vt(sl.t)} ${w}, ptr ${sl.p}`);
      };
      function vb(b, m, lp) { const id = ++blockIds; around.push({ id, wants: plan.wants.get(b) }); for (const n of b.stmts) { vs(n, m, lp, id); if (lp && breaks(n)) m = andM(m, notM(vload(I1, lp.brk))); } around.pop(); return m; }
      function vs(n, m, lp, id) {
        switch (n.kind) {
          case 'Let': { tests(n, m); const x = ve(n.value, m); slotOf(n.rec, id); home.set(n.rec, id); store(n.rec, x, m, id); return; }      // (a function's variables are made anew wherever its code stands)
          case 'Assign': {
            const sl = slots.get(n.target.rec); if (!(lp && lp.free === n)) tests(n, m); let x = ve(n.value, m);
            if (n.op !== '=') { const cur = { v: vload(vt(sl.t), sl.p), t: sl.t };
              x = sl.t === 'double' ? { v: op2(fop[n.op[0]], vt('double'), cur.v, toD(x).v), t: 'double' }
                : lp && lp.free === n ? { v: op2('add nsw', vt('i64'), cur.v, x.v), t: 'i64' } : { v: iop(n.op[0], cur.v, x.v, m, n, R.bin(n.op[0], n.target, n.value)), t: 'i64' }; }
            store(n.target.rec, x, m, id); return;
          }
          case 'Break': emit(`store ${I1} ${op2('or', I1, vload(I1, lp.brk), m)}, ptr ${lp.brk}`); return;
          case 'ExprStmt': { const e = n.expr; tests({ kind: 'ExprStmt', expr: e.cond }, m); const c = ve(e.cond, m).v; vb(e.then, andM(m, c), lp); if (e.else) { const m2 = andM(m, notM(c)); if (e.else.kind === 'If') vs({ kind: 'ExprStmt', expr: e.else }, m2, lp, id); else vb(e.else, m2, lp); } return; }
          case 'While': case 'For': {
            const act = alloca(I1), brk = alloca(I1), head = L('wide.head'), body = L('wide.body'), out = L('wide.end'), l2 = { brk, free: null }; let iv2, top;
            emit(`store ${I1} ${m}, ptr ${act}`); emit(`store ${I1} zeroinitializer, ptr ${brk}`);
            if (n.kind === 'For') { const lo = ve(n.iter.lo, m), h = ve(n.iter.hi, m); top = h.v; iv2 = slotOf(n.rec, -1); emit(`store ${vt('i64')} ${lo.v}, ptr ${iv2.p}`); }
            else l2.free = V.laneFreeStep(n);
            // A lane that never ends: whatever could end it is as it was 64 rounds ago. Then the ordinary loop does this group, and says so.
            const deciding = n.kind === 'While' ? V.stuckVars(n, prog.structs) : null, turn = deciding && alloca('i64');
            const was = deciding && deciding.map((r) => { const sl = slots.get(r), old = alloca(vt(sl.t)); emit(`store ${vt(sl.t)} ${vload(vt(sl.t), sl.p)}, ptr ${old}`); return { ...sl, old }; }); if (deciding) emit(`store i64 0, ptr ${turn}`);
            emit(`br label %${head}`); label(head);
            if (deciding) {
              const r1 = op2('add', 'i64', vload('i64', turn), '1'), look = L('wide.look'), on = L('wide.on'), ever = L('wide.ever'); emit(`store i64 ${r1}, ptr ${turn}`);
              emit(`br i1 ${op2('icmp eq', 'i64', op2('and', 'i64', r1, '63'), '0')}, label %${look}, label %${on}`); label(look); let same = vload(I1, act);
              for (const c of was) {
                const v = vload(vt(c.t), c.p), o = vload(vt(c.t), c.old), whole = (x) => { if (c.t !== 'double') return x; const r = t(); emit(`${r} = bitcast ${vt('double')} ${x} to ${vt('i64')}`); return r; };
                same = op2('and', I1, same, op2('icmp eq', vt(c.t === 'double' ? 'i64' : c.t), whole(v), whole(o))); emit(`store ${vt(c.t)} ${v}, ptr ${c.old}`);
              }
              emit(`br i1 ${any(same)}, label %${ever}, label %${on}`); label(ever); emit(`store i64 -1152921504606846976, ptr ${budget}`); emit(`br label %${out}`); label(on);
            }
            const a = vload(I1, act);
            if (n.kind !== 'For') tests({ kind: 'ExprStmt', expr: n.cond }, a);
            const c = n.kind === 'For' ? op2('icmp slt', vt('i64'), vload(vt('i64'), iv2.p), top) : ve(n.cond, a).v;
            const on = op2('and', I1, a, c), bits = t(), some = t(); emit(`${bits} = bitcast ${I1} ${on} to i${W}`); emit(`${some} = icmp ne i${W} ${bits}, 0`);
            let go = some;
            if (n.kind !== 'For' || breaks(n.body) || !same(n.iter.lo) || !same(n.iter.hi)) {     // lanes may stop at different times
              const pc = t(), left = t(), rich = t(), z = t(); uneven = true; laneFns.add(`declare i${W} @llvm.ctpop.i${W}(i${W})`);
              emit(`${pc} = call i${W} @llvm.ctpop.i${W}(i${W} ${bits})`); emit(`${z} = zext i${W} ${pc} to i64`);
              emit(`${left} = add i64 ${vload('i64', budget)}, ${z}`); const l3 = op2('add', 'i64', left, '-3'); emit(`${rich} = icmp sge i64 ${l3}, 0`);
              const kept = t(); emit(`${kept} = select i1 ${rich}, i64 ${l3}, i64 -1152921504606846976`); emit(`store i64 ${kept}, ptr ${budget}`);   // used up stays used up: a later inner loop can't earn it back
              go = op2('and', 'i1', some, rich);
            }
            const stopAt = F.body.length; emit(`br i1 ${go}, label %${body}, label %${out}`);
            label(body); const e2 = vb(n.body, on, l2);
            if (n.kind === 'For') { const v = vload(vt('i64'), iv2.p), nx = op2('add', vt('i64'), v, lit('i64', 1)), w = t(); emit(`${w} = select ${I1} ${on}, ${vt('i64')} ${nx}, ${vt('i64')} ${v}`); emit(`store ${vt('i64')} ${w}, ptr ${iv2.p}`); }
            emit(`store ${I1} ${e2}, ptr ${act}`); emit(`br label %${head}`);
            if (checks) {     // a lane that overflowed has a made-up number in it: stop, rather than loop on it
              const b = t(), nb = t(), z = t(), g2 = t();
              F.body[stopAt] = `  ${b} = load ${I1}, ptr ${bad}\n  ${nb} = bitcast ${I1} ${b} to i${W}\n  ${z} = icmp eq i${W} ${nb}, 0\n  ${g2} = and i1 ${go}, ${z}\n  br i1 ${g2}, label %${body}, label %${out}`;
            }
            label(out); return;
          }
        }
      }
      const head = L('lanes.head'), body = L('lanes.body'), few = L('lanes.few'), giveUp = L('lanes.stop'), done = L('lanes.done'), each = L('lanes.each'), one = L('lanes.one'), next = L('lanes.next'), step = L('lanes.step');
      emit(`br label %${head}`); label(head);
      const a = vload('i64', iv), h = vload('i64', hi), last = t(), enough = t(), lo2 = t(), both = t();
      emit(`${last} = add i64 ${a}, ${W}`); emit(`${lo2} = icmp slt i64 ${a}, ${last}`); emit(`${enough} = icmp sle i64 ${last}, ${h}`); emit(`${both} = and i1 ${lo2}, ${enough}`);
      emit(`br i1 ${both}, label %${body}, label %${few}`); label(few); emit(`store i64 ${h}, ptr ${lim}`); emit(`br label %${done}`); label(body);
      emit(`store ${I1} zeroinitializer, ptr ${bad}`);
      const base = splat('i64', a), pv = op2('add nsw', vt('i64'), base, `<${Array.from({ length: W }, (_, i) => `i64 ${i}`).join(', ')}>`);
      emit(`store ${vt('i64')} ${pv}, ptr ${slotOf(s.rec, 0).p}`);
      vb({ stmts: plan.start }, ALL, null);
      if (checks || uneven) {
        const broke = t(); emit(`${broke} = icmp slt i64 ${vload('i64', budget)}, 0`);
        emit(`br i1 ${checks ? op2('or', 'i1', broke, any(vload(I1, bad))) : broke}, label %${giveUp}, label %${each}, !prof !910`);
        label(giveUp); emit(`store i64 64, ptr ${budget}`); const sk = vload('i64', skip), to = op2('add', 'i64', last, sk), wrap = op2('icmp slt', 'i64', to, last), far = op2('icmp sgt', 'i64', to, h), past = op2('or', 'i1', wrap, far), l4 = t(), s2 = op2('shl', 'i64', sk, '1'), s3 = op2('add', 'i64', s2, String(W)), big = op2('icmp sgt', 'i64', sk, '1048576'), s4 = t();
        emit(`${l4} = select i1 ${past}, i64 ${h}, i64 ${to}`); emit(`store i64 ${l4}, ptr ${lim}`); emit(`${s4} = select i1 ${big}, i64 ${sk}, i64 ${s3}`); emit(`store i64 ${s4}, ptr ${skip}`); emit(`br label %${done}`);
        label(each);
        if (uneven) { const q = vload('i64', budget), c = op2('icmp sgt', 'i64', q, '2048'), r = t(); emit(`${r} = select i1 ${c}, i64 2048, i64 ${q}`); emit(`store i64 ${r}, ptr ${budget}`); }
      }
      // the rest of each round, in order
      if (plan.rest.length) {
        const cells = [...plan.used].map((rec) => { const sl = slots.get(rec), bt = sl.t === 'i1'; const m = alloca(vt(bt ? 'i8' : sl.t)); let v = vload(vt(sl.t), sl.p); if (bt) { const z = t(); emit(`${z} = zext ${I1} ${v} to ${vt('i8')}`); v = z; } emit(`store ${vt(bt ? 'i8' : sl.t)} ${v}, ptr ${m}`); return { rec, m, t: bt ? 'i8' : sl.t }; });
        const n = alloca('i64'); emit(`store i64 0, ptr ${n}`); emit(`br label %${one}`); label(one);
        const i = vload('i64', n);
        for (const c of cells) { const g = t(); emit(`${g} = getelementptr ${c.t}, ptr ${c.m}, i64 ${i}`); let v = vload(c.t, g); if (c.t === 'i8') { const z = t(); emit(`${z} = trunc i8 ${v} to i1`); v = z; } const st = c.t === 'i8' ? 'i1' : c.t; emit(`store ${st} ${v}, ptr ${slot(c.rec, st)}`); }
        emit(`store i64 ${op2('add nsw', 'i64', a, i)}, ptr ${slot(s.rec, 'i64')}`);
        F.loops.push({ end, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); for (const x of plan.rest) stmt(x); F.loops.pop();
        if (!F.term) emit(`br label %${next}`);
        label(next); const i2 = vload('i64', n), i3 = op2('add', 'i64', i2, '1'), c = t(); emit(`store i64 ${i3}, ptr ${n}`); emit(`${c} = icmp slt i64 ${i3}, ${W}`); emit(`br i1 ${c}, label %${one}, label %${step}`); label(step);
      }
      emit(`store i64 ${last}, ptr ${iv}`); emit(`br label %${head}`); label(done);
      return head;
    }

    // ---- the same for loops with sines, with rows of numbers that go into bytes, or with something that has to happen in order (see abreast.js) ----
    // Only where clang doesn't do it by itself: it can't give a function eight numbers, turn columns into rows, or do the start of eight rounds before the rest of them.
    // (dry: only to see whether there's a plan)
    function planAhead(s, dry) {
      if (s.iter.kind !== 'Range' || R.bin('-', s.iter.hi, s.iter.lo)[1] < LANES) return null;
      const differ = (a, b) => !!fast && fast.scopes.has(a) && fast.scopes.has(b), p = V.planAbreast(s, {
        fixed: (rec) => dry || names.has(rec) || !!rec.global, there: (e) => !!fast && fast.ever.has(e), writes: (rec) => !!fast && (fast.fresh.has(rec) || quiet(rec)), quiet: (l) => !risks(null, l).fails,
        exact: (n) => (!!fast && fast.nsw.has(n)) || fits(n.kind === 'Assign' ? R.bin(n.op[0], n.target, n.value) : R.bin(n.op, n.l, n.r)), range: (e) => R.of(e), many: LANES,
      });
      if (!p || !p.apart.every(([a, b]) => differ(a, b))) return null;
      const easy = (l) => l.every((n) => (n.kind === 'Assign' ? n.target.kind === 'Ident' && n.target.ty.k === 'int' && n.op === '+=' : n.kind === 'ExprStmt' && n.expr.kind === 'If' && !n.expr.bind && [n.expr.then, n.expr.else].every((b) => !b || easy(b.kind === 'If' ? [{ kind: 'ExprStmt', expr: b }] : b.stmts))));      // (it does count by itself)
      // (nor where a round asks what a contract does: that's a way out of the loop)
      return V.abreastAny || p.work.sines || (p.work.must && (p.lists.length || p.rows.length)) || p.rows.some((r) => r.cols.length >= 4) || (p.rest.length && !easy(p.rest) && (p.work.heavy || p.work.sums >= 8)) ? p : null;
    }
    // Takes rounds from what's in `iv` on, as long as there are eight. What's left, up to `lim`, is for the loop as written. Returns the label where it goes on once
    // that's done, if this can give up on eight rounds: when a sine is too far out for the steps written here, or something isn't as a contract asks for.
    function abreast(s, plan, iv, hi, lim) {
      const W = LANES, { steps, order, bad, must, lists, rows, first, rest, cells, again } = plan, T = { f: 'double', i: 'i64', b: 'i1' }, vt = (x) => `<${W} x ${x}>`, I1 = vt('i1'), I64 = vt('i64'), F64 = vt('double'), all = Array.from({ length: W }, (_, k) => k);
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, load = (ty0, p) => ins(`load ${ty0}, ptr ${p}`), several = (t0, l) => `<${l.map((c) => `${t0} ${c}`).join(', ')}>`, lit = (t0, c) => several(t0, all.map(() => c));
      const splat = (t0, v) => (v.startsWith('%') ? ins(`shufflevector ${vt(t0)} ${ins(`insertelement ${vt(t0)} poison, ${t0} ${v}, i64 0`)}, ${vt(t0)} poison, <${W} x i32> zeroinitializer`) : lit(t0, v)), named = (f) => [...f.terms].map(([n, x]) => `${n}*${x.times}`).sort().join('+');
      const math = (name, ...l) => { const f = `@llvm.${name}.v${W}f64`; laneFns.add(`declare ${F64} ${f}(${l.map(() => F64).join(', ')})`); return ins(`call ${F64} ${f}(${l.map((x) => `${F64} ${x}`).join(', ')})`); };
      const start = L('abreast.start'), head = L('abreast.head'), body = L('abreast.body'), few = L('abreast.few'), out = L('abreast.out'), end = L('abreast.end'), a0 = load('i64', iv), h0 = load('i64', hi);
      emit(`store i64 ${h0}, ptr ${lim}`); emit(`br i1 ${ins(`and i1 ${ins(`icmp slt i64 ${a0}, ${h0}`)}, ${ins(`icmp uge i64 ${ins(`sub i64 ${h0}, ${a0}`)}, ${W}`)}`)}, label %${start}, label %${out}`); label(start);
      // once: what stays the same
      const kept = new Map(), sums = new Map(), datas = new Map(), keep = (ty0, v) => { const p = alloca(ty0); emit(`store ${ty0} ${v}, ptr ${p}`); return p; }, places = [...order.map((i) => steps[i].place), ...lists.map((x) => x.place), ...rows.map((x) => x.place)].filter(Boolean);
      // (where a condition says that a sum fits, it may not fit here. It isn't used then, but it has to be some number)
      if (plan.small) {      // none of its numbers is as large as 2^53: then all its sums fit
        const go = L('abreast.small'), all = [a0, h0, ...plan.small.map((e) => expr(e).v)].map((x) => ins(`add i64 ${x}, ${2n ** 53n}`)).reduce((x, y) => ins(`or i64 ${x}, ${y}`)); emit(`br i1 ${ins(`icmp ult i64 ${all}, ${2n ** 54n}`)}, label %${go}, label %${out}`); label(go);
      }
      const once = (e, ty0) => { const x = expr(e), v = conv(x.v, x.t, ty0, e); let sum = false; V.laneWalk(e, (n) => { if (n.kind === 'Bin' && n.ty.k === 'int') sum = true; }); return sum ? ins(`freeze ${ty0} ${v}`) : v; };
      for (const i of order) if (steps[i].op === 'same') kept.set(i, keep(vt(T[steps[i].t]), splat(T[steps[i].t], once(steps[i].e, T[steps[i].t]))));
      for (const f of [...order.map((i) => steps[i].form), ...places.map((p) => p.form)]) if (f && f.terms.size && !sums.has(named(f))) sums.set(named(f), keep('i64', [...f.terms.values()].map(({ e, times }) => { const v = once(e, 'i64'); return times === 1n ? v : ins(`mul i64 ${v}, ${times}`); }).reduce((x, y) => ins(`add i64 ${x}, ${y}`))));
      for (const p of places) if (!datas.has(p.rec)) { const v = expr(p.node).v; datas.set(p.rec, keep('ptr', p.as === 'list' ? adata(v) : bdata(v))); }
      const odd = [...bad, ...must], skip = odd.length ? keep('i64', '0') : null; emit(`br label %${head}`); label(head);
      const a = load('i64', iv), h = load('i64', hi), last = ins(`add i64 ${a}, ${W}`); emit(`br i1 ${ins(`and i1 ${ins(`icmp slt i64 ${a}, ${last}`)}, ${ins(`icmp sle i64 ${last}, ${h}`)}`)}, label %${body}, label %${few}`);
      label(few); emit(`store i64 ${h}, ptr ${lim}`); emit(`br label %${out}`); label(body);
      const at = (f, plus = f.plus) => { let v = f.by === 1n ? a : ins(`mul i64 ${a}, ${f.by}`); if (f.terms.size) v = ins(`add i64 ${v}, ${load('i64', sums.get(named(f)))}`); return plus ? ins(`add i64 ${v}, ${plus}`) : v; };

      // ---- places ----
      const about = (rec) => `, !tbaa !902${(fast && fast.scopes.get(rec)) || ''}`, cell = (p) => (p.as === 'list' ? (p.t === 'b' ? 'i8' : T[p.t]) : { f32: 'float', f64: 'double', i32: 'i32' }[p.as]), unit = (p) => (p.as === 'list' && p.t !== 'b' ? 'i64' : 'i8'), near = (p) => (p.as === 'list' && p.t !== 'b' ? 8 : 1);
      const spot = (p, i) => ins(`getelementptr ${unit(p)}, ptr ${load('ptr', datas.get(p.rec))}, i64 ${i}`), lane = (p, base, k) => ins(`getelementptr ${unit(p)}, ptr ${base}, i64 ${p.form.by * BigInt(k)}`);
      const read = (p) => {
        const c = cell(p), base = spot(p, at(p.form)), tail = `, align ${near(p)}${about(p.rec)}`, wide = BigInt(p.wide), far = p.form.by % wide ? 0n : p.form.by / wide; let v = 'poison';
        if (far === 1n) v = ins(`load ${vt(c)}, ptr ${base}${tail}`);
        else if (far > 1n && far <= 4n) { const n = 7 * Number(far) + 1; v = ins(`shufflevector <${n} x ${c}> ${ins(`load <${n} x ${c}>, ptr ${base}${tail}`)}, <${n} x ${c}> poison, <${W} x i32> ${several('i32', all.map((k) => k * Number(far)))}`); }
        else for (const k of all) v = ins(`insertelement ${vt(c)} ${v}, ${c} ${ins(`load ${c}, ptr ${lane(p, base, k)}${tail}`)}, i64 ${k}`);
        return c === 'i8' ? ins(`icmp ne ${vt(c)} ${v}, zeroinitializer`) : c === 'float' ? ins(`fpext ${vt(c)} ${v} to ${F64}`) : c === 'i32' ? ins(`sext ${vt(c)} ${v} to ${I64}`) : v;
      };

      // ---- what the start works out ----
      const val = new Map(), COMPARE = { '==': ['eq', 'oeq'], '!=': ['ne', 'une'], '<': ['slt', 'olt'], '<=': ['sle', 'ole'], '>': ['sgt', 'ogt'], '>=': ['sge', 'oge'] }, SUM = { '+': ['add', 'fadd'], '-': ['sub', 'fsub'], '*': ['mul', 'fmul'], '/': [null, 'fdiv'] };
      const calc = (x) => {
        const ty0 = vt(T[x.t]), [p, q, r] = [x.a, x.b, x.c].map((i) => val.get(i)), bits = (v) => ins(`bitcast ${F64} ${v} to ${I64}`);
        if (COMPARE[x.op]) return ins(x.of === 'f' ? `fcmp ${COMPARE[x.op][1]} ${F64} ${p}, ${q}` : `icmp ${COMPARE[x.op][0]} ${I64} ${p}, ${q}`); if (SUM[x.op]) return ins(`${SUM[x.op][x.t === 'f' ? 1 : 0]} ${ty0} ${p}, ${q}`);
        switch (x.op) {
          case 'num': return lit(T[x.t], x.t === 'f' ? V.SINES.hex(x.v) : String(x.v));
          case 'count': { const v = splat('i64', at(x.form)); return x.form.by ? ins(`add ${I64} ${v}, ${several('i64', all.map((k) => x.form.by * BigInt(k)))}`) : v; }
          case 'read': return read(x.place);
          case 'float': return ins(`sitofp ${I64} ${p} to ${F64}`);
          case 'neg': return ins(`fneg ${F64} ${p}`);
          case 'not': return ins(`xor ${I1} ${p}, ${lit('i1', 'true')}`);
          case 'and': case 'or': return ins(`${x.op} ${I1} ${p}, ${q}`);
          case 'pick': return ins(`select ${I1} ${p}, ${ty0} ${q}, ${ty0} ${r}`);
          case 'sqrt': return math('sqrt', p);
          case 'abs': return math('fabs', p);
          case 'min': case 'max': return x.once ? ins(`select ${I1} ${ins(`fcmp ${x.op === 'min' ? 'ogt' : 'olt'} ${F64} ${p}, ${q}`)}, ${F64} ${q}, ${F64} ${p}`) : math(x.op === 'min' ? 'minimum' : 'maximum', p, q);
          case 'mask': return ins(`and ${I64} ${p}, ${lit('i64', x.plus)}`);
          case 'shift': return ins(`lshr ${I64} ${p}, ${lit('i64', x.plus)}`);
          case 'wrap': {
            const n = x.plus, from = at(x.form), q = ins(`udiv i64 ${from}, ${n}`), l = ins(`add ${I64} ${splat('i64', ins(`sub i64 ${from}, ${ins(`mul i64 ${q}, ${n}`)}`))}, ${several('i64', all.map((k) => x.form.by * BigInt(k)))}`), past = ins(`icmp uge ${I64} ${l}, ${lit('i64', n)}`);
            return x.of === '%' ? ins(`select ${I1} ${past}, ${I64} ${ins(`sub ${I64} ${l}, ${lit('i64', n)}`)}, ${I64} ${l}`) : ins(`add ${I64} ${splat('i64', q)}, ${ins(`zext ${I1} ${past} to ${I64}`)}`);
          }
          case 'odd': return ins(`trunc ${I64} ${bits(p)} to ${I1}`);
          case 'flip': { const n = bits(q), m = ins(`and ${I64} ${x.plus ? ins(`add ${I64} ${n}, ${lit('i64', 1)}`) : n}, ${lit('i64', 2)}`); return ins(`bitcast ${I64} ${ins(`xor ${I64} ${bits(p)}, ${ins(`shl ${I64} ${m}, ${lit('i64', 62)}`)}`)} to ${F64}`); }
          case 'far': return ins(`fcmp uge ${F64} ${math('fabs', p)}, ${lit('double', V.SINES.hex(V.SINES.FAR))}`);
        }
        throw new Error(`internal: ${x.op}`);
      };
      for (const i of order) val.set(i, steps[i].op === 'same' ? load(vt(T[steps[i].t]), kept.get(i)) : calc(steps[i]));
      const bitsOf = (m) => ins(`bitcast ${I1} ${m} to i${W}`);
      if (odd.length) {
        const giveUp = L('abreast.stop'), fine = L('abreast.fine'), sk = load('i64', skip); emit(`br i1 ${ins(`icmp ne i${W} ${bitsOf([...bad.map((i) => val.get(i)), ...must.map((i) => ins(`xor ${I1} ${val.get(i)}, ${lit('i1', 'true')}`))].reduce((x, y) => ins(`or ${I1} ${x}, ${y}`)))}, 0`)}, label %${giveUp}, label %${fine}, !prof !910`);
        label(giveUp); const left = ins(`sub i64 ${h}, ${last}`); emit(`store i64 ${ins(`select i1 ${ins(`icmp ule i64 ${left}, ${sk}`)}, i64 ${h}, i64 ${ins(`add i64 ${last}, ${sk}`)}`)}, ptr ${lim}`);      // the loop as written does these, and the next 8, 24, 56...
        emit(`store i64 ${ins(`select i1 ${ins(`icmp ugt i64 ${sk}, 1048576`)}, i64 ${sk}, i64 ${ins(`add i64 ${ins(`shl i64 ${sk}, 1`)}, ${W}`)}`)}, ptr ${skip}`); emit(`br label %${out}`); label(fine); emit(`store i64 ${ins(`lshr i64 ${sk}, 1`)}, ptr ${skip}`);
      }

      // ---- what it writes ----
      for (const { place: p, v } of lists) {
        const c = cell(p), tail = `, align ${near(p)}${about(p.rec)}`, base = spot(p, at(p.form)), x = c === 'i8' ? ins(`zext ${I1} ${val.get(v)} to ${vt(c)}`) : val.get(v);
        if (p.form.by === 1n) emit(`store ${vt(c)} ${x}, ptr ${base}${tail}`); else for (const k of all) emit(`store ${c} ${ins(`extractelement ${vt(c)} ${x}, i64 ${k}`)}, ptr ${lane(p, base, k)}${tail}`);
      }
      const shuffle = (n, el, x, y, mask) => ins(`shufflevector <${n} x ${el}> ${x}, <${n} x ${el}> ${y}, <${mask.length} x i32> <${mask.map((k) => `i32 ${k}`).join(', ')}>`), upTo = (n, from = 0) => Array.from({ length: n }, (_, k) => from + k);
      for (const { place: p, cols } of rows) {
        const base = spot(p, at(p.form, 0n)), by = Number(p.form.by), runs = [];
        for (const c of cols) { const r = runs[runs.length - 1], n = 64 / c.wide; if (r && r.wide === c.wide && r.cols.length < n && c.at === r.at + BigInt(r.cols.length * c.wide)) r.cols.push(c); else runs.push({ at: c.at, wide: c.wide, cols: [c] }); }
        for (const { at: from, wide, cols: l } of runs) {
          const el = wide === 4 ? 'float' : 'double', n = l.length, none = lit(el, '0x7FF8000000000000'), col = l.map(({ as, v }) => { const x = val.get(v); return as === 'f64' ? x : as === 'f32' ? ins(`fptrunc ${F64} ${x} to ${vt('float')}`) : ins(`bitcast ${vt('i32')} ${ins(`trunc ${I64} ${x} to ${vt('i32')}`)} to ${vt('float')}`); });
          const put = (r, x, m) => {      // m numbers for round r and the next ones. (What's no number is written in one way)
            const ty0 = `<${m} x ${el}>`, isF = upTo(m).map((k) => l[k % n].as !== 'i32'); let v = x;
            if (isF.includes(true)) { let odd = ins(`fcmp uno ${ty0} ${x}, zeroinitializer`); if (isF.includes(false)) odd = ins(`and <${m} x i1> ${odd}, ${several('i1', isF)}`); v = ins(`select <${m} x i1> ${odd}, ${ty0} ${several(el, isF.map(() => '0x7FF8000000000000'))}, ${ty0} ${x}`); }
            emit(`store ${ty0} ${v}, ptr ${ins(`getelementptr i8, ptr ${base}, i64 ${from + BigInt(by * r)}`)}, align 1${about(p.rec)}`);
          };
          const c = (k) => (k < n ? col[k] : 'poison'), pair = (x, y) => shuffle(W, el, x, y, upTo(2 * W));
          if (by === n * wide && n <= 4) { put(0, n === 1 ? col[0] : n === 2 ? shuffle(W, el, col[0], col[1], all.flatMap((k) => [k, k + W])) : shuffle(2 * W, el, pair(c(0), c(1)), pair(c(2), c(3)), all.flatMap((k) => upTo(n).map((j) => j * W + k))), n * W); continue; }      // row after row, with nothing in between
          if (n === 1) { for (const r of all) put(r, ins(`shufflevector ${vt(el)} ${col[0]}, ${vt(el)} poison, <1 x i32> <i32 ${r}>`), 1); continue; }
          // Pieces of 16 bytes first: four numbers of 4 bytes, or two of 8. piece(r, g): in which vector the g-th piece of row r is, and in which quarter of it
          let N, piece; const part = 16 / wide, quarter = (q) => upTo(part, q * part), lanes = (N, f) => upTo(N / part).flatMap((q) => f(q * part));
          if (wide === 4) {
            const turned = upTo(Math.ceil(n / 8)).map((g) => {
              N = n > 4 ? 16 : 8; const z = upTo(4, 8 * g).map((k) => (n > 4 ? pair(c(k), c(k + 4)) : c(k))), lo = (x, y) => shuffle(N, el, x, y, lanes(N, (q) => [q, N + q, q + 1, N + q + 1])), hi = (x, y) => shuffle(N, el, x, y, lanes(N, (q) => [q + 2, N + q + 2, q + 3, N + q + 3]));
              const two = (x, y, k) => shuffle(N, el, x, y, lanes(N, (q) => [q + k, q + k + 1, N + q + k, N + q + k + 1])), [x0, x1, y0, y1] = [lo(z[0], z[1]), hi(z[0], z[1]), lo(z[2], z[3]), hi(z[2], z[3])]; return [two(x0, y0, 0), two(x0, y0, 2), two(x1, y1, 0), two(x1, y1, 2)];
            });
            piece = (r, g) => [turned[g >> 1][r % 4], (r >> 2) + 2 * (g % 2)];
          } else {
            N = 8; const turned = upTo(Math.ceil(n / 2)).map((g) => [0, 1].map((k) => shuffle(N, el, c(2 * g), c(2 * g + 1), lanes(N, (q) => [q + k, N + q + k]))));
            if (n <= 4) piece = (r, g) => [turned[g][r % 2], r >> 1];
            else { const four = [0, 2].map((g) => [0, 1].map((k) => [0, 1].map((up) => shuffle(N, el, turned[g][k], turned[g + 1] ? turned[g + 1][k] : 'poison', [up, up + 2, 4 + up, 6 + up].flatMap(quarter))))); piece = (r, g) => [four[g >> 1][r % 2][(r >> 1) % 2], (r >> 2) + 2 * (g % 2)]; }
          }
          const line = (l, m) => { const [x, y = 'poison'] = [...new Set(l.map(([v]) => v))]; return shuffle(N, el, x, y, l.flatMap(([v, q]) => quarter(q + (v === x ? 0 : N / part))).slice(0, m)); }, G = upTo(Math.ceil(n / part));
          if (by === 32 && n * wide === 32) for (const r of [0, 2, 4, 6]) put(r, line([r, r + 1].flatMap((k) => G.map((g) => piece(k, g))), 2 * n), 2 * n); else for (const r of all) put(r, line(G.map((g) => piece(r, g)), n), n);
        }
      }

      // ---- and the rest of each round, in order ----
      if (rest.length) {
        const some = first === null ? null : bitsOf(val.get(first)), mine = L('abreast.rest'), one = L('abreast.one'), next = L('abreast.next'), n = alloca(some ? `i${W}` : 'i64');
        if (some) { emit(`br i1 ${ins(`icmp ne i${W} ${some}, 0`)}, label %${mine}, label %${end}`); label(mine); }
        const held = [...cells].map(([rec, i]) => { const k = steps[i].t, ty0 = k === 'b' ? 'i8' : T[k]; return { rec, ty0, p: keep(vt(ty0), k === 'b' ? ins(`zext ${I1} ${val.get(i)} to ${vt('i8')}`) : val.get(i)) }; });
        emit(some ? `store i${W} ${some}, ptr ${n}` : `store i64 0, ptr ${n}`); emit(`br label %${one}`); label(one); let k = load(some ? `i${W}` : 'i64', n);
        if (some) { laneFns.add(`declare i${W} @llvm.cttz.i${W}(i${W}, i1)`); const w = k; k = ins(`zext i${W} ${ins(`call i${W} @llvm.cttz.i${W}(i${W} ${w}, i1 true)`)} to i64`); emit(`store i${W} ${ins(`and i${W} ${w}, ${ins(`sub i${W} ${w}, 1`)}`)}, ptr ${n}`); }
        for (const { rec, ty0, p } of held) { const v = load(ty0, ins(`getelementptr ${ty0}, ptr ${p}, i64 ${k}`)), ty1 = ty0 === 'i8' ? 'i1' : ty0; emit(`store ${ty1} ${ty0 === 'i8' ? ins(`trunc i8 ${v} to i1`) : v}, ptr ${slot(rec, ty1)}`); }
        emit(`store i64 ${ins(`add nsw i64 ${a}, ${k}`)}, ptr ${slot(s.rec, 'i64')}`);
        F.loops.push({ end: plan.leave, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); for (const x of [...again, ...rest]) stmt(x); F.loops.pop(); if (!F.term) emit(`br label %${next}`); label(next);
        if (some) emit(`br i1 ${ins(`icmp ne i${W} ${load(`i${W}`, n)}, 0`)}, label %${one}, label %${end}`);
        else { const m = ins(`add nsw i64 ${load('i64', n)}, 1`); emit(`store i64 ${m}, ptr ${n}`); emit(`br i1 ${ins(`icmp slt i64 ${m}, ${W}`)}, label %${one}, label %${end}`); }
      } else emit(`br label %${end}`);
      label(end); emit(`store i64 ${last}, ptr ${iv}`); emit(`br label %${head}`); label(out); return odd.length ? head : null;
    }

    // How far it is from v to the first round that does something, in a loop where only every so-manieth does (see planEvery). As a number without a sign.
    function toCounted({ by, at, up }, v) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, twos = Number.isInteger(Math.log2(by));
      let d = ins(`sub i64 ${at}, ${twos ? v : ins(`srem i64 ${v}, ${by}`)}`); d = twos ? ins(`and i64 ${d}, ${by - 1}`) : ins(`add i64 ${d}, ${ins(`and i64 ${ins(`ashr i64 ${d}, 63`)}, ${by}`)}`);
      return up ? ins(`select i1 ${ins(`icmp slt i64 ${v}, 0`)}, i64 ${ins(`sub i64 ${at}, ${v}`)}, i64 ${d}`) : d;
    }
    // For a while, at the start of a round: the counter goes up to the next one that does something. Is there none? Then to the last round, and to `none`.
    function everyAhead(plan, none) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, p = slot(plan.rec, 'i64'), go = L('every.go'), i = ins(`load i64, ptr ${p}`), d = toCounted(plan, i), top = expr(plan.limit.e).v, last = plan.limit.last ? top : ins(`sub i64 ${top}, 1`);
      const no = ins(`icmp ult i64 ${ins(`sub i64 ${last}, ${i}`)}, ${d}`); emit(`store i64 ${ins(`select i1 ${no}, i64 ${last}, i64 ${ins(`add i64 ${i}, ${d}`)}`)}, ptr ${p}`); emit(`br i1 ${no}, label %${none}, label %${go}`); label(go);
    }
    // A loop that only asks something (see planFind) does its first few rounds as written: up to `lim`. Then, at `more`, all the places
    // that are left are asked about together, and it goes on from the first that says yes: up to `top`, which stays the same. (All of
    // it as written if it's short: `lim` is `top` then.)
    // p: where the counter is; last: the loop does a round for `top` too; own: the list it goes over.
    function findStart(p, top, last) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, lim = alloca('i64'), i = ins(`load i64, ptr ${p}`), one = last ? 1 : 0; laneFns.add('declare i64 @llvm.ssub.sat.i64(i64, i64)');
      const long = ins(`icmp sge i64 ${ins(`call i64 @llvm.ssub.sat.i64(i64 ${top}, i64 ${i})`)}, ${V.FIND_AFTER + V.FIND_LEAST - one}`);
      emit(`store i64 ${ins(`select i1 ${long}, i64 ${ins(`add i64 ${i}, ${V.FIND_AFTER - one}`)}, i64 ${top}`)}, ptr ${lim}`); return lim;
    }
    function findMore({ lists, same, ask, bits }, p, lim, top, last, own, more, head, end) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, look = L('find.look'), go = L('find.go'), rest = L('find.rest'), low = Math.min(...lists.map((l) => l.low));
      label(more); const i = ins(`load i64, ptr ${p}`); emit(`br i1 ${ins(`icmp ${last ? 'sgt' : 'sge'} i64 ${i}, ${top}`)}, label %${end}, label %${look}`); label(look); laneFns.add('declare i64 @llvm.sadd.sat.i64(i64, i64)'); laneFns.add('declare i64 @llvm.smin.i64(i64, i64)');
      const minus = (a, b) => ins(`call i64 @llvm.ssub.sat.i64(i64 ${a}, i64 ${b})`), arrs = lists.map((l) => (l.node ? expr(l.node).v : own)), rooms = lists.map((l, k) => minus(alen(arrs[k]), l.high ? ins(`add i64 ${i}, ${l.high}`) : i));
      const far = minus(top, i), left = [last ? ins(`call i64 @llvm.sadd.sat.i64(i64 ${far}, i64 1)`) : far, ...rooms].reduce((a, b) => ins(`call i64 @llvm.smin.i64(i64 ${a}, i64 ${b})`));
      emit(`br i1 ${ins(`and i1 ${ins(`icmp sge i64 ${left}, ${V.FIND_LEAST}`)}, ${ins(`icmp sge i64 ${i}, ${-low}`)}`)}, label %${go}, label %${rest}`); label(go);
      const args = lists.map((l, k) => { const q = elt(t()); emit(`${q} = getelementptr ${bits ? 'i8' : 'i64'}, ptr ${adata(arrs[k])}, i64 ${l.low ? ins(`add i64 ${i}, ${l.low}`) : i}`); return `ptr ${q}`; });
      same.forEach(({ e, t: k }) => { const x = expr(e), to = { int: 'i64', float: 'double', bool: 'i1' }[k]; args.push(`${to} ${to === 'i1' ? 'zeroext ' : ''}${conv(x.v, x.t, to, e)}`); });
      const n = ins(`call i64 ${finder(lists.length, same.map((x) => x.t), ask, bits)}(${args.join(', ')}, i64 ${left})`);
      emit(`store i64 ${ins(`add i64 ${i}, ${n}`)}, ptr ${p}`); emit(`br label %${rest}`); label(rest); emit(`store i64 ${top}, ptr ${lim}`); emit(`br label %${head}`);
    }
    // The function that asks: (where each list is read first, what stays the same, how many places) -> how many places come before the
    // first that says yes, all of them if none does. At least FIND_LEAST places. It asks about 8 at a time, or 16 bools; the last ones
    // together with some it has had already.
    const finders = new Map();
    function finder(lists, same, ask, bits) {
      const key = JSON.stringify([lists, same, ask, bits]); if (finders.has(key)) return finders.get(key);
      const name = `@sprout_.find${finders.size}`, saved = F, N = bits ? 16 : 8, TY = { int: 'i64', float: 'double', bool: 'i1' }; finders.set(key, name); F = newF('i64', false);
      laneFns.add('declare i64 @llvm.umin.i64(i64, i64)'); laneFns.add(`declare i${N} @llvm.cttz.i${N}(i${N}, i1)`);
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, head = L('f.head'), no = L('f.no'), next = L('f.next'), yes = L('f.yes'), none = L('f.none'), more = t();
      const wide = same.map((k, n) => { const v = `<${N} x ${TY[k]}>`; return ins(`shufflevector ${v} ${ins(`insertelement ${v} poison, ${TY[k]} %s${n}, i64 0`)}, ${v} poison, <${N} x i32> zeroinitializer`); });
      const end = ins(`sub i64 %n, ${N}`); emit(`br label %first`); label('first'); emit(`br label %${head}`); label(head); const at = ins(`phi i64 [ 0, %first ], [ ${more}, %${next} ]`);
      const read = (l, far, type) => { const q = elt(t()); emit(`${q} = getelementptr ${type}, ptr %l${l}, i64 ${far ? ins(`add i64 ${at}, ${far}`) : at}`); return ins(`load <${N} x ${type}>, ptr ${q}, align ${bits ? 1 : 8}`); };
      const value = ([o, ...x], type) => {
        const v = `<${N} x ${type}>`; if (o === 'el') return read(x[0], x[1], type); if (o === 'same') return wide[x[0]];
        const [a, b] = x.map((y) => value(y, type)); if (o === 'neg') return ins(`fneg ${v} ${a}`);
        if (o === 'abs' || o === 'sqrt') { const f = `@llvm.${o === 'abs' ? 'fabs' : 'sqrt'}.v${N}f64`; laneFns.add(`declare ${v} ${f}(${v})`); return ins(`call ${v} ${f}(${v} ${a})`); }
        return ins(`${{ '+': 'fadd', '-': 'fsub', '*': 'fmul', '/': 'fdiv' }[o]} ${v} ${a}, ${b}`);
      };
      const bool = `<${N} x i1>`, all = `<${Array(N).fill('i1 true').join(', ')}>`, OP = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '==': 'eq', '!=': 'ne' };
      const test = ([o, ...x]) => {
        if (o === 'bit') return ins(`icmp ne <${N} x i8> ${read(...x, 'i8')}, zeroinitializer`); if (o === 'flag') return wide[x[0]];
        if (OP[o]) { const f = x[0] === 'float', type = TY[x[0]], c = OP[o]; return ins(`${f ? `fcmp ${c === 'ne' ? 'u' : 'o'}${c}` : `icmp ${c === 'eq' || c === 'ne' ? '' : 's'}${c}`} <${N} x ${type}> ${value(x[1], type)}, ${value(x[2], type)}`); }
        const [a, b] = x.map(test); return ins(`${{ '!': 'xor', '^': 'xor', '&&': 'and', '||': 'or' }[o]} ${bool} ${a}, ${o === '!' ? all : b}`);
      };
      const found = ins(`bitcast ${bool} ${test(ask)} to i${N}`); emit(`br i1 ${ins(`icmp eq i${N} ${found}, 0`)}, label %${no}, label %${yes}`);
      label(no); emit(`br i1 ${ins(`icmp ult i64 ${at}, ${end}`)}, label %${next}, label %${none}`);
      label(next); emit(`${more} = call i64 @llvm.umin.i64(i64 ${ins(`add i64 ${at}, ${N}`)}, i64 ${end})`); emit(`br label %${head}`);
      label(yes); emit(`ret i64 ${ins(`add i64 ${at}, ${ins(`zext i${N} ${ins(`call i${N} @llvm.cttz.i${N}(i${N} ${found}, i1 true)`)} to i64`)}`)}`);
      label(none); emit('ret i64 %n');
      const params = [...Array.from({ length: lists }, (_, k) => `ptr nonnull readonly %l${k}`), ...same.map((k, n) => `${TY[k]} ${k === 'bool' ? 'zeroext ' : ''}%s${n}`), 'i64 %n'];
      fns.push([`define internal i64 ${name}(${params.join(', ')}) noinline {`, 'entry:', ...F.entry, ...F.body, '}'].join('\n'));
      F = saved; return name;
    }

    // At the start of a round: pass over rounds that would do nothing (see planSkip). If the next eight all would,
    // back to `head`; otherwise on with the first that does something. `p` holds the counter.
    function skipAhead({ read, not, limit }, p, value, head) {
      if (packed(read.obj)) { const go = L('skip.go'); skipBits(read.obj, not, p, [{ last: limit.last, v: value(limit.e) }], go, head, go); label(go); return; }
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, go = L('skip.go'), look = L('skip.look'), all = L('skip.all'), some = L('skip.some');
      const arr = expr(read.obj).v, i = ins(`load i64, ptr ${p}`), l = ins(`sub i64 ${alen(arr)}, 7`), room = ins(`select i1 ${ins(`icmp sgt i64 ${l}, 0`)}, i64 ${l}, i64 0`);
      laneFns.add('declare i64 @llvm.ssub.sat.i64(i64, i64)'); laneFns.add('declare i64 @llvm.cttz.i64(i64, i1)');
      const top = ins(`call i64 @llvm.ssub.sat.i64(i64 ${value(limit.e)}, i64 ${limit.last ? 6 : 7})`);
      emit(`br i1 ${ins(`and i1 ${ins(`icmp ult i64 ${i}, ${room}`)}, ${ins(`icmp slt i64 ${i}, ${top}`)}`)}, label %${look}, label %${go}`); label(look);
      const q = scoped(elt(t()), read.obj); emit(`${q} = getelementptr i8, ptr ${adata(arr)}, i64 ${i}`);
      let x = ins(`load i64, ptr ${q}, align 1`); if (not) x = ins(`xor i64 ${x}, 72340172838076673`);      // 0x0101010101010101: a bool is a byte, 0 or 1
      emit(`br i1 ${ins(`icmp eq i64 ${x}, 0`)}, label %${all}, label %${some}`);
      label(all); emit(`store i64 ${ins(`add i64 ${i}, 8`)}, ptr ${p}`); emit(`br label %${head}`);
      label(some); emit(`store i64 ${ins(`add i64 ${i}, ${ins(`lshr i64 ${ins(`call i64 @llvm.cttz.i64(i64 ${x}, i1 true)`)}, 3`)}`)}, ptr ${p}`); emit(`br label %${go}`);
      label(go);
    }

    // The same in a packed list, for what's left of the word of 64 flags that the counter is at. If none of them is on
    // (or off, with `not`): on to the next word, and `none`. Otherwise to the first that is, and `some`. Too close to the
    // end of the list or to a limit for a whole word: `rest`, with the counter as it was.
    function skipBits(obj, not, p, limits, rest, none, some) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, look = L('bits.look'), all = L('bits.all'), found = L('bits.some');
      const arr = expr(obj).v, i = ins(`load i64, ptr ${p}`), far = ins(`or i64 ${i}, 63`); laneFns.add('declare i64 @llvm.cttz.i64(i64, i1)');
      let ok = ins(`icmp ult i64 ${far}, ${bitLen(obj.rec)}`); for (const { v, last } of limits) ok = ins(`and i1 ${ok}, ${ins(`icmp ${last ? 'sle' : 'slt'} i64 ${far}, ${v}`)}`);
      emit(`br i1 ${ok}, label %${look}, label %${rest}`); label(look);
      const q = scoped(elt(t()), obj); emit(`${q} = getelementptr i64, ptr ${adata(arr)}, i64 ${ins(`lshr i64 ${i}, 6`)}`);
      let x = ins(`load i64, ptr ${q}`); if (not) x = ins(`xor i64 ${x}, -1`); x = ins(`lshr i64 ${x}, ${ins(`and i64 ${i}, 63`)}`);
      emit(`br i1 ${ins(`icmp eq i64 ${x}, 0`)}, label %${all}, label %${found}`);
      label(all); emit(`store i64 ${ins(`add i64 ${far}, 1`)}, ptr ${p}`); emit(`br label %${none}`);
      label(found); emit(`store i64 ${ins(`add i64 ${i}, ${ins(`call i64 @llvm.cttz.i64(i64 ${x}, i1 true)`)}`)}, ptr ${p}`); emit(`br label %${some}`);
    }
    // A loop that switches every so-manieth flag of a packed list (see planFill): all but the last of them by the runtime,
    // which goes a word or eight flags at a time. The loop as written starts at that last one (switching it once more
    // changes nothing), and so does what comes after it: working out the next place, or stopping because it isn't in the list.
    function fillAhead({ rec, obj, on, step, limit }) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, p = slot(rec, 'i64'), some = L('fill.some'), go = L('fill.go'), end = L('fill.end');
      const j = ins(`load i64, ptr ${p}`), lim = expr(limit.e).v, len = bitLen(obj.rec); laneFns.add('declare i64 @llvm.smin.i64(i64, i64)');
      const top = limit.last ? ins(`add i64 ${ins(`call i64 @llvm.smin.i64(i64 ${lim}, i64 ${ins(`sub i64 ${len}, 1`)})`)}, 1`) : ins(`call i64 @llvm.smin.i64(i64 ${lim}, i64 ${len})`);
      emit(`br i1 ${ins(`and i1 ${ins(`icmp sge i64 ${j}, 0`)}, ${ins(`icmp slt i64 ${j}, ${top}`)}`)}, label %${some}, label %${end}`); label(some);     // the first round happens: its step is worked out
      const s = expr(step).v, near = ins(`icmp ult i64 ${ins(`sub i64 ${s}, 1`)}, ${2 ** 40}`);
      emit(`br i1 ${ins(`and i1 ${near}, ${ins(`icmp slt i64 ${ins(`add i64 ${j}, ${ins(`mul i64 ${s}, ${V.FILL_LEAST}`)}`)}, ${top}`)}`)}, label %${go}, label %${end}`); label(go);
      emit(`store i64 ${call('i64', '@sprout_bits_fill', `ptr ${adata(expr(obj).v)}, i64 ${j}, i64 ${top}, i64 ${s}, i1 zeroext ${on}`)}, ptr ${p}`); emit(`br label %${end}`); label(end);
    }

    // A loop that looks for a place in a list, several places at a time (see planScan). Goes to the end
    // with the answer, or falls through to the loop as written when there are too few places left, or when the searches
    // here keep stopping at the same place. Returns what to emit after
    // that loop: it remembers where this search stopped.
    let scans = 0;
    function scanAhead({ rec, up, read, at, op, by, flip, not, limits }) {
      if (packed(read.obj)) {          // (upwards, at the counter itself: `quick` in planPacked)
        const head = L('scan.head'), rest = L('scan.rest'), done = L('scan.end'); emit(`br label %${head}`); label(head);
        skipBits(read.obj, !not, slot(rec, 'i64'), limits.map(({ e, last }) => ({ last, v: expr(e).v })), rest, head, done); label(rest);
        return () => { emit(`br label %${done}`); label(done); };
      }
      const N = V.SCAN, p = slot(rec, 'i64'), elt0 = ty(read.ty, read), bools = boolArr(read.obj.ty), cell = bools ? 'i8' : 'i64', id = scans++;
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, add = (a, b) => (b ? ins(`add i64 ${a}, ${b}`) : a);
      const past = `@sprout_.scan${id}`, seen = alloca('i16');       // where the last eight stopped (see SCAN_MIXED)
      globals.push(`${past} = internal global i16 ${V.SCAN_MIXED}`); laneFns.add('declare i16 @llvm.fshl.i16(i16, i16, i16)');
      const from = ins(`load i64, ptr ${p}`), was = ins(`load i16, ptr ${past}`); emit(`store i16 ${was}, ptr ${seen}`);
      const go = L('scan.go'), head = L('scan.head'), look = L('scan.look'), on = L('scan.on'), wide = L('scan.wide'), all = L('scan.all'), none = L('scan.none'), found = L('scan.found'), rest = L('scan.rest'), done = L('scan.end');
      emit(`br i1 ${ins(`icmp eq i16 ${ins(`call i16 @llvm.fshl.i16(i16 ${was}, i16 ${was}, i16 2)`)}, ${was}`)}, label %${rest}, label %${go}`); label(go);
      const arr = expr(read.obj).v, data = adata(arr), l0 = ins(`sub i64 ${alen(arr)}, ${N - 1}`), room = ins(`select i1 ${ins(`icmp sgt i64 ${l0}, 0`)}, i64 ${l0}, i64 0`), same = by && expr(by).v;
      const sat = up ? 'ssub' : 'sadd'; if (limits.length) laneFns.add(`declare i64 @llvm.${sat}.sat.i64(i64, i64)`);
      const tops = limits.map(({ e, last: may }) => ins(`call i64 @llvm.${sat}.sat.i64(i64 ${expr(e).v}, i64 ${N - 1 - (may ? 1 : 0)})`));
      const low = (i) => add(i, up ? at : at - (N - 1));                              // the lowest of the N places
      const fits = (i) => { let ok = ins(`icmp ult i64 ${low(i)}, ${room}`); for (const x of tops) ok = ins(`and i1 ${ok}, ${ins(`icmp ${up ? 'slt' : 'sgt'} i64 ${i}, ${x}`)}`); return ok; };
      const holds = (q, n) => {        // the test on the element at q, or on n of them
        const vt = (x) => (n ? `<${n} x ${x}>` : x), f = elt0 === 'double', ld = ins(`load ${vt(bools ? 'i8' : elt0)}, ptr ${q}, align ${bools ? 1 : 8}`);
        let v = bools ? ins(`icmp ne ${vt('i8')} ${ld}, ${n ? 'zeroinitializer' : 0}`) : ld;
        if (op) {
          let w = same; if (n) { const one = ins(`insertelement ${vt(elt0)} poison, ${elt0} ${same}, i32 0`); w = ins(`shufflevector ${vt(elt0)} ${one}, ${vt(elt0)} poison, <${n} x i32> zeroinitializer`); }
          const o = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '==': 'eq', '!=': 'ne' }[op], c = f ? `fcmp ${o === 'ne' ? 'u' : 'o'}${o}` : `icmp ${o === 'eq' || o === 'ne' ? '' : 's'}${o}`;
          v = ins(`${c} ${vt(elt0)} ${flip ? w : v}, ${flip ? v : w}`);
        }
        return not ? ins(`xor ${vt('i1')} ${v}, ${n ? `<${Array(n).fill('i1 true').join(', ')}>` : 'true'}`) : v;
      };
      const place = (i) => { const q = scoped(elt(t()), read.obj); emit(`${q} = getelementptr ${cell}, ptr ${data}, i64 ${i}`); return q; };
      emit(`br label %${head}`); label(head);
      const i = ins(`load i64, ptr ${p}`); emit(`br i1 ${fits(i)}, label %${look}, label %${rest}`); label(look);
      const lo = low(i); let stops = null;
      for (let k = 0; k < N; k++) {
        const z = ins(`zext i1 ${ins(`xor i1 ${holds(place(add(lo, up ? k : N - 1 - k)))}, true`)} to i32`);
        stops = k ? ins(`or i32 ${stops}, ${ins(`shl i32 ${z}, ${k}`)}`) : z;
      }
      emit(`br i1 ${ins(`icmp eq i32 ${stops}, 0`)}, label %${on}, label %${found}`);
      // a long search: 2 N places at a time, asking only whether it stops among them
      label(on); emit(`store i16 ${V.SCAN_MIXED}, ptr ${seen}`); emit(`store i64 ${add(i, up ? N : -N)}, ptr ${p}`); emit(`br label %${wide}`); label(wide);
      const j = ins(`load i64, ptr ${p}`), far = add(j, up ? N : -N); emit(`br i1 ${fits(far)}, label %${all}, label %${head}`); label(all);
      const bits = ins(`bitcast <${2 * N} x i1> ${holds(place(up ? low(j) : low(far)), 2 * N)} to i${2 * N}`);
      emit(`br i1 ${ins(`icmp eq i${2 * N} ${bits}, -1`)}, label %${none}, label %${head}`);
      label(none); emit(`store i64 ${add(j, up ? 2 * N : -2 * N)}, ptr ${p}`); emit(`br label %${wide}`);
      label(found); laneFns.add('declare i32 @llvm.cttz.i32(i32, i1)');
      const n = ins(`zext i32 ${ins(`call i32 @llvm.cttz.i32(i32 ${stops}, i1 true)`)} to i64`);
      emit(`store i64 ${ins(`${up ? 'add' : 'sub'} i64 ${i}, ${n}`)}, ptr ${p}`);
      const note = (w, k) => emit(`store i16 ${ins(`or i16 ${ins(`shl i16 ${w}, 2`)}, ${ins(`trunc i64 ${k} to i16`)}`)}, ptr ${past}`);
      note(ins(`load i16, ptr ${seen}`), n); emit(`br label %${done}`);
      label(rest);
      return () => {
        const to = ins(`load i64, ptr ${p}`), steps = ins(up ? `sub i64 ${to}, ${from}` : `sub i64 ${from}, ${to}`), near = ins(`icmp ult i64 ${steps}, ${N}`);
        note(ins(`select i1 ${near}, i16 ${was}, i16 ${V.SCAN_MIXED}`), ins(`and i64 ${steps}, ${N - 1}`)); emit(`br label %${done}`); label(done);
      };
    }

    // Quicksort's inner loop, 64 places at a time (see planSplit). Before the loop as written, which does the rest.
    function splitAhead({ i, j, obj, ty: et, left, right, by, early, limits }) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, pi = slot(i, 'i64'), pj = slot(j, 'i64'), type = ty(et, obj), may = L('split.may'), undo = L('split.undo'), keep = L('split.keep'), go = L('split.go'), done = L('split.end');
      const arr = expr(obj).v, len = alen(arr), p = expr(by).v, a = ins(`load i64, ptr ${pi}`), b = ins(`load i64, ptr ${pj}`), lo = early ? ins(`add i64 ${a}, 1`) : a, hi = early ? ins(`sub i64 ${b}, 1`) : b;
      let ok = ins(`icmp ult i64 ${lo}, ${len}`); const and = (c) => { ok = ins(`and i1 ${ok}, ${c}`); };
      and(ins(`icmp ult i64 ${hi}, ${len}`)); and(ins(`icmp sge i64 ${ins(`sub i64 ${hi}, ${lo}`)}, ${V.SPLIT_LEAST - 1}`));
      for (const { e, last, up } of limits) and(ins(`icmp ${up ? 'sle' : 'sge'} i64 ${last ? ins(up ? `sub i64 ${hi}, 1` : `add i64 ${lo}, 1`) : up ? hi : lo}, ${expr(e).v}`));
      emit(`br i1 ${ok}, label %${may}, label %${done}`); label(may);
      // writes that may have to be undone: remember the whole list first, if this is a good part of it
      const inside = ins(`icmp ne i64 ${ins(depth())}, 0`), older = ins(`icmp slt i64 ${field(arr, '%VAF', 5, 'i64')}, ${ins('load i64, ptr @sprout_tx_inner')}`);
      emit(`br i1 ${ins(`and i1 ${inside}, ${older}`)}, label %${undo}, label %${go}, !prof !910`); label(undo);
      emit(`br i1 ${ins(`icmp sge i64 ${ins(`shl i64 ${ins(`sub i64 ${hi}, ${lo}`)}, 2`)}, ${len}`)}, label %${keep}, label %${done}`); label(keep);
      call('void', '@sprout_arr_whole', `ptr ${arr}`); emit(`br label %${go}`); label(go);
      const r = ins(`call { i64, i64 } ${splitter(type, left, right)}(ptr ${adata(arr)}, i64 ${lo}, i64 ${hi}, ${type} ${p})`), x = ins(`extractvalue { i64, i64 } ${r}, 0`), y = ins(`extractvalue { i64, i64 } ${r}, 1`);
      emit(`store i64 ${early ? ins(`sub i64 ${x}, 1`) : x}, ptr ${pi}`); emit(`store i64 ${early ? ins(`add i64 ${y}, 1`) : y}, ptr ${pj}`); emit(`br label %${done}`); label(done);
    }
    // The function that does it: (list's elements, i, j, p) -> where i and j are then. At least SPLIT_LEAST places from i to j, all in the list.
    const splitters = new Map();
    function splitter(type, left, right) {
      const key = type + left + right; if (splitters.has(key)) return splitters.get(key);
      const name = `@sprout_.split${splitters.size}`, saved = F; splitters.set(key, name);
      laneFns.add('declare i64 @llvm.cttz.i64(i64, i1)'); laneFns.add('declare i64 @llvm.ctlz.i64(i64, i1)');
      F = newF('{ i64, i64 }', false);
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, add = (a, b) => ins(`add i64 ${a}, ${b}`), sub = (a, b) => ins(`sub i64 ${a}, ${b}`), and = (a, b) => ins(`and i64 ${a}, ${b}`), is = (o, a, b) => ins(`icmp ${o} i64 ${a}, ${b}`), pick = (c, a, b) => ins(`select i1 ${c}, i64 ${a}, i64 ${b}`);
      const cell = (init) => { const s = alloca('i64'); if (init !== undefined) emit(`store i64 ${init}, ptr ${s}`); return { get v() { return ins(`load i64, ptr ${s}`); }, set v(x) { emit(`store i64 ${x}, ptr ${s}`); } }; };
      const jump = (c, a, b) => emit(`br i1 ${c}, label %${a}, label %${b}`), to = (l) => emit(`br label %${l}`), at = (x) => { const q = elt(t()); emit(`${q} = getelementptr ${type}, ptr %data, i64 ${x}`); return q; };
      const first = (b) => ins(`call i64 @llvm.cttz.i64(i64 ${b}, i1 true)`), last = (b) => ins(`xor i64 ${ins(`call i64 @llvm.ctlz.i64(i64 ${b}, i1 true)`)}, 63`);
      const vt = `<8 x ${type}>`, P = ins(`shufflevector ${vt} ${ins(`insertelement ${vt} poison, ${type} %p, i64 0`)}, ${vt} poison, <8 x i32> zeroinitializer`);
      const OP = type === 'double' ? { '<': 'fcmp olt', '<=': 'fcmp ole', '>': 'fcmp ogt', '>=': 'fcmp oge' } : { '<': 'icmp slt', '<=': 'icmp sle', '>': 'icmp sgt', '>=': 'icmp sge' };
      // one bit for each of the 8 places at x that lets the search go on
      const load = (x) => { const q = elt(t()); emit(`${q} = getelementptr ${type}, ptr %data, i64 ${x}`); return ins(`load ${vt}, ptr ${q}, align 8`); };
      const eight = (v, o) => ins(`zext i8 ${ins(`bitcast <8 x i1> ${ins(`${OP[o]} ${vt} ${v}, ${P}`)} to i8`)} to i64`);
      const stops = (x, o) => { let m = null; for (let k = 0; k < 64; k += 8) { const b = eight(load(k ? add(x, k) : x), o), s = k ? ins(`shl i64 ${b}, ${k}`) : b; m = m ? ins(`or i64 ${m}, ${s}`) : s; } return ins(`xor i64 ${m}, -1`); };
      const i = cell('%i'), j = cell('%j'), l0 = cell('0'), r0 = cell('0'), bl = cell('0'), br = cell('0');         // i..j: not looked at yet; l0 and r0: where the bits bl and br start
      const swap = () => { const l = bl.v, r = br.v, h = last(r), u = add(l0.v, first(l)), v = add(r0.v, h), pu = at(u), pv = at(v), x = ins(`load ${type}, ptr ${pu}`), y = ins(`load ${type}, ptr ${pv}`); emit(`store ${type} ${y}, ptr ${pu}`); emit(`store ${type} ${x}, ptr ${pv}`); bl.v = and(l, sub(l, 1)); br.v = ins(`xor i64 ${r}, ${ins(`shl i64 1, ${h}`)}`); return { u, v }; };
      const any = () => is('ne', ins(`call i64 @llvm.umin.i64(i64 ${bl.v}, i64 ${br.v})`), 0); laneFns.add('declare i64 @llvm.umin.i64(i64, i64)');
      const [big, one, takeL, haveL, two, takeR, haveR, pair, small, few, many, more, tail, look, swapT, met, sure, none, out] = ['big', 'one', 'takeL', 'haveL', 'two', 'takeR', 'haveR', 'pair', 'small', 'few', 'many', 'more', 'tail', 'look', 'swap', 'met', 'sure', 'none', 'out'].map((x) => L('s.' + x));
      const left_ = () => add(sub(j.v, i.v), 1);                              // how many haven't been looked at
      jump(is('sgt', sub('%j', '%i'), 63), big, small);
      // Blocks of 64 from both ends, or what's left of the middle for the side that has run out. (Those reads reach
      // back into places the other side has looked at already, and leave them out.)
      label(big); jump(is('eq', bl.v, 0), one, haveL);
      label(one); { const m = left_(), c = ins(`or i1 ${is('sgt', m, 63)}, ${ins(`and i1 ${is('ne', br.v, 0)}, ${is('ne', m, 0)}`)}`); jump(c, takeL, small); }
      label(takeL); { const m = left_(), n = pick(is('sgt', m, 63), '64', m), x = i.v; l0.v = x; bl.v = and(stops(x, left), ins(`lshr i64 -1, ${sub(64, n)}`)); i.v = add(x, n); to(haveL); }
      label(haveL); jump(is('eq', br.v, 0), two, pair);
      label(two); { const m = left_(), c = ins(`or i1 ${is('sgt', m, 63)}, ${ins(`and i1 ${is('ne', bl.v, 0)}, ${is('ne', m, 0)}`)}`); jump(c, takeR, small); }
      label(takeR); { const m = left_(), n = pick(is('sgt', m, 63), '64', m), x = sub(j.v, 63); r0.v = x; br.v = and(stops(x, right), ins(`shl i64 -1, ${sub(64, n)}`)); j.v = sub(j.v, n); to(haveR); }
      label(haveR); jump(any(), pair, big);
      label(pair); { const c = any(), y = L('s.swap2'); jump(c, y, big); label(y); swap(); to(pair); }
      // At most 64 are left that could still stop a search: look at them from both sides.
      label(small); { const l = bl.v, r = br.v, lo = pick(is('eq', l, 0), i.v, add(l0.v, first(ins(`or i64 ${l}, ${ins('shl i64 1, 63')}`)))), hi = pick(is('eq', r, 0), j.v, add(r0.v, last(ins(`or i64 ${r}, 1`)))); i.v = lo; j.v = hi; }
      const m = left_(), k = cell('0'); jump(is('sgt', m, 8), many, few);
      label(few); { const x = pick(is('sgt', add(i.v, 7), '%j'), sub('%j', 7), i.v), v = load(x), off = sub(i.v, x), mask = ins(`shl i64 ${ins(`lshr i64 255, ${pick(is('sgt', m, 0), sub(8, m), '8')}`)}, ${off}`); l0.v = x; bl.v = and(ins(`xor i64 ${eight(v, left)}, 255`), mask); br.v = and(ins(`xor i64 ${eight(v, right)}, 255`), mask); to(tail); }
      label(many); l0.v = i.v; bl.v = 0; br.v = 0; const end = sub(m, 8); to(more);
      label(more); { const x = k.v, v = load(add(l0.v, x)); bl.v = ins(`or i64 ${bl.v}, ${ins(`shl i64 ${ins(`xor i64 ${eight(v, left)}, 255`)}, ${x}`)}`); br.v = ins(`or i64 ${br.v}, ${ins(`shl i64 ${ins(`xor i64 ${eight(v, right)}, 255`)}, ${x}`)}`); const y = add(x, 8); k.v = pick(is('sgt', y, end), end, y); jump(is('eq', x, end), tail, more); }
      label(tail); r0.v = l0.v; to(look);
      label(look); { const y = L('s.near'); jump(any(), y, met); label(y); jump(is('slt', first(bl.v), last(br.v)), swapT, met); }
      label(swapT); { const { u, v } = swap(); i.v = add(u, 1); j.v = sub(v, 1); to(look); }
      // Where both searches would stop now. A place one of them has passed stops the other, and so does one that was swapped.
      label(met); { const l = bl.v, r = br.v, c = ins(`or i1 ${is('ne', l, 0)}, ${is('slt', j.v, '%j')}`), d = ins(`or i1 ${is('ne', r, 0)}, ${is('sgt', i.v, '%i')}`); jump(ins(`and i1 ${c}, ${d}`), sure, none); }
      label(sure); {
        const l = bl.v, r = br.v, u = add(j.v, 1), v = sub(i.v, 1), a = pick(is('eq', l, 0), u, add(l0.v, first(ins(`or i64 ${l}, ${ins('shl i64 1, 63')}`)))), b = pick(is('eq', r, 0), v, add(l0.v, last(ins(`or i64 ${r}, 1`))));
        const x = pick(is('slt', a, u), a, u), y = pick(is('sgt', b, v), b, v); emit(`ret { i64, i64 } ${ins(`insertvalue { i64, i64 } ${ins(`insertvalue { i64, i64 } poison, i64 ${x}, 0`)}, i64 ${y}, 1`)}`);
      }
      label(none); emit(`ret { i64, i64 } ${ins(`insertvalue { i64, i64 } ${ins('insertvalue { i64, i64 } poison, i64 %i, 0')}, i64 %j, 1`)}`);
      fns.push([`define internal { i64, i64 } ${name}(ptr nonnull %data, i64 %i, i64 %j, ${type} %p) noinline {`, 'entry:', ...F.entry, ...F.body, '}'].join('\n'));
      F = saved; return name;
    }

    // ---- loops over small lists, in registers (see small.js) ----
    // If the lists are as long as they look, and different ones, this does all of the rounds; if not, the loop as written.
    let asWritten = false;
    function smallLoop(s) {
      if (asWritten || F.arenas.length) return false;
      const plain = (e) => e.kind === 'Num' || (e.kind === 'Ident' && !!e.rec) || (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op) && plain(e.l) && plain(e.r)) || (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'len' && e.args[0].kind === 'Ident');
      if (!plain(s.iter.lo) || !plain(s.iter.hi)) return false;
      const plan = V.planSmall(prog, s); if (!plan || plan.needs.some((rec) => rec.packed)) return false;
      const { nodes, cells, inputs, lists, ints, steady, used, before, state, steps, ends, roots, pairs } = plan;
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, type = pairs ? '<2 x double>' : 'double', slow = L('small.not'), pre = L('small.pre'), rounds = L('small.rounds'), out = L('small.out'), done = L('small.done');
      const at = new Map(lists.map((l) => [l.rec, ins(`load ptr, ptr ${slot(l.rec, 'ptr')}`)])), wrote = new Map(); roots.forEach((c) => { if (c.index !== undefined) wrote.set(c.rec, (wrote.get(c.rec) || 0) + 1); });
      let ok = 'true'; const and = (c) => { ok = ins(`and i1 ${ok}, ${c}`); };
      for (const [rec, x] of ints) and(ins(`icmp eq i64 ${ins(`load i64, ptr ${slot(rec, 'i64')}`)}, ${x}`));
      for (const l of lists) and(ins(`icmp ${l.exact === null ? 'sge' : 'eq'} i64 ${alen(at.get(l.rec))}, ${l.exact === null ? l.least : l.exact}`));
      lists.forEach((a, i) => lists.slice(i + 1).forEach((b) => { if (wrote.has(a.rec) || wrote.has(b.rec)) and(ins(`icmp ne ptr ${at.get(a.rec)}, ${at.get(b.rec)}`)); }));
      const go = L('small.go'), some = L('small.some'); emit(`br i1 ${ok}, label %${go}, label %${slow}`); label(go);
      const lo = expr(s.iter.lo).v, hi = expr(s.iter.hi).v; emit(`br i1 ${ins(`icmp slt i64 ${lo}, ${hi}`)}, label %${some}, label %${done}`); label(some);
      // writes that may have to be undone: remember the whole list first, if this is a good part of it
      if (wrote.size) {
        const inside = ins(`icmp ne i64 ${ins(depth())}, 0`), inner = ins('load i64, ptr @sprout_tx_inner');
        for (const [rec, n] of wrote) {
          const undo = L('small.undo'), keep = L('small.keep'), next = L('small.next'), a = at.get(rec), older = ins(`icmp slt i64 ${field(a, '%VAF', 5, 'i64')}, ${inner}`);
          emit(`br i1 ${ins(`and i1 ${inside}, ${older}`)}, label %${undo}, label %${next}, !prof !910`); label(undo);
          emit(`br i1 ${ins(`icmp sge i64 ${4 * n}, ${alen(a)}`)}, label %${keep}, label %${slow}`); label(keep); call('void', '@sprout_arr_whole', `ptr ${a}`); emit(`br label %${next}`); label(next);
        }
      }
      emit(`br label %${pre}`); label(pre);
      // before the loop: the numbers that stay the same, and what the cells start with
      const lit = (x) => (Object.is(x, -0) ? '-0.0' : Number.isFinite(x) ? fmtF(x) : '0x' + new BigUint64Array(new Float64Array([x]).buffer)[0].toString(16).padStart(16, '0').toUpperCase());
      const val = new Map(), data = new Map(lists.map((l) => [l.rec, adata(at.get(l.rec))])), place = (c) => (c.index === undefined ? slot(c.rec, 'double') : (() => { const q = elt(t()); emit(`${q} = getelementptr double, ptr ${data.get(c.rec)}, i64 ${c.index}`); return q; })());
      const start = new Set(state.flatMap((x) => x.cells).filter((i) => i >= 0).map((i) => cells[i].node)), OP = { '+': 'fadd', '-': 'fsub', '*': 'fmul', '/': 'fdiv' };
      const calc = (o, ty0, a, b) => {
        if (OP[o]) return ins(`${OP[o]} ${ty0} ${a}, ${b}`); if (o === 'neg') return ins(`fneg ${ty0} ${a}`);
        const f = ty0 === 'double' ? `@llvm.${o === 'sqrt' ? 'sqrt' : 'fabs'}.f64` : `@llvm.${o === 'sqrt' ? 'sqrt' : 'fabs'}.v2f64`; if (ty0 !== 'double') laneFns.add(`declare ${ty0} ${f}(${ty0})`); return ins(`call ${ty0} ${f}(${ty0} ${a})`);
      };
      nodes.forEach((x, n) => {
        if (!((used[n] && steady[n]) || start.has(n))) return;
        val.set(n, x.op === 'const' ? lit(x.v) : x.op === 'cell' ? ins(`load double, ptr ${place(cells[x.v])}`)
          : x.op === 'input' ? (inputs[x.v].type.k === 'int' ? ins(`sitofp i64 ${ins(`load i64, ptr ${slot(inputs[x.v], 'i64')}`)} to double`) : ins(`load double, ptr ${slot(inputs[x.v], 'double')}`)) : calc(x.op, 'double', val.get(x.a), val.get(x.b)));
      });
      const reg = new Map(), mix = (a, b, i, j) => ins(`shufflevector ${type} ${a}, ${type} ${b}, <2 x i32> <i32 ${i}, i32 ${j + 2}>`), one = (v) => ins(`insertelement ${type} poison, double ${v}, i64 0`), twice = (v) => { const a = one(v); return mix(a, a, 0, 0); };
      const fill = (a, b) => (!pairs ? val.get(a) : a === b ? twice(val.get(a)) : ins(`insertelement ${type} ${one(val.get(a))}, double ${val.get(b)}, i64 1`));
      before.forEach((x) => reg.set(x.r, fill(x.a, x.b))); const first = state.map((x) => { const [a, b] = x.cells; return fill(cells[a].node, cells[b < 0 ? a : b].node); });
      emit(`br label %${rounds}`); label(rounds);
      const iv = t(), next = t(), phis = F.body.length; state.forEach((x) => { reg.set(x.r, t()); }); emit(`${iv} = phi i64 [ ${lo}, %${pre} ], [ ${next}, %${rounds} ]`);
      for (const x of steps) {
        const a = reg.get(x.a), b = reg.get(x.b), half = (v) => ins(`extractelement ${type} ${v}, i64 0`);
        reg.set(x.r, x.op === 'mix' ? mix(a, b, x.i, x.j) : x.op === 'count' ? (pairs ? twice(ins(`sitofp i64 ${iv} to double`)) : ins(`sitofp i64 ${iv} to double`))
          : pairs && x.one && (x.op === 'sqrt' || x.op === '/') ? twice(calc(x.op, 'double', half(a), x.b === undefined ? null : half(b))) : calc(x.op, type, a, b));
      }
      F.body.splice(phis, 0, ...state.map((x, i) => `  ${reg.get(x.r)} = phi ${type} [ ${first[i]}, %${pre} ], [ ${reg.get(x.next)}, %${rounds} ]`));
      emit(`${next} = add nsw i64 ${iv}, 1`); emit(`br i1 ${ins(`icmp slt i64 ${next}, ${hi}`)}, label %${rounds}, label %${out}`); label(out);
      const kept = new Map(state.map((x) => [x.r, x.next]));      // (what a state register would hold in the next round)
      for (const { c, r, half } of ends) { const v = reg.get(kept.has(r) ? kept.get(r) : r); emit(`store double ${pairs ? ins(`extractelement ${type} ${v}, i64 ${half}`) : v}, ptr ${place(c)}`); }
      emit(`br label %${done}`); label(slow);
      asWritten = true; try { stmt(s); } finally { asWritten = false; }
      if (!F.term) emit(`br label %${done}`); label(done); return true;
    }
    // Emit a loop nest as a fast and a slow copy, if planFast finds a test for it.
    let ahead = null;                 // the loop whose first part is done already (see splitAhead)
    let tooFar = null;                // the loop that's being written for when the test of its first copy says no
    // Is there a loop in here that can do several rounds at once if it's known how far a variable goes up that counts what was found? Then that's a copy with a test of its own
    function climbing(s) {
      if (tooFar === s) return null; const seen = (p) => { if (!p) return 0; let n = 0; fast = p.dry(); try { V.laneWalk(p.s, (l) => { if (l.kind === 'For' && planAhead(l, true)) n++; }); } finally { fast = null; } return n; }, inside = (l) => { const r = []; (function look(n) { if (!n || typeof n !== 'object') return; if (n !== l && (n.kind === 'For' || n.kind === 'While')) { r.push(n); return; } for (const x of Array.isArray(n) ? n : n.kind === 'For' || n.kind === 'While' ? n.body.stmts : n.kind === 'ExprStmt' ? [n.expr] : n.kind === 'If' || n.kind === 'Try' ? [n.then, n.body, n.else] : n.kind === 'Block' ? n.stmts : []) look(x); })(l); return r; };
      const far = seen(planFast(s, true)); if (!far) return null; const without = (l) => { const p = planFast(l); return p ? seen(p) : inside(l).reduce((n, x) => n + Math.max(seen(planFast(x, true)), without(x)), 0); };
      return far > without(s) ? planFast(s, true) : null;
    }
    function checkedOnce(s) {
      if (fast || planned || F.arenas.length) return false;
      const far = climbing(s), plan = far || planFast(s); if (!plan) return false;
      const f = L('loop.fast'), g = L('loop.slow'), done = L('loop.done');
      const ok = plan.test(); emit(`br i1 ${ok}, label %${f}, label %${g}`);
      label(f); plan.start(); fast = plan.info; try { stmt(plan.s); } finally { fast = null; }
      if (!F.term) emit(`br label %${done}`);
      label(g); if (far) { const had = tooFar; tooFar = s; try { stmt(s); } finally { tooFar = had; } } else { planned = true; try { stmt(s); } finally { planned = false; } }
      if (!F.term) emit(`br label %${done}`);
      label(done); return true;
    }
    function stmt(s) {
      const n = F.live.length; stmtOf(s);
      const own = s.kind === 'Let' && cnt(s.rec.type) && !lent(s.rec) && F.live.length > n ? [F.live.pop()] : []; doneSince(n); F.live.push(...own);      // (what it declares comes last)
    }
    // Before a loop, the same is read once for the lists of which it only reads what's there (`xs[i] or 0.0`), if they stay the same ones and as long
    // as they are: LLVM would look up where the elements are every time. (For other lists it does well by itself, and has more registers left.)
    const begun = new Set();
    function headsFor(s) {
      const used = new Map(), not = new Set(), had = []; let resized = null, given;
      V.laneWalk(s, (n) => {
        for (const r of [n.kind === 'Ident' ? null : n.rec, ...(n.recs || [])]) if (r) not.add(r); if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) if (r) not.add(r);
        if (n.kind === 'Assign' && n.target.kind === 'Ident') not.add(n.target.rec); if (n.kind === 'Or' && plainIndex(n.l) && !there(n.l.idx)) used.set(n.l.obj.rec, n.l.obj);
      });
      for (const [r, n] of used) {
        if (not.has(r) || F.heads.has(r)) continue; if (r.global && r.mut) { if (given === undefined) given = V.givenByCalls(s); if (!given || given.has(r)) continue; }
        if (resized === null) resized = V.resizes(s); if (resized) break; const a = expr(n).v; F.heads.set(r, { len: alen(a), data: adata(a) }); had.push(r);
      }
      return had;
    }
    function stmtOf(s) {
      if ((s.kind === 'For' || s.kind === 'While') && !quick && !begun.has(s)) { begun.add(s); const had = headsFor(s); try { return stmtOf(s); } finally { begun.delete(s); for (const r of had) F.heads.delete(r); } }
      switch (s.kind) {
        case 'Fn': case 'Extern': case 'Struct': case 'Enum': return;
        case 'Import': {
          const m = s.module; if (m.nativeEmitted) return; m.nativeEmitted = true;
          for (const x of m.body) if (x.kind !== 'Fn') stmt(x);
          return;
        }
        case 'Let': {
          if (s.rec.packed) {
            const [n, v] = s.value.args.map((a) => expr(a)), ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
            const len = ins(`select i1 ${ins(`icmp sgt i64 ${n.v}, 0`)}, i64 ${n.v}, i64 0`), words = ins(`lshr i64 ${ins(`add i64 ${len}, 63`)}, 6`);
            s.rec.arenaLevel = F.arenas.length; setSlot(slot(s.rec, 'ptr'), { v: call('ptr', '@sprout_arr_fill_w', `i64 ${words}, i64 ${ins(`sext i1 ${v.v} to i64`)}, i64 8`), own: true }, s.rec.type);
            emit(`store i64 ${len}, ptr ${bitLenAt(s.rec)}`); declared(s.rec, slot(s.rec, 'ptr')); return;
          }
          const type = ty(s.rec.type, s); const x = lent(s.rec) ? expr(s.value) : storable(s.value); s.rec.arenaLevel = F.arenas.length;
          if (cnt(s.rec.type) && !lent(s.rec)) { setSlot(slot(s.rec, type), x, s.rec.type); declared(s.rec, slot(s.rec, type)); return; }
          emit(`store ${type} ${conv(x.v, x.t, type, s)}, ptr ${slot(s.rec, type)}`); return;
        }
        case 'Assign': return assign(s);
        case 'Return': {
          if (!s.value) { for (let i = 0; i < F.region; i++) txOk(); leaveArenas(0); retVia(null); return; }
          const x = cpRet(s.value, exprRaw(s.value)); let v = conv(x.v, x.t, F.ret, s);
          if (cnt(F.retType) && F.arenas.length) v = keepV(v, F.retType, x.own).v;   // the value outlives this function's arenas
          else if (cnt(F.retType) && !x.own) retainV(v, F.retType);   // hold it while the regions commit
          for (let i = 0; i < F.region; i++) txOk();
          leaveArenas(0);
          retVia({ v, own: true }, F.retType); return;
        }
        case 'Fail': failHere(s); return;
        case 'Assert': if (s.of) checkClause(s.clause, 'requires', s.of); else checkClause(s.clause, 'assert'); return;
        case 'Break': case 'Continue': {
          const lp = F.loops[F.loops.length - 1];
          for (let i = lp.region; i < F.region; i++) txOk();
          letGoOf(F.live.slice(lp.live)); leaveArenas(lp.arenas);
          emit(`br label %${s.kind === 'Break' ? lp.end : lp.next}`); return;
        }
        case 'While': {
          const split = ahead !== s && V.planSplit(s);
          if (split) { splitAhead(split); const had = ahead; ahead = s; try { stmt(s); } finally { ahead = had; } return; }
          if (checkedOnce(s)) return;
          const fill = V.planFill(s); if (fill && packed(fill.obj)) fillAhead(fill);
          const head = L('while.head'), body = L('while.body'), end = L('while.end');
          const dec = (s.decreases || []).find(x => !x.proven), prev = dec && alloca('i64'), has = dec && alloca('i1');
          if (dec) emit(`store i1 0, ptr ${has}`);   // each time the loop is entered, not once per call
          const stuck = stuckCheck(s), scan = !ahead && V.planScan(s);      // (few places are left after splitAhead)
          const skip = V.planSkip(s), find = V.planFind(s), every = V.planEvery(s), counts = !find && !every && !skip && !scan && !fill && !quick && V.asFor(s), plain = counts && planStretch(counts.s);
          let far = null; if (plain) {           // while.more: the loop as written has done what it had to. A round is left if the condition still holds
            const v = slot(counts.s.rec, 'i64'), h = alloca('i64'), lim = alloca('i64'), more = L('while.more'), again = L('stretch.again'); let b = expr(counts.s.iter.hi).v; const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
            if (counts.last) b = ins(`add i64 ${b}, 1`);
            emit(`store i64 ${b}, ptr ${h}`); stretches(counts.s, v, h, lim, plain, (i) => emit(`store i64 ${i}, ptr ${slot(counts.s.rec, 'i64')}`), again, more);
            emit(`br label %${body}`); label(more); const n = F.live.length, c = expr(s.cond); doneSince(n, true); emit(`br i1 ${c.v}, label %${again}, label %${end}`); far = { v, lim, more }; F.term = true;
          }
          const after = scan && scanAhead(scan), more = find && L('while.more'), top = find && expr(find.limit.e).v, last = find && find.limit.last, lim = find && findStart(slot(find.rec, 'i64'), top, last);
          if (!far) emit(`br label %${head}`); label(head);
          for (const iv of s.invariants || []) checkClause(iv, 'invariant');
          if (far) { const a = t(), b = t(), c = t(); emit(`${a} = load i64, ptr ${far.v}`); emit(`${b} = load i64, ptr ${far.lim}`); emit(`${c} = icmp slt i64 ${a}, ${b}`); emit(`br i1 ${c}, label %${body}, label %${far.more}`); }
          else if (find) { const a = t(), b = t(), c = t(); emit(`${a} = load i64, ptr ${slot(find.rec, 'i64')}`); emit(`${b} = load i64, ptr ${lim}`); emit(`${c} = icmp ${last ? 'sle' : 'slt'} i64 ${a}, ${b}`); emit(`br i1 ${c}, label %${body}, label %${more}`); findMore(find, slot(find.rec, 'i64'), lim, top, last, null, more, head, end); }
          else { const n = F.live.length, c = expr(s.cond); doneSince(n, true); emit(`br i1 ${c.v}, label %${body}, label %${end}`); }
          label(body);
          if (dec) decreasesCheck(dec, prev, has);
          if (stuck) stuck();
          if (skip && !find) skipAhead(skip, slot(skip.rec, 'i64'), (x) => expr(x).v, head);
          F.loops.push({ end, next: head, region: F.region, arenas: F.arenas.length, live: F.live.length });
          if (every) { const step = L('every.step'); everyAhead(every, step); block(every.body); if (!F.term) emit(`br label %${step}`); label(step); stmt(every.step); } else block(s.body);
          F.loops.pop(); if (!F.term) emit(`br label %${head}`); label(end); if (after) after(); return;
        }
        case 'For': {
          const range = s.iter.kind === 'Range';
          if (range && !s.edge && (smallLoop(s) || checkedOnce(s))) return;
          if (!range && !s.byRef && splits(s.iter)) return forSplit(s);
          const iter = range ? null : expr(s.iter);
          if (iter && cnt(s.iter.ty) && s.iter.ty.k !== 'str') { const hold = countedSlot(s.iter.ty); call('void', '@sprout_set', `ptr ${hold}, ptr ${iter.v}, i8 ${cc(s.iter.ty)}, i1 0`); }   // the loop keeps it alive
          const ik = range ? 'range' : s.iter.ty.k;
          if (!range && ik === 'str') return forStr(s, iter);
          if (!range && ik === 'map') return forMap(s, iter);
          if (!range && ik !== 'bytes' && ik !== 'arr') no(`looping over ${V.showType(s.iter.ty)} isn't native yet`, s);
          const iv = alloca('i64'), hi = alloca('i64');
          if (range) { const lo = expr(s.iter.lo), h = expr(s.iter.hi); emit(`store i64 ${lo.v}, ptr ${iv}`); emit(`store i64 ${h.v}, ptr ${hi}`); }
          else { emit(`store i64 0, ptr ${iv}`); emit(`store i64 ${ik === 'bytes' ? blen(iter.v) : lenOf(s.iter, iter.v)}, ptr ${hi}`); }
          if (range && !s.edge && smallNest(s)) {   // few rounds: a copy that LLVM leaves as it is
            const few = L('for.few'), many = L('for.many'), out = L('for.out'), a = t(), b = t(), n = t(), c = t();
            emit(`${a} = load i64, ptr ${iv}`); emit(`${b} = load i64, ptr ${hi}`); emit(`${n} = sub i64 ${b}, ${a}`); emit(`${c} = icmp ult i64 ${n}, ${FEW_ROUNDS}`);
            emit(`br i1 ${c}, label %${few}, label %${many}`); label(few); const id = scopeId; scopeId += 3;
            scopeMeta.push(`!${id} = distinct !{!${id}, !${id + 1}, !${id + 2}}`, `!${id + 1} = !{!"llvm.loop.vectorize.width", i32 1}`, `!${id + 2} = !{!"llvm.loop.interleave.count", i32 1}`);
            forRounds(s, null, iv, hi, `, !llvm.loop !${id}`); emit(`br label %${out}`); label(many); forRounds(s, null, iv, hi, ''); emit(`br label %${out}`); label(out); return;
          }
          const rows = range && !!fast && V.planRows(s, { sure: (e) => there(e.idx), exact: (e) => fast.nsw.has(e) || fits(R.bin(e.op, e.l, e.r)), differ: (a, b) => fast.scopes.has(a) && fast.scopes.has(b) });
          if (rows) rowsAhead(rows, iv, hi);
          forRounds(s, iter, iv, hi, ''); return;
        }
        case 'ExprStmt': {
          const k = s.expr.kind;
          if (k === 'If') { ifStmt(s.expr, null); return; }
          if (k === 'Try') { tryStmt(s.expr, null); return; }
          if (k === 'Match') { matchStmt(s.expr, null); return; }
          if (k === 'Block') { block(s.expr); return; }
          if (k === 'Unsafe') { block(s.expr.body); return; }
          if (k === 'Arena') { arenaBlock(s.expr, null); return; }
          expr(s.expr); return;
        }
      }
      no(`'${s.kind}' isn't native yet`, s);
    }

    // Loops that add to a whole row again and again (see rows.js): four rounds in one go, from `iv` on, as long as there are four. The loop as written
    // does those that are left.
    function rowsAhead(plan, iv, hi) {
      const { loops, lets, row, terms, adds, apart, own } = plan, [outer, inner] = loops, two = !!inner, FOUR = [0, 1, 2, 3], ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, load = (p) => ins(`load i64, ptr ${p}`);
      const lo = expr(row.iter.lo).v, end = expr(row.iter.hi).v, from = two && expr(inner.iter.lo).v, to = two && expr(inner.iter.hi).v, out = L('rows.out');
      const n = ins(`select i1 ${ins(`icmp slt i64 ${lo}, ${end}`)}, i64 ${ins(`sub i64 ${end}, ${lo}`)}, i64 0`); let ok = 'true';
      for (const { by, times } of apart) {         // the rows don't meet. (All their places are there, so there aren't that many. And rows so far apart that it doesn't fit in 64 bits don't meet, whatever this says)
        const v = by.e ? expr(by.e).v : '1', size = ins(`select i1 ${ins(`icmp slt i64 ${v}, 0`)}, i64 ${ins(`sub i64 0, ${v}`)}, i64 ${v}`);
        ok = ins(`and i1 ${ok}, ${ins(`icmp uge i64 ${ins(`mul i64 ${size}, ${Math.abs(by.k)}`)}, ${ins(`mul i64 ${n}, ${times}`)}`)}`);
      }
      const go = L('rows.go'); emit(`br i1 ${ok}, label %${go}, label %${out}`); label(go);
      // Each of the rounds has variables of its own. (a: the round of the outer loop, b: of the one inside it)
      const first = new Set([outer.rec, ...lets[0].map((l) => l.rec)]), kept = new Map(own.map((r) => [r, new Map()])), key = (r, a, b) => (first.has(r) ? `${a}` : two && r === inner.rec ? `.${b}` : r === row.rec ? '' : `${a}.${b}`);
      const as = (a, b, f) => {
        const was = own.map((r) => names.get(r)); for (const r of own) { const x = kept.get(r).get(key(r, a, b)); if (x) names.set(r, x); else names.delete(r); }
        try { return f(); } finally { own.forEach((r, i) => { if (names.has(r)) kept.get(r).set(key(r, a, b), names.get(r)); if (was[i] === undefined) names.delete(r); else names.set(r, was[i]); }); }
      };
      const put = (rec, v) => emit(`store i64 ${v}, ptr ${slot(rec, 'i64')}`), plus = (v, k) => (k ? ins(`add nsw i64 ${v}, ${k}`) : v);
      const loop = (iv, to, by, f, meta = '') => {        // f(i) for i from what's in iv on, `by` at a time, as long as there are that many
        const head = L('rows.head'), body = L('rows.body'), done = L('rows.done'); emit(`br label %${head}`); label(head); const i = load(iv);
        let more = ins(`icmp slt i64 ${i}, ${to}`); if (by > 1) more = ins(`and i1 ${more}, ${ins(`icmp uge i64 ${ins(`sub i64 ${to}, ${i}`)}, ${by}`)}`);
        emit(`br i1 ${more}, label %${body}, label %${done}`); label(body); f(i); emit(`store i64 ${ins(`add nsw i64 ${i}, ${by}`)}, ptr ${iv}`); emit(`br label %${head}${meta}`); label(done);
      };
      // Along the row: each place is read once, gets what all the rounds add to it, one after the other, and is written once
      const along = (as_, bs) => {
        const lines = adds ? as_ : two ? bs : [0], turns = adds ? bs : as_, at = (l, k) => (adds ? [l, k] : [k, l]), round = (x) => {
          as(0, 0, () => put(row.rec, x));
          for (const [i, s] of row.body.stmts.entries()) {
            if (s.kind === 'Let') { for (const a of as_) for (const b of bs) as(a, b, () => stmt(s)); continue; }
            for (const l of lines) {
              const p = as(...at(l, turns[0]), () => elemPtr(s.target.obj, s.target.idx).p); let v = getRaw(p, s.target.ty);
              for (const k of turns) for (const { e, minus } of terms[i]) v = as(...at(l, k), () => rhs({ ...s, op: minus ? '-=' : '+=', value: e }, v, 'double')); putRaw(p, s.target.ty, v);
            }
          }
        };
        const few = L('rows.few'), many = L('rows.many'), over = L('rows.over'), j = alloca('i64'), id = scopeId; scopeId += 3;        // (as for smallNest: a handful of rounds is quicker one at a time)
        scopeMeta.push(`!${id} = distinct !{!${id}, !${id + 1}, !${id + 2}}`, `!${id + 1} = !{!"llvm.loop.vectorize.width", i32 1}`, `!${id + 2} = !{!"llvm.loop.interleave.count", i32 1}`);
        emit(`store i64 ${lo}, ptr ${j}`); emit(`br i1 ${ins(`icmp ult i64 ${n}, ${FEW_ROUNDS}`)}, label %${few}, label %${many}`);
        label(few); loop(j, end, 1, round, `, !llvm.loop !${id}`); emit(`br label %${over}`); label(many); loop(j, end, 1, round); emit(`br label %${over}`); label(over);
      };
      const all = load(hi);
      loop(iv, all, 4, (i) => {
        for (const a of FOUR) as(a, 0, () => { put(outer.rec, plus(i, a)); lets[0].forEach(stmt); }); if (!two) { along(FOUR, [0]); return; }
        const k = alloca('i64'); emit(`store i64 ${from}, ptr ${k}`);
        for (const bs of [FOUR, [0]]) loop(k, to, bs.length, (i) => {
          for (const b of bs) as(0, b, () => put(inner.rec, plus(i, b))); for (const a of FOUR) for (const b of bs) as(a, b, () => lets[1].forEach(stmt)); along(FOUR, bs);
        });
      });
      emit(`br label %${out}`); label(out);
    }
    // An inner loop that LLVM would do several rounds at a time, reading and writing lists. For a handful of
    // rounds that costs more than it saves: what it reads was often written a moment ago one number at a time,
    // and a processor can't hand several such writes to one wide read without waiting for them to reach the cache.
    const FEW_ROUNDS = 16;
    function smallNest(s) {
      if (!fast || !F.loops.length || (s.invariants || []).length) return false;
      let size = 0, reads = 0, writes = 0, plain = true;
      V.laneWalk(s.body, (n) => {
        size++; if (['For', 'While', 'If', 'Break', 'Continue', 'Return'].includes(n.kind) || (n.kind === 'Call' && !n.callee.builtin)) plain = false;
        if (n.kind === 'Index') reads++; if (n.kind === 'Assign') { if (n.target.kind === 'Index') { writes++; if (n.op === '=') reads--; } }
      });
      return plain && writes > 0 && reads > 0 && size < 150 && !sideBySide(s) && !planAhead(s);
    }
    // A stretch of rounds at a time with plain sums (see stretch.js). Where that doesn't work, the loop as written does the rounds, up to
    // `lim`, and then comes back to the label `again`, if any are left. After a stretch that went well, the next starts at `good`.
    const planStretch = (s) => V.planStretch(s, { R, flat, sure: (e) => there(e.idx), always: (e) => !!fast && fast.always.has(e.idx), exact: (n) => !!fast && fast.nsw.has(n), quiet: noLog, differ: (a, b) => !!fast && fast.scopes.has(a) && fast.scopes.has(b) });
    function stretches(s, iv, hi, lim, plan, take, again, good) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, load = (ty0, p) => ins(`load ${ty0}, ptr ${p}`), and = (a, b) => (a === 'true' ? b : ins(`and i1 ${a}, ${b}`)), top = BigInt(plan.top), few = V.STRETCH_FEW;
      const near = (v, m) => ins(`icmp ult i64 ${ins(`add i64 ${v}, ${BigInt(m)}`)}, ${BigInt(m) * 2n}`);       // -m <= v < m
      const size = alloca('i64'), wait = alloca('i64'), fine = alloca('i1'), last = alloca('i64'), at = alloca('i64'), seen = plan.top ? alloca('i64') : null, at0 = L('stretch.test'), start = L('stretch.start');
      const copies = new Map([...plan.changes, ...plan.own, s.rec].filter((r) => r.global || r === s.rec || plan.changes.includes(r)).map((r) => [r, alloca(ty(r.type))]));
      const look = (v) => emit(`store i64 ${ins(`or i64 ${load('i64', seen)}, ${ins(`add i64 ${v}, ${top}`)}`)}, ptr ${seen}`), plain = (o, f) => { const had = quick; quick = { at: new Map(), reads: new Set(), item: false, exact: new Set(), there: plan.there, free: plan.free, look, ...o }; try { return f(); } finally { quick = had; } };
      const rounds = (a, m, name, f) => {            // f(i) for i from a on, m times
        const top = L(name + '.top'), body = L(name + '.body'), next = L(name + '.next'), end = L(name + '.end'); emit(`store i64 ${ins(`add nsw i64 ${a}, ${m}`)}, ptr ${last}`); emit(`store i64 ${a}, ptr ${at}`); emit(`br label %${top}`); label(top);
        const i = load('i64', at), z = load('i64', last); emit(`br i1 ${ins(`icmp slt i64 ${i}, ${z}`)}, label %${body}, label %${end}`); label(body); f(i, next, end);
        if (!F.term) emit(`br label %${next}`); label(next); emit(`store i64 ${ins(`add nsw i64 ${load('i64', at)}, 1`)}, ptr ${at}`); emit(`br label %${top}`); label(end); return z;
      };
      // once: is the loop long enough, and is everything that stays the same as it should be?
      emit(`store i64 ${V.STRETCH_FIRST}, ptr ${size}`); emit(`store i64 ${V.STRETCH_FIRST}, ptr ${wait}`); emit(`store i1 false, ptr ${fine}`); const a0 = load('i64', iv), h0 = load('i64', hi);
      emit(`br i1 ${ins(`and i1 ${ins(`icmp slt i64 ${a0}, ${h0}`)}, ${ins(`icmp uge i64 ${ins(`sub i64 ${h0}, ${a0}`)}, ${few}`)}`)}, label %${at0}, label %${start}`); label(at0); let ok = 'true';
      for (const [r, m] of plan.limits) ok = and(ok, near(load('i64', slot(r, 'i64')), m)); if (plan.ends) for (const v of [a0, h0]) ok = and(ok, near(v, plan.ends));
      for (const [x, y] of plan.apart) ok = and(ok, ins(`icmp ne ptr ${load('ptr', slot(x, 'ptr'))}, ${load('ptr', slot(y, 'ptr'))}`));
      emit(`store i1 ${ok}, ptr ${fine}`); emit(`br label %${start}`); label(start); emit(`br label %${good || again}`);
      // each time: are there enough rounds left, are all places inside their lists, and are the sums still small?
      const test = L('stretch.may'), never = L('stretch.never'), pause = L('stretch.pause'), go = L('stretch.go'), out = L('stretch.out'); label(again);
      const a = load('i64', iv), h = load('i64', hi), left = ins(`sub i64 ${h}, ${a}`); emit(`br i1 ${and(load('i1', fine), ins(`icmp uge i64 ${left}, ${few}`))}, label %${test}, label %${never}`);
      label(never); emit(`store i64 ${h}, ptr ${lim}`); emit(`br label %${out}`); label(test);
      const n = load('i64', size); let m = ins(`select i1 ${ins(`icmp ule i64 ${left}, ${ins(`add i64 ${n}, ${few}`)}`)}, i64 ${left}, i64 ${n}`); ok = 'true'; const looks = [];
      for (const r of plan.sums) ok = and(ok, near(load('i64', slot(r, 'i64')), plan.start));
      plain({}, () => { for (const p of plan.spots) {
        const asked = plan.first && plan.top && [...plan.reads].some((e) => plan.spotOf.get(e) === p); if (p.sure && !asked) continue;
        const arr = expr(p.obj).v; let off = '0'; for (const x of p.terms) off = ins(`${x.minus ? 'sub' : 'add'} i64 ${off}, ${expr(x.e).v}`); const i = p.moves ? ins(`add i64 ${a}, ${off}`) : off;
        if (!p.sure) { const len = lenOf(p.obj, arr); ok = and(ok, ins(`icmp ult i64 ${i}, ${len}`)); if (p.moves) { const room = ins(`sub i64 ${len}, ${i}`); m = ins(`select i1 ${ins(`icmp ult i64 ${room}, ${m}`)}, i64 ${room}, i64 ${m}`); } }
        if (asked) looks.push((j) => look(getRaw(cellPtr(p.obj, arr, p.moves ? ins(`add i64 ${j}, ${off}`) : off), p.obj.ty.of)));
      }
      if (V.stretchDoubt) for (const p of plan.spots) if (p.firm) {
        let i = p.moves ? a : '0'; for (const x of p.terms) i = ins(`${x.minus ? 'sub' : 'add'} i64 ${i}, ${expr(x.e).v}`); const len = lenOf(p.obj, expr(p.obj).v), gone = L('stretch.gone'), fine2 = L('stretch.there');
        emit(`br i1 ${and(ins(`icmp ult i64 ${i}, ${len}`), p.moves ? ins(`icmp uge i64 ${ins(`sub i64 ${len}, ${i}`)}, ${m}`) : 'true')}, label %${fine2}, label %${gone}`); label(gone); laneFns.add('declare void @llvm.trap()'); emit('call void @llvm.trap()'); emit('unreachable'); label(fine2);
      } });
      const first = plan.first && looks.length ? L('stretch.first') : null; emit(`br i1 ${and(ok, ins(`icmp uge i64 ${m}, ${few}`))}, label %${first || go}, label %${pause}`);
      label(pause); const w = load('i64', wait); emit(`store i64 ${ins(`select i1 ${ins(`icmp ult i64 ${w}, ${V.STRETCH_PAUSE}`)}, i64 ${ins(`shl i64 ${w}, 1`)}, i64 ${w}`)}, ptr ${wait}`); emit(`store i64 ${V.STRETCH_FIRST}, ptr ${size}`);
      emit(`store i64 ${ins(`select i1 ${ins(`icmp ule i64 ${left}, ${w}`)}, i64 ${h}, i64 ${ins(`add i64 ${a}, ${w}`)}`)}, ptr ${lim}`); emit(`br label %${out}`);
      const small = (yes) => { emit(`br i1 ${ins(`icmp ult i64 ${load('i64', seen)}, ${top * 2n}`)}, label %${yes}, label %${pause}, !prof !912`); label(yes); };
      if (first) { label(first); emit(`store i64 0, ptr ${seen}`); rounds(a, m, 'first', (j) => looks.forEach((f) => f(j))); small(go); } else label(go);
      for (const r of plan.changes) { const ty0 = ty(r.type); emit(`store ${ty0} ${load(ty0, slot(r, ty0))}, ptr ${copies.get(r)}`); } if (seen && !first) emit(`store i64 0, ptr ${seen}`);
      const z = rounds(a, m, 'stretch', (i, next, end) => plain({ at: copies, reads: first ? new Set() : plan.reads, item: plan.item && !first, exact: plan.exact }, () => { take(i); F.loops.push({ end, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); block(s.body); F.loops.pop(); }));
      if (seen && !first) small(L('stretch.good'));
      for (const r of plan.changes) { const ty0 = ty(r.type), p = slot(r, ty0); if (r.global) txLog(ty0 === 'i1' ? 1 : 0, p, 0); emit(`store ${ty0} ${load(ty0, copies.get(r))}, ptr ${p}`); }
      if (s.rec.global && iv === slot(s.rec, 'i64')) txLog(0, iv, 0); emit(`store i64 ${z}, ptr ${iv}`); const w2 = load('i64', wait);
      emit(`store i64 ${ins(`select i1 ${ins(`icmp ult i64 ${n}, ${V.STRETCH}`)}, i64 ${ins(`shl i64 ${n}, 1`)}, i64 ${n}`)}, ptr ${size}`); emit(`store i64 ${ins(`select i1 ${ins(`icmp ugt i64 ${w2}, ${V.STRETCH_FIRST}`)}, i64 ${ins(`lshr i64 ${w2}, 1`)}, i64 ${w2}`)}, ptr ${wait}`); emit(`br label %${good || again}`); label(out);
    }

    function forRounds(s, iter, iv, hi, meta) {
      const range = s.iter.kind === 'Range', ik = range ? 'range' : s.iter.ty.k;
      const head = L('for.head'), body = L('for.body'), next = L('for.next'), end = L('for.end');
      const moves = ik === 'arr' && V.resizes(s.body);         // the body can make the list longer or shorter: its length is asked for again every round
      const wide = range && !s.edge && sideBySide(s), every = !wide && !moves && !s.edge && V.planEvery(s), find = !wide && !moves && !s.edge && (range || ik === 'arr') && V.planFind(s), ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, top = find && ins(`load i64, ptr ${hi}`), ahead = range && !wide && !every && !find && !s.edge && !quick && planAhead(s);      // (ahead: a plan for several rounds at once)
      const take = (a) => {             // the loop's variable, in round a
        const et = ty(s.rec.type, s); const vs = slot(s.rec, isRef(s.rec) ? 'ptr' : et); s.rec.arenaLevel = F.arenas.length;
        if (range) emit(`store i64 ${a}, ptr ${vs}`);
        else if (ik === 'bytes') { const p = elt(t()), x = t(), z = t(); emit(`${p} = getelementptr i8, ptr ${bdata(iter.v)}, i64 ${a}`); emit(`${x} = load i8, ptr ${p}`); emit(`${z} = zext i8 ${x} to i64`); emit(`store i64 ${z}, ptr ${vs}`); }
        else if (boolArr(s.iter.ty)) emit(`store i1 ${loadFlag(s.iter, flagPtr(s.iter, iter.v, a), a)}, ptr ${vs}`);
        else if (isRef(s.rec)) {
          const [list, at] = homeOf(s.rec); list.of = s.iter;
          emit(`store ptr ${iter.v}, ptr ${slot(list, 'ptr')}`); emit(`store i64 ${slotAt(a, slotsOf(s.rec.type), 0)}, ptr ${slot(at, 'i64')}`); emit(`store ptr ${cellPtr(s.iter, iter.v, a)}, ptr ${vs}`);
        } else {
          let ev = getRaw(cellPtr(s.iter, iter.v, a), s.iter.ty.of);
          let own = false;
          if (!s.byRef && s.rec.type.k === 'struct' && !flat(s.rec.type) && !lent(s.rec) && V.mayChange(s.body, s.rec.type, structDefs)) { ev = clone(ev, s.rec.type); own = true; }   // the loop variable is a snapshot
          if (cnt(s.rec.type) && !lent(s.rec)) { setSlot(vs, { v: ev, own }, s.rec.type); declared(s.rec, vs); } else { if (quick && quick.item) quick.look(ev); emit(`store ${et} ${ev}, ptr ${vs}`); }
        }
      };
      const skip = range && !wide && !find && !ahead && !s.edge && V.planSkip(s), over = !range && packed(s.iter) && V.planOver(s), plain = !wide && !ahead && !s.edge && !every && !find && !moves && !skip && !over && !quick && planStretch(s);
      const lim = wide || plain || ahead ? alloca('i64') : find ? findStart(iv, top, false) : hi, again = wide ? wideLoop(s, wide, iv, hi, lim, end) : ahead ? abreast(s, { ...ahead, leave: end }, iv, hi, lim) : plain && L('stretch.again'), more = (again || find) && L('for.more');   // lim: how far the ordinary loop goes
      if (ahead && !meta) { const id = scopeId; scopeId += 3; scopeMeta.push(`!${id} = distinct !{!${id}, !${id + 1}, !${id + 2}}`, `!${id + 1} = !{!"llvm.loop.vectorize.width", i32 1}`, `!${id + 2} = !{!"llvm.loop.interleave.count", i32 1}`); meta = `, !llvm.loop !${id}`; }
      if (plain) stretches(s, iv, hi, lim, plain, take, again);
      if (every) {              // to the first round that does something, if there is one
        const v = ins(`load i64, ptr ${iv}`), h = ins(`load i64, ptr ${hi}`), d = toCounted(every, v), some = ins(`and i1 ${ins(`icmp slt i64 ${v}, ${h}`)}, ${ins(`icmp ugt i64 ${ins(`sub i64 ${h}, ${v}`)}, ${d}`)}`);
        emit(`store i64 ${ins(`select i1 ${some}, i64 ${ins(`add i64 ${v}, ${d}`)}, i64 ${h}`)}, ptr ${iv}`);
      }
      emit(`br label %${head}`); label(head); if (moves) emit(`store i64 ${alen(iter.v)}, ptr ${hi}`);
      let a = t(); const b = t(), c = t();
      emit(`${a} = load i64, ptr ${iv}`); emit(`${b} = load i64, ptr ${lim}`); emit(`${c} = icmp slt i64 ${a}, ${b}`);
      emit(`br i1 ${c}, label %${body}, label %${more || end}`);
      if (find) findMore(find, iv, lim, top, false, iter && iter.v, more, head, end);
      if (again) { const x = t(), y = t(); label(more); emit(`${x} = load i64, ptr ${hi}`); emit(`${y} = icmp slt i64 ${a}, ${x}`); emit(`br i1 ${y}, label %${again}, label %${end}`); }
      label(body);
      if (skip) skipAhead(skip, iv, () => b, head); if (over) { const go = L('skip.go'); skipBits(s.iter, over.not, iv, [], go, head, go); label(go); }
      if (skip || over || every) { a = t(); emit(`${a} = load i64, ptr ${iv}`); }
      take(a);
      for (const iv of s.invariants || []) checkClause(iv, 'invariant');
      F.loops.push({ end, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); block(every ? every.body : s.body); F.loops.pop();
      if (!F.term) emit(`br label %${next}`);
      label(next); const d = ins(`load i64, ptr ${iv}`), on = every && ins(`icmp ugt i64 ${ins(`sub i64 ${ins(`load i64, ptr ${hi}`)}, ${d}`)}, ${every.by}`);       // (is there another? asked without adding, which could go past the largest int)
      emit(`store i64 ${ins(`add i64 ${d}, ${every ? every.by : 1}`)}, ptr ${iv}`); emit(every ? `br i1 ${on}, label %${body}, label %${end}` : `br label %${head}${meta}`);
      label(end);
    }

    // for c in s: code points, as JavaScript's string iterator does.
    function forStr(s, iter) {
      const sv = countedSlot(STR), pos = alloca('i64');   // holds the string while the loop runs
      call('void', '@sprout_set', `ptr ${sv}, ptr ${iter.v}, i8 115, i1 0`); emit(`store i64 0, ptr ${pos}`);
      const head = L('fs.head'), body = L('fs.body'), next = L('fs.next'), end = L('fs.end');
      emit(`br label %${head}`); label(head);
      const p = t(), sp = t(), c = t(); emit(`${sp} = load ptr, ptr ${sv}`); emit(`${p} = load i64, ptr ${pos}`);
      const n = call('i64', '@sprout_str_bytes', `ptr ${sp}`);
      emit(`${c} = icmp slt i64 ${p}, ${n}`); emit(`br i1 ${c}, label %${body}, label %${end}`);
      label(body); s.rec.arenaLevel = F.arenas.length;
      setSlot(slot(s.rec, 'ptr'), { v: call('ptr', '@sprout_str_next', `ptr ${sp}, ptr ${pos}`), own: true }, STR); declared(s.rec, slot(s.rec, 'ptr'));
      for (const iv of s.invariants || []) checkClause(iv, 'invariant');
      F.loops.push({ end, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); block(s.body); F.loops.pop();
      if (!F.term) emit(`br label %${next}`);
      label(next); emit(`br label %${head}`);
      label(end);
    }
    // for x in split(s, sep): one piece after the other, and never a list of them.
    const splits = (e) => e.kind === 'Call' && !!e.callee.builtin && e.callee.name === 'split';
    function forSplit(s) {
      const pos = alloca('i64'), [sv, pv] = s.iter.args.map((a) => { const x = expr(a), h = countedSlot(STR); call('void', '@sprout_set', `ptr ${h}, ptr ${x.v}, i8 115, i1 0`); return h; });
      emit(`store i64 0, ptr ${pos}`);
      const head = L('fp.head'), body = L('fp.body'), end = L('fp.end'), x = t(), p = t(), c = t();
      emit(`br label %${head}`); label(head); emit(`${x} = load ptr, ptr ${sv}`); emit(`${p} = load ptr, ptr ${pv}`);
      const v = call('ptr', '@sprout_str_part', `ptr ${x}, ptr ${p}, ptr ${pos}`); emit(`${c} = icmp eq ptr ${v}, null`); emit(`br i1 ${c}, label %${end}, label %${body}`);
      label(body); s.rec.arenaLevel = F.arenas.length; setSlot(slot(s.rec, 'ptr'), { v, own: true }, STR); declared(s.rec, slot(s.rec, 'ptr'));
      for (const iv of s.invariants || []) checkClause(iv, 'invariant');
      F.loops.push({ end, next: head, region: F.region, arenas: F.arenas.length, live: F.live.length }); block(s.body); F.loops.pop();
      if (!F.term) emit(`br label %${head}`);
      label(end);
    }
    // for k in m: keys in insertion order (a key removed during the loop is skipped).
    function forMap(s, iter) {
      ty(s.iter.ty, s);
      // its keys, as they are when their turn comes: the loop holds the map, and its place in it
      const ms = countedSlot(s.iter.ty), iv = alloca('i64'), lv = alloca('i64');
      call('void', '@sprout_set', `ptr ${ms}, ptr ${iter.v}, i8 109, i1 0`); emit(`store i64 0, ptr ${iv}`); emit(`store i64 0, ptr ${lv}`);
      const head = L('fm.head'), body = L('fm.body'), end = L('fm.end'), next = head;
      emit(`br label %${head}`); label(head);
      const mv = t(), c = t(); emit(`${mv} = load ptr, ptr ${ms}`);
      const k = call('ptr', '@sprout_map_walk', `ptr ${mv}, ptr ${iv}, ptr ${lv}`);
      emit(`${c} = icmp ne ptr ${k}, null`); emit(`br i1 ${c}, label %${body}, label %${end}`);
      label(body); s.rec.arenaLevel = F.arenas.length; begin(s.rec, slot(s.rec, 'ptr'), { v: k, own: false });
      for (const iv of s.invariants || []) checkClause(iv, 'invariant');
      F.loops.push({ end, next, region: F.region, arenas: F.arenas.length, live: F.live.length }); block(s.body); F.loops.pop();
      if (!F.term) emit(`br label %${next}`);
      label(end);
    }

    // `x = x + a + b` (or x += a) on a str variable: the parts after x, if x can append in place.
    // Could running this expression assign variable `rec`? Only through a call, or by handing it out with &.
    function mayReassign(node, rec) {
      const seen = new Set(), todo = [node]; let hit = false;
      const mine = (g) => g.kind === 'Ident' && (g.rec === rec || (rec.inout && (!g.rec || g.rec.global || g.rec.inout)) || (rec.global && g.rec && g.rec.inout));
      while (!hit && todo.length) walkNodes(todo.pop(), (n) => {
        if (n.kind === 'Assign' && mine(n.target)) hit = true;
        else if (n.kind === 'Ref' || n.kind === 'Lambda') hit = true;
        else if (n.kind === 'Call' && !n.callee.builtin) {
          const c = n.callee, r = c.kind === 'Ident' ? c.rec : c.modRec;
          if (r && (r.kind === 'struct' || r.kind === 'enum')) return;
          if (!r || r.kind !== 'fn' || !r.fn) { if (rec.global || rec.inout) hit = true; } else if (!seen.has(r.fn)) { seen.add(r.fn); todo.push(r.fn.body); }
        }
      });
      return hit;
    }
    // Do these two mean the same, though code in between may have changed numbers in structs and lists? soon: there's no code in between
    function still(a, b, soon) {
      const stays = soon || a.kind !== 'Field' && a.kind !== 'Index' || cnt(a.ty), both = (x, y) => still(x, y, soon);
      if (a.kind !== b.kind || !stays) return false;
      switch (a.kind) {
        case 'Ident': return !!a.rec && a.rec === b.rec && !a.rec.kind && (soon || !flat(a.rec.type));
        case 'Num': case 'Str': case 'Bool': return a.value === b.value && a.raw === b.raw && a.isFloat === b.isFloat;
        case 'Field': return !a.modRec && !b.modRec && a.name === b.name && both(a.obj, b.obj);
        case 'Index': return both(a.obj, b.obj) && both(a.idx, b.idx);
        case 'Bin': return a.op === b.op && both(a.l, b.l) && both(a.r, b.r);
        case 'Call': return a.callee.builtin && b.callee.builtin && a.callee.name === 'str' && b.callee.name === 'str' && ['int', 'float', 'bool', 'str'].includes(a.args[0].ty.k) && both(a.args[0], b.args[0]);
      }
      return false;
    }
    // ---------------- text that grows
    // `s += x`, `p.s = p.s + x + y`, `m[k] = (m[k] or "") + x`: what comes behind the text that's there, and what there is if the map has none
    function added(s) {
      const tg = s.target, type = tg.kind === 'Ident' ? tg.rec && tg.rec.type : tg.ty, parts = []; let e = s.value, none = null;
      if (!type || type.k !== 'str' || (s.op !== '=' && s.op !== '+=')) return null;
      if (s.op === '+=') { parts.push(e); e = tg; }
      else {
        while (e.kind === 'Bin' && e.op === '+' && e.ty && e.ty.k === 'str') { parts.unshift(e.r); e = e.l; }
        if (e.kind === 'Or' && e.r.kind === 'Str' && tg.kind === 'Index' && tg.obj.ty.k === 'map' && parts.every(onlyComputes)) { none = e.r.value; e = e.l; }
        if (!parts.length || !(tg.kind === 'Ident' ? e.kind === 'Ident' && e.rec === tg.rec : still(e, tg, true))) return null;
      }
      return s.op === '+=' || parts.every((n) => n.ty && ['str', 'int', 'float', 'bool'].includes(n.ty.k)) ? { parts: parts.flatMap(textParts), none, was: e } : null;
    }
    // What leads to the place is worked out once, then the text that's there, then the pieces. If working those out can change what's in the
    // place, that text is held meanwhile, and the place looked up again: it only grows if it's still there.
    // was: the text that's there, as it's written in the program. Its look-up is the first one, which has to check what the other needn't.
    function growing(s, { parts, none, was }, hold) {
      const tg = s.target, name = tg.kind === 'Ident', later = name ? parts.some((x) => mayReassign(x, tg.rec)) : !parts.every(onlyComputes), log = !name || tg.rec.global ? 1 : 0;
      let at, again, put;
      if (name) { const sl = slot(tg.rec, 'ptr'); at = () => sl; put = (p, x) => setVar(tg.rec, sl, x); }
      else if (tg.kind === 'Field') { const f = fieldAt(tg.obj.ty, tg.name, s), o = placeAt(tg.obj, later, hold); at = (r) => step(o.at(r && r.obj), f.at); put = (p, x) => setField(p, f.at, x, STR); }
      else {
        const list = tg.obj.ty.k === 'arr'; ty(tg.obj.ty, s); const o = expr(tg.obj); if (later || !onlyComputes(tg.idx)) hold(o.v, tg.obj.ty);
        const i = expr(tg.idx);
        if (list) { at = (r = tg) => elemAt(tg.obj, r.idx, o, i).p; put = (p, x) => call('void', '@sprout_set_elem', `ptr ${o.v}, i64 ${i.v}, ptr ${x.v}, i8 115, i1 ${x.own ? 1 : 0}`); }
        else {
          put = (p, x) => setValue(o.v, p, x, STR); if (later) hold(i.v, STR); const make = () => call('ptr', '@sprout_map_slot', `ptr ${o.v}, ptr ${i.v}, ptr ${strConst(desc(STR, s))}`); again = make;
          if (none === null) at = () => mapAt(o, i, s);
          else {
            const p = call('ptr', '@sprout_map_get', `ptr ${o.v}, ptr ${i.v}`), c = t(), have = L('mk.have'), miss = L('mk.make'), end = L('mk.end'), ps = pieces(parts); emit(`${c} = icmp eq ptr ${p}, null`); emit(`br i1 ${c}, label %${miss}, label %${have}`);
            label(have); const cur = t(); emit(`${cur} = load ptr, ptr ${p}`); grow(cur, ps, 3, (x) => put(p, x)); emit(`br label %${end}`);
            label(miss); const x = joined(none ? [{ text: none }, ...ps] : ps, true); put(make(), x); emit(`br label %${end}`); label(end); return;
          }
        }
      }
      const load = (p) => { const r = t(); emit(`${r} = load ptr, ptr ${p}`); return r; }, p = at(was);
      if (!later) { const ps = pieces(parts); grow(load(p), ps, 2 + log, (x) => put(p, x)); return; }
      const cur = load(p); hold(cur, STR);
      const ps = pieces(parts), q = (again || at)(), c = t(), how = t(); emit(`${c} = icmp eq ptr ${load(q)}, ${cur}`); emit(`${how} = select i1 ${c}, i64 ${4 + log}, i64 0`); grow(cur, ps, how, (x) => put(q, x));
    }
    // The pieces go behind text `cur`, right where it is if nobody else has it and there's room. Otherwise put(x) stores the new text. how: as for
    // sprout_str_append. (A struct in an arena has a reference of its own too, until the block ends.)
    function grow(cur, ps, how, put) {
      const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; };
      const slow = () => {
        const v = laidOut(ps.length > 16 ? [{ v: fresh(joined(ps).v, STR) }] : ps), r = call('ptr', '@sprout_str_grow', `ptr ${cur}, ${v}, i64 ${how}`), more = L('grow.new'), end = L('grow.end'); emit(`br i1 ${ins(`icmp eq ptr ${r}, null`)}, label %${end}, label %${more}`);
        label(more); put({ v: r, own: true }); emit(`br label %${end}`); label(end);
      };
      if (typeof how !== 'number' || !quickCat(ps, (room, tests) => {
        const at = (k) => ins(`getelementptr inbounds i8, ptr ${cur}, i64 ${k}`), len = textBytes(cur), blocks = ins(`zext i32 ${ins(`load i32, ptr ${at(-16)}`)} to i64`);
        tests.push(ins(`icmp eq i64 ${textField(cur, -48)}, 1`), ins(`icmp uge i64 ${len}, 16`), ins(`icmp sge i64 ${ins(`sub i64 ${ins(`shl i64 ${blocks}, 4`)}, ${len}`)}, ${room}`));
        if (how & 1) tests.push(ins(`icmp sge i64 ${textField(cur, -8)}, ${ins('load i64, ptr @sprout_tx_inner')}`));
        return { to: at(len), slow, done: (n, u) => { const all = ins(`add i64 ${len}, ${n}`); emit(`store i64 ${all}, ptr ${at(-40)}`); emit(`store i64 ${ins(`add i64 ${textUnits(cur)}, ${u}`)}, ptr ${at(-32)}`); emit(`store i64 0, ptr ${at(-24)}`); emit(`store i8 0, ptr ${at(all)}`); } };
      })) slow();
    }
    // where a map's value is. Fails if there's none.
    function mapAt(m, k, s) {
      const p = call('ptr', '@sprout_map_get', `ptr ${m.v}, ptr ${k.v}`), c = t(), ok = L('mk.ok'), bad = L('mk.missing'); emit(`${c} = icmp eq ptr ${p}, null`); emit(`br i1 ${c}, label %${bad}, label %${ok}`);
      label(bad);
      if (F.failTo.length || F.fails) failHere(s);      // the JS backend throws here; with nothing to catch it, stop
      else { call('void', '@sprout_fail_die', `ptr ${strConst(`'${s.op}' on a missing map key (line ${s.line})`)}`); emit('unreachable'); }
      label(ok); return p;
    }

    // `m[k] = (m[k] or 0) + 1`: the place that m[k] is found at while the value is worked out is the one to write to. Only where working
    // it out changes no map and no text. at: the place, or null if it wasn't there (or nobody looked).
    const twins = new Map();
    function twin(tg, value, m, k) {
      if (!onlyComputes(value)) return null;
      let at = null; walkNodes(value, (n) => { if (n.kind === 'Index' && n.obj.ty && n.obj.ty.k === 'map' && still(n.obj, tg.obj) && still(n.idx, tg.idx)) { at = at || alloca('ptr'); twins.set(n, { m, k, at }); } });
      if (at) emit(`store ptr null, ptr ${at}`); return at;
    }

    // An expression that only computes: running it can't resize, replace or free anything.
    const computesMemo = new Map();
    const onlyComputes = (n) => { if (!computesMemo.has(n)) computesMemo.set(n, computes(n)); return computesMemo.get(n); };
    const onlyLooks = (n) => onlyComputes(n.kind === 'Ref' ? n.e : n);      // (`&place` hands a place on: what's done with it is the business of who gets it)
    const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
    const calm = (c) => { const r = c.kind === 'Ident' ? c.rec : c.modRec; return !c.builtin && !!r && r.kind === 'fn' && !!r.fn && freesNothing(r.fn); };
    const computes = (n) => { let ok = true; walkNodes(n, (x) => { if (!COMPUTES.has(x.kind) && !(x.kind === 'Call' && x.callee.builtin && Object.hasOwn(V.BUILTINS, x.callee.name) && (V.BUILTINS[x.callee.name][2] || []).includes('pure')) && !(x.kind === 'Call' && calm(x.callee))) ok = false; }); return ok; };
    // Assigning to an element or field: the array (or struct) and index first, then the value, then the
    // bounds check and the store, as on the other backends. The value's code may push to the array (its
    // elements move), pop it (the index is gone) or drop it: so nothing about it is assumed until the
    // value is there, and the array itself is held meanwhile.
    function assign(s) {
      const tg = s.target, h = holder(), more = added(s);
      if (more) growing(s, more, h.hold);
      else if (tg.kind === 'Field') assignField(s, h.hold);
      else if (tg.kind !== 'Index' || (onlyComputes(s.value) && onlyComputes(tg.idx))) return assignTo(s, null);
      else assignTo(s, (o) => { h.hold(o.v, tg.obj.ty); return o; });
      h.drop();
    }
    // `place.f = v`: what leads to the place, then the value, and only then the place itself. With += the old value is read first,
    // and if the new one took more than sums, the place is looked up again.
    function assignField(s, hold) {
      const tg = s.target, f = fieldAt(tg.obj.ty, tg.name, s), type = f.type, later = !onlyComputes(s.value), o = placeAt(tg.obj, later, hold), at = () => step(o.at(), f.at);
      let p = null, old = null, x;
      if (s.op !== '=' && !cnt(type)) { p = at(); old = getRaw(p, type, s); }
      if (cnt(type)) {
        if (s.op !== '=') no('only += works on text', s);
        x = storable(s.value); if (x.own) x = { v: fresh(x.v, type), own: false }; p = at();   // parked: the look-up may fail
        setField(p, f.at, x, type); return;
      }
      const v = rhs(s, old, ty(type, s));
      if (!p || later) p = at();
      o.log(p, f.at, slotsOf(type)); putRaw(p, type, v);
    }
    // the new value of a variable, element or field whose value is `cur` now (which only matters for += and the like)
    function rhs(s, cur, type) {
      const x = s.op === '=' ? cp(s.value, expr(s.value)) : expr(s.value); let v = conv(x.v, x.t, type, s);
      if (s.op === '=') return v;
      const r = t(); const op = { '+=': ['add', 'fadd'], '-=': ['sub', 'fsub'], '*=': ['mul', 'fmul'] }[s.op];
      if (type === 'ptr') no('only += works on text', s);
      if (type === 'i64') return intOp(s.op[0], cur, v, s.line, s, R.bin(s.op[0], s.target, s.value));
      emit(`${r} = ${type === 'double' ? op[1] : op[0]} ${type} ${cur}, ${v}`); return r;
    }
    const noLog = (o) => o.kind === 'Ident' && ((!!fast && fast.fresh.has(o.rec)) || quiet(o.rec));
    // w bytes from place i on in the bytes b: where they are. (Fails if they aren't all there; w is at least 0.)
    function piece(b, i, w, e, node) {
      if (!finds(e)) {
        const last = t(), from = t(), to = t(), ok = t(), good = L('pc.ok'), bad = L('pc.bad'); emit(`${last} = sub i64 ${blen(b)}, ${w}`);      // the last place where they can begin: below 0 if there's no room at all
        emit(`${from} = icmp sge i64 ${i}, 0`); emit(`${to} = icmp sle i64 ${i}, ${last}`); emit(`${ok} = and i1 ${from}, ${to}`); emit(`br i1 ${ok}, label %${good}, label %${bad}, !prof !912`); label(bad); failHere(e); label(good);
      }
      const p = scoped(elt(t()), node); emit(`${p} = getelementptr i8, ptr ${bdata(b)}, i64 ${i}`); return p;
    }
    const noteBytes = (node, b, p, n) => { if (!noLog(node)) remember('%VBF', b, () => call('void', typeof n === 'number' ? '@sprout_tx_log_bytes' : '@sprout_tx_log_piece', `ptr ${p}, ptr ${b}, i64 ${n}`)); };
    // A float as it's written to bytes, 4 or 8 of them: as a whole number. What's no number looks the same everywhere
    const floatBits = (x, w) => {
      const none = t(), r = t(); let v = x; if (w === 4) { v = t(); emit(`${v} = fptrunc double ${x} to float`); }
      const b = t(); emit(`${b} = bitcast ${w === 4 ? 'float' : 'double'} ${v} to i${8 * w}`); emit(`${none} = fcmp uno double ${x}, 0.0`); emit(`${r} = select i1 ${none}, i${8 * w} ${w === 4 ? '2143289344' : '9221120237041090560'}, i${8 * w} ${b}`); return r;
    };
    function assignTo(s, keep) {
      const tg = s.target, busy = !!keep; keep = keep || ((o) => o);
      if (tg.kind === 'Ident' && flat(tg.rec.type)) {
        const x = storable(s.value), f = flat(tg.rec.type), p = varAt(tg.rec, s); ty(tg.rec.type, s);
        if (!tg.rec.global && !isRef(tg.rec)) { emit(`store ${ty(tg.rec.type)} ${conv(x.v, x.t, ty(tg.rec.type), s)}, ptr ${p}`); return; }
        placeAt(tg, false, null).log(p, 0, f.slots); putRaw(p, tg.rec.type, conv(x.v, x.t, ty(tg.rec.type), s)); return;
      }
      if (tg.kind === 'Ident' && s.op === '=' && (tg.rec.inout || tg.rec.byRef)) {
        // overwrite the caller's (or the array's) struct in place, field by field, logged for rollback
        const x = storable(s.value);
        const dst = t(); emit(`${dst} = load ptr, ptr ${slot(tg.rec, 'ptr')}`);
        call('void', '@sprout_struct_set', `ptr ${dst}, ptr ${x.v}, ptr ${strConst(desc(tg.rec.type))}, i1 ${x.own ? 1 : 0}`); return;
      }
      if (tg.kind === 'Ident' && cnt(tg.rec.type)) {
        if (s.op !== '=') no('only += works on text', s);
        setVar(tg.rec, slot(tg.rec, 'ptr'), storable(s.value)); return;
      }
      if (tg.kind === 'Index' && tg.obj.ty && tg.obj.ty.k === 'arr' && cnt(tg.obj.ty.of)) {
        if (s.op !== '=') no('only += works on text', s);
        const o = keep(expr(tg.obj)), i = expr(tg.idx); let x = storable(s.value); if (x.own) x = { ...x, v: fresh(x.v, tg.obj.ty.of), own: false }; elemAt(tg.obj, tg.idx, o, i);   // parked: the check may fail
        call('void', '@sprout_set_elem', `ptr ${o.v}, i64 ${i.v}, ptr ${x.v}, i8 ${cc(tg.obj.ty.of)}, i1 ${x.own ? 1 : 0}`); return;
      }
      if (tg.kind === 'Ident') {
        const type = ty(tg.rec.type, s); const sl = slot(tg.rec, type);
        if (tg.rec.global && !(quick && quick.at.has(tg.rec))) txLog(type === 'i1' ? 1 : 0, sl, 0);
        let cur = null; if (s.op !== '=') { cur = t(); emit(`${cur} = load ${type}, ptr ${sl}`); }
        emit(`store ${type} ${rhs(s, cur, type)}, ptr ${sl}`); return;
      }
      if (tg.kind === 'Index' && tg.obj.ty && tg.obj.ty.k === 'map') {
        const vt = tg.obj.ty.of, et = ty(vt, s); ty(tg.obj.ty, s); const m = keep(expr(tg.obj)), k = expr(tg.idx); if (busy && tg.idx.ty.k === 'str') held(k.v, tg.idx.ty);
        const d = strConst(desc(vt, s)), put = (p, v) => { remember('%MAP', m.v, () => call('void', '@sprout_map_note', `ptr ${m.v}, ptr ${p}`)); emit(`store i64 ${v}, ptr ${p}`); };
        if (s.op === '=') {      // the value first, then the slot, as on the JS backend
          const at = twin(tg, s.value, m, k), find = () => call('ptr', '@sprout_map_slot', `ptr ${m.v}, ptr ${k.v}, ptr ${d}`), place = () => {
            if (!at) return find();
            const p = t(), c = t(), q = t(), make = L('mk.make'), have = L('mk.have'); emit(`${p} = load ptr, ptr ${at}`); emit(`${c} = icmp eq ptr ${p}, null`); emit(`br i1 ${c}, label %${make}, label %${have}`);
            label(make); emit(`store ptr ${find()}, ptr ${at}`); emit(`br label %${have}`); label(have); emit(`${q} = load ptr, ptr ${at}`); return q;
          };
          if (cnt(vt)) {
            const x = storable(s.value); setValue(m.v, place(), x, vt); return;
          }
          const nv = toBits(rhs(s, null, et), et); put(place(), nv); return;
        }
        const p = mapAt(m, k, s);
        const x = t(); emit(`${x} = load i64, ptr ${p}`); const cur = fromBits(x, et);
        const again = () => (busy ? call('ptr', '@sprout_map_slot', `ptr ${m.v}, ptr ${k.v}, ptr ${d}`) : p);   // the value's code may have grown the table
        { const nv = toBits(rhs(s, cur, et), et); put(again(), nv); return; }
      }
      if (tg.kind === 'Index') {
        const o = keep(expr(tg.obj)), i = expr(tg.idx), at = () => elemAt(tg.obj, tg.idx, o, i);
        let early = null;             // a plain `=` works its value out first; `+=` reads the element first
        if (s.op === '=') { const vt = tg.obj.ty.k === 'bytes' ? 'i64' : boolArr(tg.obj.ty) ? 'i1' : ty(tg.obj.ty.of, tg.obj); early = rhs(s, null, vt); }
        let ep = at();
        const value = (cur, type) => { if (early !== null) return early; const v = rhs(s, cur, type); if (busy) ep = at(); return v; };
        if (ep.kind === 'bytes') {
          let cur = null; if (s.op !== '=') { const x = t(); cur = t(); emit(`${x} = load i8, ptr ${ep.p}`); emit(`${cur} = zext i8 ${x} to i64`); }
          const v = value(cur, 'i64'); const tr = t(); emit(`${tr} = trunc i64 ${v} to i8`);
          if (!noLog(tg.obj)) remember('%VBF', ep.vb, () => call('void', '@sprout_tx_log', `i32 1, ptr ${ep.p}, i64 ${asInt(ep.vb)}, i8 0`));
          emit(`store i8 ${tr}, ptr ${ep.p}`); return;
        }
        if (ep.bits) {                 // (an `=`: planPacked allows nothing else)
          const ins = (x) => { const r = t(); emit(`${r} = ${x}`); return r; }, m = ins(`shl i8 1, ${bitAt(ep.i)}`), x = ins(`load i8, ptr ${ep.p}`), v = value(null, 'i1');
          const on = v !== 'false' && ins(`or i8 ${x}, ${m}`), off = v !== 'true' && ins(`and i8 ${x}, ${ins(`xor i8 ${m}, -1`)}`);
          emit(`store i8 ${!on ? off : !off ? on : ins(`select i1 ${v}, i8 ${on}, i8 ${off}`)}, ptr ${ep.p}`); return;
        }
        if (ep.kind === 'bools') {
          const cur = s.op !== '=' ? loadBool(ep.p) : null;
          const v = value(cur, 'i1'), z = t(); emit(`${z} = zext i1 ${v} to i8`);
          if (!noLog(tg.obj)) txLog(2, ep.arr, ep.i); emit(`store i8 ${z}, ptr ${ep.p}`); return;
        }
        const of = tg.obj.ty.of, n = slotsOf(of), nv = value(s.op !== '=' ? getRaw(ep.p, of) : null, ep.elt);
        if (!noLog(tg.obj)) txLogs(2, ep.arr, slotAt(ep.i, n, 0), n); putRaw(ep.p, of, nv); return;
      }
      no('only variables, elements and fields can be assigned natively', s);
    }

    function walkNodes(n, visit) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach((x) => walkNodes(x, visit)); return; }
      if (n.kind) visit(n);
      for (const k in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck'].includes(k) && n[k] && typeof n[k] === 'object') walkNodes(n[k], visit);
    }
    // True if running f can't drop the last reference to anything that existed before the call: it (and
    // everything it calls) assigns only its own locals and plain numbers inside arrays and structs.
    const freeing = new Map();
    function freesNothing(f) {
      if (freeing.has(f)) return freeing.get(f);
      const seen = new Set([f]), todo = [f]; let ok = true;
      while (ok && todo.length) walkNodes(todo.pop().body, (n) => {
        if (!ok) return;
        if (n.kind === 'Assign') {
          const g = n.target;
          if (g.kind === 'Ident') { if (!g.rec || ((g.rec.global || g.rec.inout || g.rec.byRef) && !flat(g.rec.type))) ok = false; }
          else if (g.kind === 'Field') { if (!g.ty || cnt(g.ty)) ok = false; }       // a number, or a flat struct: where it is stays the same
          else if (!(g.kind === 'Index' && g.obj.ty && (g.obj.ty.k === 'bytes' || (g.obj.ty.k === 'arr' && !cnt(g.obj.ty.of))))) ok = false;
        } else if (n.kind === 'Call') {
          const c = n.callee;
          if (c.builtin) { const b = Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name] : null; if (!b || !((b[2] || []).includes('pure') || c.name === 'print' || c.name === 'now')) ok = false; }
          else {
            const r = c.kind === 'Ident' ? c.rec : c.modRec;
            if (!r || r.kind !== 'fn' || !r.fn) ok = false; else if (!seen.has(r.fn)) { seen.add(r.fn); todo.push(r.fn); }
          }
        } else if (n.kind === 'Ref' ? !flat(n.ty) : ['Lambda', 'Arena', 'Unsafe', 'Sync', 'Race', 'Spawn'].includes(n.kind) || (n.kind === 'For' && n.byRef && !flat(n.rec.type))) ok = false;
      });
      freeing.set(f, ok); return ok;
    }
    function fnDef(f) {
      const sure = (e) => about(f).sure(e), firm = V.planFirm(f, { sure, within: V.places(prog, f, true).within, placed: V.places(prog, f, true).placed, risks: (there, calls) => V.risks(f.body, { ...about(f), sure: (e) => sure(e) || there(e), calls: (e) => (calls.has(e) ? cant(e) : allDeeds(e)) }) });
      if (!firm) { define(f, null); return; }
      const before = new Set(names.keys()); fns.push(fnText(f, null, null, firm).join('\n')); for (const [rec, name] of names) if (name[0] === '%' && !before.has(rec)) names.delete(rec);
      define(f, firm);
    }
    // firm: this is the copy that can't fail (V.planFirm)
    function define(f, firm) {
      const self = V.selfCalls(f);
      if (!self) { fns.push(fnText(f, null, firm).join('\n')); return; }
      // A small function that calls itself: copies of it, inlined into it, stand in for its calls, so there are fewer calls for the
      // same work. (LLVM doesn't inline a function into itself.) Where there's no room for another copy, `first` goes before the call.
      // (What's added to its name begins with a `$`, which no name in a program can have: a module can be called like this function.)
      const me = `@${nameOf(f.rec, 'sprout.')}${firm ? '$firm' : ''}`, before = new Set(names.keys()), first = self.first && fnText({ ...f, of: f, body: self.first }, { rec: f.rec, quick: true }, firm);
      for (const [rec, name] of names) if (name[0] === '%' && !before.has(rec)) names.delete(rec);   // the function itself has its own slots
      const text = fnText(f, { rec: f.rec, by: self.steps }, firm), lines = text.length, end = first ? `${me}$first` : me;
      const head = (x, own) => x.replace(`${me}(`, () => `${own}(`).replace(/ \{$/, own === me ? ' {' : ' alwaysinline {');
      const copy = (own, to) => { fns.push(text.map((x, i) => (i === 0 ? head(x, own) : x.includes(me) ? x.split(`${me}(`).join(`${to(0)}(`).replace(/(@\S+)\$d(\d+)\(/g, (w, n, d) => (n === me ? `${to(+d)}(` : w)) : x)).join('\n')); };
      if (first) fns.push(first.map((x, i) => (i === 0 ? head(x, end) : x)).join('\n'));
      if (self.steps && lines < 110) {   // fewer copies where each does more than a few sums
        const busy = text.some((x) => / call /.test(x) && !/@llvm\.|@sprout_overflow\(|@sprout_no_int\(/.test(x) && !x.includes(`${me}(`) && !x.includes(`${me}$d`));
        const most = V.countDown([...self.steps.values()], (busy ? 2000 : 6000) / (lines + (first ? first.length : 0))), todo = [most], seen = new Set(todo);
        if (most > 0) {
          for (const k of todo) copy(k === most ? me : `${me}$r${k}`, (d) => { if (d > k) return end; if (!seen.has(k - d)) { seen.add(k - d); todo.push(k - d); } return `${me}$r${k - d}`; });
          return;
        }
      }
      const levels = self.calls.length > 3 ? 0 : lines < 70 ? 3 : lines < 160 ? 2 : lines < 320 ? 1 : 0;
      for (let k = 0; k <= levels; k++) copy(k ? `${me}$r${k}` : me, () => (k < levels ? `${me}$r${k + 1}` : end));
    }
    // self: for a function that calls itself. { rec, by: how far each call goes down, quick: this is only `first` }
    // firm: this is the copy that can't fail. ask: this is the other one, that first asks whether that copy can run
    function fnText(f, self, firm, ask) {
      return vouching(firm ? firm.known : [], () => textOf(f, self, firm, ask));
    }
    function textOf(f, self, firm, ask) {
      V.planPacked(f);
      if (f.effects.includes('suspends')) no(`<suspends> functions aren't native yet`, f);
      const ret = ty(f.sig.ret, f);
      F = newF(ret, f.effects.includes('fails')); F.self = self; F.fn = f.of || f; F.firm = firm || null;
      F.exitL = 'fn.exit'; F.retType = f.sig.ret;
      if (ret !== 'void') { F.retSlot = '%ret.slot'; F.entry.push(`  %ret.slot = alloca ${ret}`, `  store ${ret} ${zero(ret)}, ptr %ret.slot`); }
      const ps = f.params.map(p => ({ p, pt: (ty(p.type, p), isRef(p.rec) ? 'ptr' : ty(p.type, p)) }));
      // Parameters hold their own reference for the call (inout ones too: the box stays alive), unless the caller's is enough.
      const quick = !!self && !!self.quick; F.lent = lentOf(F.fn); F.borrowed = new Set(F.lent.keys());
      const argOf = ({ p, pt }) => `${pt} %arg.${p.name}`;
      if (ask) {
        const at = (rec) => `%arg.${f.params.find((p) => p.rec === rec).name}`, test = tester(at, at), yes = L('firm'), no = L('whole'); test.places(ask.known);
        emit(`br i1 ${test.all()}, label %${yes}, label %${no}`); label(yes); const r = call(ret, `@${nameOf(f.rec, 'sprout.')}$firm`, ps.map(argOf).join(', ')); emit(ret === 'void' ? 'ret void' : `ret ${ret} ${r}`); label(no);
      }
      if (quick) for (const { p } of ps) if (cnt(p.type)) F.borrowed.add(p.rec);      // (`first` is over once it makes the call)
      ps.forEach(({ p, pt }) => {
        const sl = slot(p.rec, pt);
        if (cnt(p.type) && !lent(p.rec)) F.body.push(`  call void @sprout_retain(ptr %arg.${p.name}, i8 ${cc(p.type)})`, `  store ptr %arg.${p.name}, ptr ${sl}`);   // the slot is still null
        else F.body.push(`  store ${pt} %arg.${p.name}, ptr ${sl}`);
      });
      // How long a list is and where it keeps its elements is read once, if nothing in here makes one longer or shorter, calls included. (As far
      // as clang knows, a call could change anything.) Bytes never change either.
      if (!quick) { const steady = !V.resizes(f.body); for (const { p } of ps) { const a = `%arg.${p.name}`; if (p.type.k === 'bytes') F.heads.set(p.rec, { len: blen(a), data: bdata(a) }); else if (steady && p.type.k === 'arr') F.heads.set(p.rec, { len: alen(a), data: adata(a) }); } }
      for (const c of f.requires || []) checkClause(c, 'requires', f.name);
      // A parameter aliases the caller's struct; copy it if this body could change that struct.
      ps.forEach(({ p }) => {
        if (p.inout || p.type.k !== 'struct' || flat(p.type) || lent(p.rec) || !V.mayChange(f.body, p.type, structDefs)) return;
        const sl = slot(p.rec, 'ptr'); const v = t(); emit(`${v} = load ptr, ptr ${sl}`); setSlot(sl, { v: clone(v, p.type), own: true }, p.type);
      });
      const stmts = f.body.stmts;
      stmts.forEach((s, i) => {
        const last = i === stmts.length - 1;
        if (last && s.kind === 'ExprStmt' && ret !== 'void' && s.expr.ty && s.expr.ty.k !== 'void') {
          const rs = alloca(ret);
          if (cnt(f.sig.ret)) takers.set(rs, cpRet); giveTo(s.expr, rs, ret, s);
          if (!F.term) { const r = t(); emit(`${r} = load ${ret}, ptr ${rs}`); retVia({ v: r, t: ret, own: true }, f.sig.ret); }
        } else stmt(s);
      });
      if (!F.term) retVia(null);
      // exit: release every counted local, parameter and parked temporary, then return
      label(F.exitL);
      // ensures: checked once, here, on the way out of a successful call (failures exit here too)
      if ((f.ensures || []).some(c => !c.proven)) {
        const fl = t(), chk = L('ens.chk'), done = L('ens.done');
        emit(`${fl} = load i1, ptr @sprout_.failed`); emit(`br i1 ${fl}, label %${done}, label %${chk}`);
        label(chk);
        if (ret !== 'void' && f.resultRec) { const r = t(); emit(`${r} = load ${ret}, ptr %ret.slot`); const rs = slot(f.resultRec, ret); retainV(r, f.retType || f.sig.ret); emit(`store ${ret} ${r}, ptr ${rs}`); }   // `result` holds its own reference, like any variable
        for (const c of f.ensures) checkClause(c, 'ensures', f.name);
        emit(`br label %${done}`); label(done);
      }
      for (const { s: sl, c } of F.counted) { if (c === HELD) { letGo(sl, c); continue; } const v = t(); emit(`${v} = load ptr, ptr ${sl}`); release(v, c, slotTypes.get(sl)); }
      if (ret === 'void') emit('ret void'); else { const r = t(); emit(`${r} = load ${ret}, ptr %ret.slot`); emit(`ret ${ret} ${r}`); }
      // internal: only this program calls it, so clang can see what it's called with. (`run(10)`: then n is 10, and a loop up to n ten rounds)
      const head = `define internal ${ret} @${nameOf(f.rec, 'sprout.')}${firm ? '$firm' : ''}(${ps.map(({ p, pt }) => `${pt}${isRef(p.rec) ? ` nonnull align 8 dereferenceable(${8 * slotsOf(p.type)})` : headAttr(p.type)} %arg.${p.name}`).join(', ')}) {`;
      return [head, 'entry:', ...F.entry, ...F.body, '}'];
    }

    // Functions: all those that something calls. (Nobody can call the others from outside, as on the web.)
    const allFns = [];
    const walk = (stmts) => stmts.forEach(s => {
      if (s.kind === 'Fn') { if (s.rec && s.rec.reachable) allFns.push(s); walk(s.body.stmts); }
      if (s.kind === 'Import' && s.module && !s.module.walked) { s.module.walked = true; walk(s.module.body); }
    });
    walk(prog.body);
    allFns.forEach(fnDef);
    F = newF('i32', false); F.fn = V.mainOf(prog); V.planPacked(F.fn); F.lent = lentOf(F.fn); F.borrowed = new Set(F.lent.keys());
    prog.body.forEach(s => stmt(s));
    if (!F.term) {   // tidy up main's parked temporaries (and the program's globals)
      for (const { s: sl, c } of [...F.counted, ...countedGlobals]) { if (c === HELD) { letGo(sl, c); continue; } const v = t(); emit(`${v} = load ptr, ptr ${sl}`); call('void', '@sprout_release', `ptr ${v}, i8 ${c}`); }
      emit('ret i32 0');
    }
    fns.push(['define i32 @main() {', 'entry:', '  call void @sprout_start()', ...F.entry, ...F.body, '}'].join('\n'));

    const rt = [
      '%VB = type { i64, ptr, i64, ptr }', '%VA = type { i64, i64, ptr }', '%VAF = type { i64, i64, ptr, i64, ptr, i64, i64 }', '%VBF = type { i64, ptr, i64, ptr, i64 }', '%MAP = type { i64, i64, i64, ptr, ptr, i64, i64, ptr, i64, i64 }',
      ...flatTypes.values(), '@sprout_.failed = internal global i1 0',
      // One more place that has a text, and one less: what sprout_retain and sprout_release do, for LLVM to put in place of the call. (A count
      // below zero: it's never freed.)
      `define internal void @sprout_.free(ptr %p, i8 %c) nounwind alwaysinline {
  %n = icmp eq ptr %p, null
  br i1 %n, label %end, label %some
some:
  call void @sprout_release(ptr %p, i8 %c)
  br label %end
end:
  ret void
}`, `define internal void @sprout_.keep(ptr %p) nounwind {
  %n = icmp eq ptr %p, null
  br i1 %n, label %end, label %some
some:
  %c = getelementptr inbounds i8, ptr %p, i64 -48
  %r = load i64, ptr %c
  %m = icmp slt i64 %r, 0
  br i1 %m, label %end, label %more
more:
  %k = add nsw i64 %r, 1
  store i64 %k, ptr %c
  ret void
end:
  ret void
}`, `define internal void @sprout_.drop(ptr %p) nounwind {
  %n = icmp eq ptr %p, null
  br i1 %n, label %end, label %some
some:
  %c = getelementptr inbounds i8, ptr %p, i64 -48
  %r = load i64, ptr %c
  %m = icmp sgt i64 %r, 1
  br i1 %m, label %less, label %last
less:
  %k = add nsw i64 %r, -1
  store i64 %k, ptr %c
  ret void
last:
  %o = icmp eq i64 %r, 1
  br i1 %o, label %free, label %end
free:
  call void @sprout_str_gone(ptr %p)
  ret void
end:
  ret void
}`, 'declare void @sprout_str_gone(ptr) nounwind',
      'declare void @sprout_contract_fail(ptr) noreturn cold', 'declare void @sprout_overflow(i32, i64, i64, i64) noreturn cold', 'declare void @sprout_no_int(i32, double, i64) noreturn cold',
      'declare { i64, i1 } @llvm.sadd.with.overflow.i64(i64, i64)', 'declare { i64, i1 } @llvm.ssub.with.overflow.i64(i64, i64)', 'declare { i64, i1 } @llvm.smul.with.overflow.i64(i64, i64)', 'declare void @sprout_print_i(i64)', 'declare void @sprout_print_f(double)', 'declare void @sprout_print_b(i1)',
      'declare void @sprout_start()', 'declare void @sprout_print_s(ptr)', 'declare void @sprout_print_bytes(ptr)', 'declare void @sprout_print_arr(ptr, ptr)', 'declare void @sprout_sp()', 'declare void @sprout_nl()',
      'declare ptr @sprout_str_concat(ptr, ptr)', 'declare ptr @sprout_str_cat(i64, ptr, i64)', 'declare ptr @sprout_str_cat_int(ptr, i64)', 'declare i64 @sprout_put_int(ptr, i64)', 'declare void @sprout_put_text(ptr, ptr, i64)', 'declare ptr @sprout_str_from(ptr, i64, i64)', 'declare i32 @sprout_str_cmp(ptr, ptr)',
      'declare ptr @sprout_str_of_int(i64)', 'declare ptr @sprout_str_of_float(double)', 'declare ptr @sprout_str_of_bool(i1)',
      'declare ptr @sprout_str_slice(ptr, i64, i64)', 'declare ptr @sprout_ptr_str(ptr)', 'declare ptr @sprout_ptr_cell(ptr)',
      'declare ptr @sprout_str_replace(ptr, ptr, ptr)', 'declare ptr @sprout_str_trim(ptr)', 'declare ptr @sprout_str_lower(ptr)', 'declare ptr @sprout_str_upper(ptr)',
      'declare i1 @sprout_str_starts_with(ptr, ptr)', 'declare i1 @sprout_str_ends_with(ptr, ptr)', 'declare ptr @sprout_str_repeat(ptr, i64)',
      'declare ptr @sprout_str_split(ptr, ptr)', 'declare ptr @sprout_str_part(ptr, ptr, ptr)', 'declare ptr @sprout_str_join(ptr, ptr)', 'declare i64 @sprout_str_find(ptr, ptr)',
      'declare ptr @sprout_bytes_new(i64)', 'declare ptr @sprout_bytes_from_arr(ptr)', 'declare ptr @sprout_bytes_of(ptr)', 'declare ptr @sprout_text(ptr)',
      'declare ptr @sprout_bytes_slice(ptr, i64, i64)', 'declare ptr @sprout_bytes_concat(ptr, ptr)', 'declare i1 @sprout_bytes_eq(ptr, ptr)',
      'declare ptr @sprout_bytes_from_ptr(ptr, i64)', 'declare ptr @sprout_read_file(ptr)', 'declare ptr @sprout_map_file(ptr)', 'declare i1 @sprout_py_exec(ptr)', 'declare i1 @sprout_py_set(ptr, ptr)', 'declare ptr @sprout_py_eval(ptr, i1)', 'declare ptr @sprout_py_error()', 'declare void @sprout_write_file(ptr, ptr)',
      'declare void @sprout_write_file_str(ptr, ptr)', 'declare i1 @sprout_exists(ptr)',
      'declare ptr @sprout_struct_new(i64, ptr)', 'declare ptr @sprout_struct_clone(ptr)', 'declare void @sprout_box_free(ptr) nounwind', `@sprout_pool = external global [${V.POOLED + 1} x ptr]`, '@sprout_.pools = internal constant i1 1', 'declare void @sprout_struct_set(ptr, ptr, ptr, i1)', 'declare ptr @sprout_arr_fill_structs(i64, ptr, ptr)',
      'declare i64 @sprout_arena_enter()', 'declare void @sprout_arena_exit(i64)', 'declare ptr @sprout_arena_keep(ptr, i8, i1)', 'declare void @sprout_field_init(ptr, i64, ptr, i8, i1)', 'declare void @sprout_set_out(ptr, ptr, i8, i1)', 'declare void @sprout_set_logged_keep(ptr, ptr, i8, i1, ptr)',
      'declare void @sprout_retain(ptr, i8)', 'declare void @sprout_release(ptr, i8)', 'declare void @sprout_set(ptr, ptr, i8, i1)', 'declare void @sprout_set_logged(ptr, ptr, i8, i1, ptr)',
      'declare void @sprout_set_elem(ptr, i64, ptr, i8, i1)', 'declare void @sprout_arr_set_desc(ptr, ptr)', 'declare ptr @sprout_arr_fill_c(i64, ptr, ptr)', 'declare i64 @sprout_arr_pop_c(ptr, i8)', 'declare ptr @sprout_arr_new(i64)', 'declare ptr @sprout_arr_fill(i64, i64)', 'declare void @sprout_arr_push(ptr, i64)',
      'declare ptr @sprout_arr_new_w(i64, i64)', 'declare ptr @sprout_arr_fill_w(i64, i64, i64)', 'declare void @sprout_arr_push_b(ptr, i64)', 'declare void @sprout_arr_room(ptr, i64)', 'declare ptr @sprout_arr_ahead(ptr, i64, i64, i1 zeroext)', 'declare void @sprout_arr_added(ptr, ptr, i64, i1 zeroext)', 'declare ptr @sprout_arr_fill_n(i64, ptr, i64)', 'declare i64 @sprout_bits_fill(ptr, i64, i64, i64, i1 zeroext)', 'declare ptr @sprout_bits_open(ptr, i64)', 'declare ptr @sprout_arr_as_bools(ptr)',
      '@sprout_tx_depth = external global i64', '@sprout_tx_inner = external global i64', 'declare i64 @sprout_tx_enter()', 'declare void @sprout_tx_ok()', 'declare void @sprout_tx_undo(i64)', 'declare void @sprout_arr_whole(ptr)', 'declare void @sprout_tx_log(i32, ptr, i64, i8) memory(read, inaccessiblemem: readwrite) nounwind', 'declare void @sprout_tx_log_bytes(ptr, ptr, i64) memory(read, inaccessiblemem: readwrite) nounwind', 'declare void @sprout_tx_log_piece(ptr, ptr, i64)', 'declare void @sprout_tx_log_slots(i32, ptr, i64, i64) memory(read, inaccessiblemem: readwrite) nounwind', 'declare void @sprout_tx_log_push(ptr, i64) memory(read, inaccessiblemem: readwrite) nounwind',
      'declare i64 @sprout_to_int(ptr, ptr)', 'declare double @sprout_to_float(ptr, ptr)',
      // strings, maps, text of values (the text runtime)
      'declare i1 @sprout_val_eq(i64, i64, ptr)', 'declare i1 @sprout_str_eq(ptr, ptr)', 'declare ptr @sprout_str_grow(ptr, i64, ptr, i64, i64)', 'declare i64 @sprout_str_hold(ptr, ptr)', 'declare void @sprout_str_unheld(ptr)', 'declare void @sprout_str_back(ptr, i64)', 'declare ptr @sprout_str_at(ptr, i64)', 'declare ptr @sprout_str_next(ptr, ptr)', 'declare i64 @sprout_str_bytes(ptr)',
      'declare ptr @sprout_str_char(i64)', 'declare i64 @sprout_str_code(ptr)', 'declare i64 @sprout_str_parse_int(ptr, i64)', 'declare double @sprout_str_number(ptr)',
      'declare ptr @sprout_str_of_float_js(double)', 'declare ptr @sprout_str_of_val(i64, ptr)', 'declare ptr @sprout_join_vals(ptr, ptr, ptr)', 'declare void @sprout_fail_die(ptr)',
      'declare ptr @sprout_map_new()', 'declare ptr @sprout_map_get(ptr, ptr)', 'declare i1 @sprout_map_has(ptr, ptr)', 'declare ptr @sprout_map_slot(ptr, ptr, ptr)', 'declare void @sprout_map_note(ptr, ptr)', 'declare void @sprout_map_store(ptr, ptr, ptr, i8, i1)', 'declare void @sprout_map_remove(ptr, ptr)',
      'declare ptr @sprout_map_walk(ptr, ptr, ptr)', 'declare void @sprout_arr_sort(ptr, i8)', 'declare i64 @sprout_map_len(ptr)', 'declare ptr @sprout_map_keys(ptr)', 'declare ptr @sprout_map_values(ptr)', 'declare ptr @sprout_arr_concat(ptr, ptr)', 'declare ptr @sprout_arr_slice(ptr, i64, i64)',
    ];
    const tbaa = ['!911 = !{i64 0, i64 1152921504606846976}', '!910 = !{!"branch_weights", i32 1, i32 1000000}', '!913 = !{}', '!912 = !{!"branch_weights", i32 1000000, i32 1}', '!900 = !{!"sprout.tbaa"}', '!904 = !{!"sprout.hdr", !900, i64 0}', '!905 = !{!"sprout.elt", !900, i64 0}', '!906 = !{!"sprout.txd", !900, i64 0}',
      '!901 = !{!904, !904, i64 0}', '!902 = !{!905, !905, i64 0}', '!903 = !{!906, !906, i64 0}'];
    // C expects a bool argument to fill its register; without `zeroext` the bits above the first are whatever was there
    const abi = (d) => (/^declare .*@llvm\./.test(d) ? d : d.replace(/\(.*\)/, (ps) => ps.replace(/\bi1\b(?! zeroext)/g, 'i1 zeroext')));
    const ir = ['; generated by the Sprout compiler', ...rt.map(abi), ...globals, ...boxes.text(), "", ...[...decls].map(abi), ...laneFns, '', ...fns.map(outside), '', ...tbaa, ...scopeMeta, ''].join('\n');
    return { ir, libs: [...libs] };
  }
  const fmtF = (x) => { const s = x.toExponential(16); return s.replace(/e\+?/, 'e'); };

  // The code outside functions is a function too: `main`. What it declares is there for every function, but a variable that no function
  // mentions is as good as one of main's own, and while f runs, that's what it is.
  V.mainOf = (prog) => ({ kind: 'Fn', name: 'main', params: [], effects: [], body: { kind: 'Block', stmts: prog.body.filter((s) => !['Fn', 'Struct', 'Enum', 'Import'].includes(s.kind)) } });
  V.withOwn = (prog, f) => {
    const used = new Set(), mine = new Set(), skip = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
    const look = (n, inside) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) look(x, inside); return; }
      if (n.kind === 'Fn' && !(n.rec && n.rec.reachable)) return;      // (nobody calls it)
      if (n.kind === 'Fn' || n.kind === 'Lambda') inside = true;
      for (const r of [n.rec, ...(n.recs || [])]) if (r && !r.kind && r.global) { if (inside) used.add(r); else if (n.kind !== 'Ident') mine.add(r); }
      for (const k in n) if (!skip.has(k)) look(n[k], inside);
    };
    look(prog.body, false); const own = [...mine].filter((r) => !used.has(r));
    for (const r of own) r.global = false; V.treeChanged(); try { return f(); } finally { for (const r of own) r.global = true; V.treeChanged(); }
  };
  function nativeReport(prog) {
    try { const { ir, libs } = V.withOwn(prog, () => V.withMiddles(prog, () => V.onlyCalled(prog, () => genLLVM(prog)))); return { ok: true, ir, libs }; }
    catch (e) { if (e instanceof NotNative) return { ok: false, reason: e.message, line: e.line, file: e.file }; throw e; }
  }

  // The C runtime linked into native binaries (C ABI, libc only).
  // 10^(-292) ... 10^324, each as 128 bits [high, low] with the top bit set, rounded up (see `shortest`)
  const POW10 = Array.from({ length: 617 }, (_, i) => {
    const e = i - 292, p = 10n ** BigInt(Math.abs(e)); let n;
    const len = p.toString(2).length;
    if (e >= 0) n = len <= 128 ? p << BigInt(128 - len) : -(-p >> BigInt(len - 128));
    else { const top = 1n << BigInt(len + 127); n = (top + p - 1n) / p; }          // 10^-e isn't a power of two, so this has exactly 128 bits
    return `{0x${(n >> 64n).toString(16)}ULL,0x${(n & 0xffffffffffffffffn).toString(16)}ULL}`;
  }).join(',');
  const THREE = Array.from({ length: 1000 }, (_, i) => { const s = String(i).padStart(3, '0'); return `0x${((s.charCodeAt(0) | s.charCodeAt(1) << 8 | s.charCodeAt(2) << 16 | (3 - String(i).length) * 8 << 24) >>> 0).toString(16)}`; }).join(',');
  const C_RUNTIME = String.raw`#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <errno.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
typedef struct VB { int64_t len; uint8_t *data; int64_t rc; struct VB *base; int64_t born; } VB;   /* born: tx clock at creation; a view inherits its source's */
#define SPROUT_MAPPED ((struct VB *)1)   /* base marker: data is a memory-mapped file, unmapped on free */   /* base: the bytes whose buffer a slice views (held), or null */
typedef struct { int64_t len, cap; int64_t *data; int64_t rc; const char *ed; int64_t born; int64_t w; } VA;   /* ed: element descriptor when elements are counted; born: tx clock at creation; w: bytes per element (8, 1 for [bool], 8 for each number of a flat struct): right as soon as there's room for any (cap > 0) */
static inline int64_t va_at(const VA *a, int64_t i){ return a->w == 1 ? ((const uint8_t *)a->data)[i] : a->data[i]; }
/* A flat struct (P<slots>:Name{...} in a descriptor) has no box: its numbers are right there, in slots of whatever holds it. Its "value" is where the first one is. */
static int64_t desc_slots(const char *d){ int64_t n = 0; if (*d != 'P') return 1; while (*++d != ':') n = n * 10 + (*d - '0'); return n; }
static inline int64_t slot_val(int64_t *at, const char *d){ return *d == 'P' ? (int64_t)(intptr_t)at : *at; }
static inline int64_t va_val(const VA *a, int64_t i, const char *d){ return *d == 'P' ? (int64_t)(intptr_t)((char *)a->data + i * a->w) : va_at(a, i); }
static inline void va_put(VA *a, int64_t i, int64_t v){ if (a->w == 1) ((uint8_t *)a->data)[i] = (uint8_t)(v != 0); else a->data[i] = v; }
/* All output goes through sprout_emit (text runtime, at the end), so str(x) can capture it. */
void sprout_emit(const char *p, int64_t n);
static void print_quoted(const char *s);
struct sprout_map; static void print_map(struct sprout_map *m, const char *d);
static int digits_u(char *o, uint64_t v){ char b[20]; int n = 0; do { b[n++] = '0' + v % 10; v /= 10; } while (v); for (int i = 0; i < n; i++) o[i] = b[n - 1 - i]; return n; }
static int fmt_i(char *o, int64_t v){ int m = v < 0; if (m) *o = '-'; return m + digits_u(o + m, m ? 0 - (uint64_t)v : (uint64_t)v); }
void sprout_print_i(int64_t x){ char b[24]; sprout_emit(b, fmt_i(b, x)); }
void sprout_print_b(_Bool b){ sprout_emit(b ? "true" : "false", b ? 4 : 5); }
void sprout_sp(void){ sprout_emit(" ", 1); }
void sprout_nl(void){ sprout_emit("\n", 1); }
/* The shortest decimal that reads back as exactly x (x > 0, finite): digits * 10^*e10, the closest one if
   there are several. This is Raffaello Giulietti's Schubfach method ("The Schubfach way to render
   doubles"): scale x and the two ends of its rounding interval by a power of ten in 128 bits, then try
   one digit fewer before settling. pow10_128[i] is 10^(i-292) scaled to 128 bits, rounded up. */
static const uint64_t pow10_128[617][2] = { ${POW10} };
static inline uint64_t round_odd(const uint64_t *g, uint64_t c){
  unsigned __int128 y = (unsigned __int128)g[0] * c + (uint64_t)(((unsigned __int128)g[1] * c) >> 64);
  return (uint64_t)(y >> 64) | ((uint64_t)y > 1);
}
static uint64_t shortest(double x, int *e10){
  uint64_t bits; memcpy(&bits, &x, 8);
  uint64_t frac = bits & 0xfffffffffffffULL; int be = (int)(bits >> 52) & 0x7ff;
  uint64_t c = be ? frac | (1ULL << 52) : frac; int q = (be ? be : 1) - 1075;
  int odd = c & 1, near = frac == 0 && be > 1;                      /* the gap below a power of two is half as wide */
  int k = (q * 1262611 - (near ? 524031 : 0)) >> 22, h = q + ((-k * 1741647) >> 19) + 1;
  const uint64_t *g = pow10_128[292 - k];
  uint64_t lo = round_odd(g, (4 * c - 2 + near) << h) + odd, v = round_odd(g, (4 * c) << h), hi = round_odd(g, (4 * c + 2) << h) - odd;
  uint64_t s = v / 4;
  if (s >= 10) { uint64_t t = s / 10; int a = lo <= 40 * t, b = 40 * t + 40 <= hi; if (a != b) { *e10 = k + 1; return t + b; } }
  *e10 = k;
  int a = lo <= 4 * s, b = 4 * s + 4 <= hi;
  if (a != b) return s + b;
  uint64_t mid = 4 * s + 2; return s + (v > mid || (v == mid && (s & 1)));
}
/* Numbers print exactly like JavaScript's String(x): shortest round-trip digits. */
static void fmt_js(char *out, size_t n, double x){
  if (x != x) { snprintf(out, n, "NaN"); return; }
  if (isinf(x)) { snprintf(out, n, x > 0 ? "Infinity" : "-Infinity"); return; }
  if (x == 0) { snprintf(out, n, "0"); return; }
  char dg[24], *o = out; int neg = x < 0, e10; uint64_t d = shortest(neg ? -x : x, &e10);
  while (d % 10 == 0) { d /= 10; e10++; }
  int nd = digits_u(dg, d), ex = nd - 1 + e10;
  if (neg) *o++ = '-';
  if (ex >= 21 || ex < -6) {
    *o++ = dg[0]; if (nd > 1) { *o++ = '.'; memcpy(o, dg + 1, nd - 1); o += nd - 1; }
    o += sprintf(o, "e%c%d", ex < 0 ? '-' : '+', ex < 0 ? -ex : ex);
  } else if (ex < 0) {
    *o++ = '0'; *o++ = '.'; for (int i = 0; i < -ex - 1; i++) *o++ = '0'; memcpy(o, dg, nd); o += nd;
  } else {
    for (int i = 0; i <= ex || i < nd; i++) { if (i == ex + 1) *o++ = '.'; *o++ = i < nd ? dg[i] : '0'; }
  }
  *o = 0;
}
/* A float on its own keeps ".0" on whole numbers, like the JS backend's print and str(). */
static void fmt_f(char *buf, size_t n, double x){
  if (x == floor(x) && fabs(x) < 9007199254740992.0) { memcpy(buf + fmt_i(buf, (int64_t)x), ".0", 3); return; }
  if (x == floor(x) && fabs(x) < 1e21) { snprintf(buf, n, "%.1f", x); return; }
  fmt_js(buf, n, x);
}
void sprout_print_f(double x){ char b[64]; fmt_f(b, sizeof b, x); sprout_emit(b, (int64_t)strlen(b)); }
void sprout_print_bytes(VB *b){
  char t[64]; sprout_emit("bytes[", 6);
  for (int64_t i = 0; i < b->len && i < 16; i++) sprout_emit(t, snprintf(t, sizeof t, i ? ", %d" : "%d", b->data[i]));
  if (b->len > 16) sprout_emit(t, snprintf(t, sizeof t, ", … %lld total", (long long)b->len));
  sprout_emit("]", 1);
}
static const char *skip_desc(const char *d){
  if (*d == 'a' || *d == 'm') return skip_desc(d + 1);
  if (*d != 'S' && *d != 'P') return d + (d[0] == 'E' && d[1] == '~' ? 2 : 1);
  while (*d != '{') d++; d++;
  while (*d != '}') { while (*d != '=') d++; d = skip_desc(d + 1); d++; /* ';' */ }
  return d + 1;
}
static void print_val(int64_t bits, const char *d){
  union { int64_t i; double f; void *p; } u; u.i = bits;
  if (*d == 'i') sprout_print_i(u.i);
  else if (*d == 'f') { char b[64]; fmt_js(b, sizeof b, u.f); sprout_emit(b, (int64_t)strlen(b)); }   /* nested: like JS String(x) */
  else if (*d == 'b') sprout_print_b(u.i != 0);
  else if (*d == 's') print_quoted(u.p); else if (*d == 'y') sprout_print_bytes(u.p);
  else if (*d == 'a') { VA *a = u.p; sprout_emit("[", 1); for (int64_t k = 0; k < a->len; k++) { if (k) sprout_emit(", ", 2); print_val(va_val(a, k, d + 1), d + 1); } sprout_emit("]", 1); }
  else if (*d == 'm') print_map(u.p, d + 1);
  else if (*d == 'E') {   /* an enum value: its case's own descriptor, Name.Case(field: value, ...) */
    int64_t *box = u.p; const char *q = (const char *)(intptr_t)box[-1] + 1;
    const char *nm = q; while (*q != '{') q++; sprout_emit(nm, q - nm);
    q++; while (*q != '=') q++; q = skip_desc(q + 1) + 1;   /* skip the case number */
    int any = *q != '}';
    if (any) sprout_emit("(", 1);
    for (int k = 1; *q != '}';) {
      if (k > 1) sprout_emit(", ", 2);
      const char *fn = q; while (*q != '=') q++; sprout_emit(fn, q - fn);
      sprout_emit(": ", 2); q++;
      print_val(slot_val(box + k, q), q); k += desc_slots(q); q = skip_desc(q) + 1;
    }
    if (any) sprout_emit(")", 1);
  }
  else if (*d == 'S' || *d == 'P') {
    int64_t *box = u.p; if (*d == 'P') while (*d != ':') d++; d++;
    const char *nm = d; while (*d != '{') d++; sprout_emit(nm, d - nm);
    sprout_emit("{", 1); d++;
    for (int k = 0; *d != '}';) {
      if (k) sprout_emit(", ", 2);
      const char *fn = d; while (*d != '=') d++; sprout_emit(fn, d - fn);
      sprout_emit(": ", 2); d++;
      print_val(slot_val(box + k, d), d); k += desc_slots(d); d = skip_desc(d) + 1;
    }
    sprout_emit("}", 1);
  }
}
/* == on values with a descriptor (enums, and what they hold) */
_Bool sprout_str_eq(const char *ap, const char *bp);
_Bool sprout_bytes_eq(VB *a, VB *b);
static _Bool sprout_map_eq(void *a, void *b, const char *d);
typedef struct { int64_t a, b; const char *d; } PAIR;
static void sprout_no_memory(void);
_Bool sprout_val_eq(int64_t a, int64_t b, const char *d){
  union { int64_t i; double f; void *p; } x, y;
  PAIR few[8], *wait = few; int64_t n = 0, room = 8;      /* structs and enum values still to be compared: a long row of pieces that hold each other takes no room on the stack */
  _Bool same = 1;
  for (;;) {
    x.i = a; y.i = b;
    switch (*d) {
      case 'i': case 'b': same = a == b; break;
      case 'f': same = x.f == y.f; break;
      case 's': same = sprout_str_eq(x.p, y.p); break;
      case 'y': same = sprout_bytes_eq(x.p, y.p); break;
      case 'a': { VA *p = x.p, *q = y.p; if (p == q) break; same = p->len == q->len; for (int64_t k = 0; same && k < p->len; k++) same = sprout_val_eq(va_val(p, k, d + 1), va_val(q, k, d + 1), d + 1); break; }
      case 'm': same = x.p == y.p || sprout_map_eq(x.p, y.p, d + 1); break;
      case 'S': case 'P': case 'E': {
        int64_t *p = x.p, *q = y.p; if (p == q && *d == 'E' && d[1] != '~') break;   /* a struct or an enum value is no more than what's in it: with a NaN there it isn't equal to anything */
        const char *r = *d == 'E' ? (const char *)(intptr_t)p[-1] : d;
        if (*d == 'E' && (p[0] != q[0])) { same = 0; break; }
        while (*r != '{') r++; r++;
        for (int k = 0; same && *r != '}';) {
          while (*r != '=') r++; r++;
          int64_t v = slot_val(p + k, r), w = slot_val(q + k, r);
          if (*r == 'E' || *r == 'S' || *r == 'P') {
            if (n == room) {
              PAIR *more = malloc((size_t)(room *= 2) * sizeof(PAIR)); if (!more) sprout_no_memory();
              memcpy(more, wait, (size_t)n * sizeof(PAIR)); if (wait != few) free(wait); wait = more;
            }
            wait[n++] = (PAIR){ v, w, r };
          } else same = *r == 'i' || *r == 'b' ? v == w : sprout_val_eq(v, w, r);
          k += desc_slots(r); r = skip_desc(r) + 1;
        }
        break;
      }
      default: same = 0;
    }
    if (!same || !n) break;
    n--; a = wait[n].a; b = wait[n].b; d = wait[n].d;
  }
  if (wait != few) free(wait);
  return same;
}
void sprout_print_arr(VA *a, const char *d){ union { int64_t i; void *p; } u; u.p = a; print_val(u.i, d); }
/* ---- reference counting: structs are boxes with a 2-slot header [count, descriptor] before
   the fields; arrays carry the count in their header. Every owner holds one reference. */
#define SPROUT_APART static __attribute__((noinline))       /* what happens rarely is kept apart from what happens all the time: see sprout_gone_any */
static int64_t sprout_tx_depth_;
#define TXD sprout_tx_depth_
/* Every tx_enter ticks the clock and records it for its depth. An array made after the innermost
   open failure context began didn't exist when any open context started, so no undo can need its
   old contents: writes to it skip the log (as in the JS backend). */
static int64_t sprout_tx_clk_;
int64_t sprout_tx_inner;   /* clock of the innermost open context; compiled code tests it inline */
#define VA_FRESH(a) (TXD && ((VA *)(a))->born >= sprout_tx_inner)
static int64_t sprout_fresh;                /* bytes got from the system since the outermost context began */
static void sprout_tx_look(void);           /* a good moment to do that: see sprout_tx_tidy */
static void **sprout_dfr; static char *sprout_dfc; static int64_t sprout_dfn, sprout_dfcap;
static void sprout_free_obj(void *p, char c);
int64_t *sprout_map_rc(void *m);
void sprout_map_free(void *m);
int64_t *sprout_str_rc(void *s);
void sprout_str_free(void *s);
static int64_t *sprout_rc_of(void *p, char c){ return c == 'S' || c == 'E' ? &((int64_t *)p)[-2] : c == 'm' ? sprout_map_rc(p) : c == 's' ? sprout_str_rc(p) : c == 'y' ? &((VB *)p)->rc : &((VA *)p)->rc; }
void sprout_retain(void *p, char c){ if (!p) return; int64_t *rc = sprout_rc_of(p, c); if (*rc >= 0) ++*rc; }   /* rc < 0: a string that is never freed */
void sprout_overflow(int op, int64_t a, int64_t b, int64_t line){
  fflush(stdout);
  if (op == 'n') fprintf(stderr, "integer overflow: -(%lld) doesn't fit in 64 bits (line %lld)\n", (long long)a, (long long)line);
  else fprintf(stderr, "integer overflow: %lld %c %lld doesn't fit in 64 bits (line %lld)\n", (long long)a, op, (long long)b, (long long)line);
  exit(3);
}
void sprout_no_int(int op, double x, int64_t line){
  char b[64]; fmt_f(b, sizeof b, x); fflush(stdout);
  fprintf(stderr, "integer overflow: %s(%s) doesn't fit in 64 bits (line %lld)\n", op == 'i' ? "int" : op == 'f' ? "floor" : "round", b, (long long)line);
  exit(3);
}
void sprout_contract_fail(const char *msg){ fflush(stdout); fprintf(stderr, "%s\n", msg); exit(3); }
static _Bool sprout_str_held(void *p);
static void sprout_let_go(void *p, char c);
void sprout_release(void *p, char c){
  if (!p) return;
  int64_t *rc = sprout_rc_of(p, c);
  if (*rc < 0 || --*rc > 0 || (c == 's' && sprout_str_held(p))) return;
  sprout_let_go(p, c);
}
/* A list may have lists in it that go with it, and so on. This many of them one inside the other, and the rest waits until those are done. */
#define SPROUT_DEEP 1000
static int sprout_deep; static void sprout_flush_deferred(void);
static void sprout_let_go(void *p, char c){
  if (c == 's') { sprout_free_obj(p, c); return; }
  if (TXD || sprout_deep > SPROUT_DEEP) {   /* inside a failure context there may be notes about it: it waits until those are gone, see utx_free. (Not so for a
                              string: the notes have a reference of their own to each one that they may bring back, and hold those that grew where they are.) */
    if (sprout_dfn == sprout_dfcap) { sprout_dfcap = sprout_dfcap ? sprout_dfcap * 2 : 64; sprout_dfr = realloc(sprout_dfr, sprout_dfcap * sizeof *sprout_dfr); sprout_dfc = realloc(sprout_dfc, sprout_dfcap); }
    sprout_dfr[sprout_dfn] = p; sprout_dfc[sprout_dfn++] = c; sprout_tx_look(); return;
  }
  sprout_deep++; sprout_free_obj(p, c);
  if (--sprout_deep == 0 && sprout_dfn) sprout_flush_deferred();
}
static inline int64_t *sprout_str_count(void *p);
void sprout_str_gone(void *p);
static inline void sprout_str_release(void *p){ if (!p) return; int64_t *rc = sprout_str_count(p); if (*rc > 1) --*rc; else if (*rc == 1) sprout_str_gone(p); }
static int counted_desc(const char *d){ return *d == 'S' || *d == 'E' || *d == 'a' || *d == 'm' || *d == 's' || *d == 'y'; }
static void release_bits(int64_t bits, const char *d){ if (counted_desc(d)) sprout_release((void *)(intptr_t)bits, *d); }
/* ---- small blocks ----
   Strings and short lists come in blocks of up to 512 bytes from lists of free ones, one list for every multiple of 16: much quicker than
   malloc and free. The first word of a free block points to the next, and whoever gives a block back says how big it was.
   16 bytes past the end of every block can be read. Build with -DSPROUT_NO_POOL for valgrind. */
#define SPROUT_SMALL 512
static void sprout_no_memory(void){ fputs("out of memory\n", stderr); exit(1); }
static void *sprout_huge(void *p, size_t n);
static void *sprout_spare[SPROUT_SMALL / 16 + 1];
static __attribute__((noinline)) void *sprout_carve(size_t k){       /* 64 new blocks of k times 16 bytes. Those of 64 bytes get a cache line each */
  static char *at, *end; static size_t grew = 1u << 14; size_t w = k * 16;
  if ((size_t)(end - at) < w * 64) {
    if (grew < 1u << 22) grew *= 2;
    char *m = malloc(grew + 80); if (!m) sprout_no_memory();
    sprout_huge(m, grew + 80); at = (char *)(((uintptr_t)m + 63) & ~(uintptr_t)63); end = at + grew;
  }
  char *m = at, *b = 0; at += w * 64;
  for (int i = 63; i >= 0; i--) { *(void **)(m + i * w) = b; b = m + i * w; }
  return b;
}
static inline void *sprout_take(size_t n){
#ifndef SPROUT_NO_POOL
  if (n <= SPROUT_SMALL) { size_t k = (n + 15) >> 4; void *p = sprout_spare[k]; if (!p) p = sprout_carve(k); sprout_spare[k] = *(void **)p; return p; }
#endif
  void *p = malloc(n + 16); if (!p) sprout_no_memory(); return sprout_huge(p, n);
}
static inline void sprout_give(void *p, size_t n){
#ifndef SPROUT_NO_POOL
  if (n <= SPROUT_SMALL) { size_t k = (n + 15) >> 4; *(void **)p = sprout_spare[k]; sprout_spare[k] = p; return; }
#endif
  free(p);
}
/* the elements of a list: n bytes, all zeros */
static int64_t *sprout_zeros(size_t n){
#ifndef SPROUT_NO_POOL
  if (n <= SPROUT_SMALL) return memset(sprout_take(n), 0, n);
#endif
  void *p = calloc(n, 1); if (!p) sprout_no_memory(); return sprout_huge(p, n);
}
static void sprout_data_give(VA *a){ if (a->data) sprout_give(a->data, (size_t)a->cap * (size_t)a->w); }
/* Small structs come from lists of free blocks of their own, one list for each number of fields: much quicker than malloc
   and free. The first word of a free block points to the next. Build with -DSPROUT_NO_POOL for valgrind. */
#define SPROUT_POOLED ${V.POOLED}
int64_t *sprout_pool[SPROUT_POOLED + 1];
void sprout_box_free(void *b){ free(b); }   /* one that isn't kept for another */
static void sprout_free_obj(void *p, char c){
  if (c == 'S' || c == 'E') ((void (**)(void *))(intptr_t)((int64_t *)p)[-1])[-1](p);   /* it knows itself: see boxes.js */
  else if (c == 'm') sprout_map_free(p);
  else if (c == 's') sprout_str_free(p);
  else if (c == 'y') { VB *b = p; if (b->base == SPROUT_MAPPED) munmap(b->data, b->len); else if (b->base) sprout_release(b->base, 'y'); else free(b->data); free(b); }
  else {
    VA *a = p;
    if (a->ed && *a->ed == 's') for (int64_t i = 0; i < a->len; i++) sprout_str_release((void *)(intptr_t)a->data[i]);
    else if (a->ed && counted_desc(a->ed)) for (int64_t i = 0; i < a->len; i++) release_bits(a->data[i], a->ed);
    sprout_data_give(a); sprout_give(a, sizeof *a);
  }
}
static void sprout_flush_deferred(void){ sprout_deep++; while (sprout_dfn && !TXD) { void *p = sprout_dfr[--sprout_dfn]; sprout_free_obj(p, sprout_dfc[sprout_dfn]); } sprout_deep--; }
/* ---- arenas: opt-in manual memory for hot code, arena { ... } ----
   While an arena is on, new structs and strings come from a bump allocator, carry rc = -2 (so
   retain and release skip them) and are all freed at once when the block that turned it on ends.
   Arrays, maps and bytes stay counted on the heap even inside an arena: they are shared and
   changeable, so copying one out would change what the program means. Structs (copied on every
   store anyway) and strings (never changed) are copied to the heap ("lifted") when they outlive the
   block: stored into anything on the heap, a global or an older variable, returned, or the block's
   value. Arena structs hold no counted references: a heap value stored in one is pinned (one
   reference, released when the block ends). The arena only turns on outside failure contexts, so
   the undo log never points into it; inside try/if/or, and inside another arena, the block is
   ordinary code. Build with -DSPROUT_ARENA_CHECK to free the memory at every exit (for valgrind). */
#define SPROUT_ARENA_RC (-2)
typedef struct sprout_chunk { struct sprout_chunk *next; int64_t size, used; char *base; } sprout_chunk;
static struct { int on; sprout_chunk *first, *cur; void **pin; char *pinc; int64_t npin, pincap, peak; } VAR;
static sprout_chunk *sprout_chunk_new(int64_t size){
  sprout_chunk *c = malloc(sizeof *c); if (c) c->base = malloc((size_t)size + 16);
  if (!c || !c->base) { fputs("out of memory\n", stderr); exit(1); }
  c->next = 0; c->size = size; c->used = 0; return c;
}
static void *sprout_arena_alloc(int64_t n){
  n = (n + 15) & ~(int64_t)15;
  sprout_chunk *c = VAR.cur;
  while (c->used + n > c->size) {
    if (!c->next) { int64_t sz = c->size * 2; while (sz < n) sz *= 2; c->next = sprout_chunk_new(sz); }
    c = c->next;
  }
  VAR.cur = c; void *p = c->base + c->used; c->used += n; return p;
}
static int sprout_in_arena(void *p, char c){
  if (!VAR.on || !p) return 0;
  if (c == 'S' || c == 'E') return ((int64_t *)p)[-2] == SPROUT_ARENA_RC;
  if (c == 's') return *sprout_str_rc(p) == SPROUT_ARENA_RC;
  return 0;
}
static int sprout_arena_mem(const void *slot){
  for (sprout_chunk *c = VAR.first; c; c = c->next) if ((const char *)slot >= c->base && (const char *)slot < c->base + c->used) return 1;
  return 0;
}
static void sprout_pin(void *v, char c, _Bool own){   /* a heap value an arena struct holds: keep it until the block ends */
  if (!v) return;
  if (!own) sprout_retain(v, c);
  if (VAR.npin == VAR.pincap) { VAR.pincap = VAR.pincap ? VAR.pincap * 2 : 64; VAR.pin = realloc(VAR.pin, VAR.pincap * sizeof *VAR.pin); VAR.pinc = realloc(VAR.pinc, VAR.pincap); }
  VAR.pin[VAR.npin] = v; VAR.pinc[VAR.npin++] = c;
}
char *sprout_str_lift(const char *p);
static void sprout_marks_drop(const char *p);
static int64_t *sprout_struct_heap(int64_t n, const char *d){
  int64_t *b;
#ifndef SPROUT_NO_POOL
  if (n <= SPROUT_POOLED) {
    if (!(b = sprout_pool[n])) {
      int64_t w = n + 2; char *m = malloc((size_t)w * 8 * 64); if (!m) { fputs("out of memory\n", stderr); exit(1); } sprout_fresh += w * 512;
      for (int k = 63; k >= 0; k--) { int64_t *x = (int64_t *)m + k * w; x[0] = (int64_t)(intptr_t)b; b = x; }
    }
    sprout_pool[n] = (int64_t *)(intptr_t)b[0];
    for (int64_t k = 0; k < n; k++) b[k + 2] = 0;
  } else
#endif
  { b = calloc((size_t)n + 2, 8); if (!b) { fputs("out of memory\n", stderr); exit(1); } }
  b[0] = 1; b[1] = (int64_t)(intptr_t)d; return b + 2;
}
void *sprout_arena_keep(void *v, char c, _Bool own);
/* A heap copy of a struct (+1): nested structs copied, arena strings lifted, the rest retained. */
static int64_t *sprout_struct_lift(int64_t *box){
  if (!box) return box;
  int n = 0; const char *d = (const char *)(intptr_t)box[-1], *q = d + 1; while (*q != '{') q++; q++;
  for (const char *r = q; *r != '}';) { while (*r != '=') r++; r++; n += desc_slots(r); r = skip_desc(r) + 1; }
  int64_t *c = sprout_struct_heap(n ? n : 1, d);
  for (int k = 0; *q != '}'; k++) {
    while (*q != '=') q++; q++;
    for (int64_t j = desc_slots(q); j > 1; j--) { c[k] = box[k]; k++; }      /* a flat struct: all of its numbers (the last one below) */
    if (*q == 'S') c[k] = (int64_t)(intptr_t)sprout_struct_lift((int64_t *)(intptr_t)box[k]);
    else if (counted_desc(q)) c[k] = (int64_t)(intptr_t)sprout_arena_keep((void *)(intptr_t)box[k], *q, 0);
    else c[k] = box[k];
    q = skip_desc(q) + 1;
  }
  return c;
}
/* The value as one that may outlive the arena: a +1 heap reference (lifted if it is in the arena). */
void *sprout_arena_keep(void *v, char c, _Bool own){
  if (sprout_in_arena(v, c)) return c == 'S' || c == 'E' ? (void *)sprout_struct_lift(v) : (void *)sprout_str_lift(v);
  if (!own) sprout_retain(v, c);
  return v;
}
int64_t sprout_arena_enter(void){
  if (VAR.on || TXD) return 0;
  if (!VAR.first) VAR.first = VAR.cur = sprout_chunk_new(64 << 10);
  VAR.on = 1; return 1;
}
void sprout_arena_exit(int64_t tok){
  if (!tok) return;
  VAR.on = 0; sprout_marks_drop(0);
  for (int64_t i = 0; i < VAR.npin; i++) sprout_release(VAR.pin[i], VAR.pinc[i]);
  VAR.npin = 0;
  int64_t used = 0;
  for (sprout_chunk *c = VAR.first; c; c = c->next) { used += c->used; c->used = 0; }
  if (used > VAR.peak) VAR.peak = used;
#ifdef SPROUT_ARENA_CHECK
  for (sprout_chunk *c = VAR.first, *nx; c; c = nx) { nx = c->next; free(c->base); free(c); }
  VAR.first = 0; free(VAR.pin); free(VAR.pinc); VAR.pin = 0; VAR.pinc = 0; VAR.pincap = 0;
#endif
  VAR.cur = VAR.first;
}
int64_t sprout_arena_peak(void){ return VAR.peak; }
#ifdef SPROUT_ARENA_STATS
__attribute__((destructor)) static void sprout_arena_stats(void){ fprintf(stderr, "arena: most memory used by one block: %lld bytes\n", (long long)VAR.peak); }
#endif
/* a struct literal's counted field: arena structs pin heap values, heap ones own a reference */
void sprout_field_init(int64_t *box, int64_t k, void *v, char c, _Bool own){
  if (box[-2] == SPROUT_ARENA_RC) { if (!sprout_in_arena(v, c)) sprout_pin(v, c, own); }
  else if (sprout_in_arena(v, c)) v = sprout_arena_keep(v, c, own);
  else if (!own) sprout_retain(v, c);
  box[k] = (int64_t)(intptr_t)v;
}
int64_t *sprout_struct_new(int64_t n, const char *d){
  if (VAR.on) {
    int64_t *b = sprout_arena_alloc((n + 2) * 8);
    b[0] = SPROUT_ARENA_RC; b[1] = (int64_t)(intptr_t)d; memset(b + 2, 0, (size_t)n * 8); return b + 2;
  }
  return sprout_struct_heap(n, d);
}
void sprout_tx_log(int kind, void *p, int64_t i, char c);
static void sprout_tx_note(int kind, void *p, int64_t i, int64_t old, char c);
/* store into a slot owned by a variable; owned values transfer, others are retained */
void sprout_set(void **slot, void *v, char c, _Bool own){ if (!own) sprout_retain(v, c); void *old = *slot; *slot = v; sprout_release(old, c); }
/* a variable older than the arena it is set in: the value is lifted out of the arena */
void sprout_set_out(void **slot, void *v, char c, _Bool own){ if (sprout_in_arena(v, c)) { v = sprout_arena_keep(v, c, own); own = 1; } sprout_set(slot, v, c, own); }
/* globals and fields (of the struct in): inside a failure context the note takes over the old reference */
void sprout_set_logged_keep(void **slot, void *v, char c, _Bool own, void *in){
  if (!own) sprout_retain(v, c);
  if (TXD) { sprout_tx_look(); sprout_tx_log(0, slot, (int64_t)(intptr_t)in, c); *slot = v; return; }
  void *old = *slot; *slot = v; sprout_release(old, c);
}
void sprout_set_logged(void **slot, void *v, char c, _Bool own, void *in){
  if (VAR.on) {
    if (sprout_arena_mem(slot)) {   /* a field of an arena struct: holds no counted reference */
      if (!sprout_in_arena(v, c)) sprout_pin(v, c, own);
      sprout_tx_log(0, slot, (int64_t)(intptr_t)in, 0); *slot = v; return;
    }
    if (sprout_in_arena(v, c)) { v = sprout_arena_keep(v, c, own); own = 1; }
  }
  sprout_set_logged_keep(slot, v, c, own, in);
}
void sprout_set_elem(VA *a, int64_t i, void *v, char c, _Bool own){
  if (sprout_in_arena(v, c)) { v = sprout_arena_keep(v, c, own); own = 1; }
  if (!own) sprout_retain(v, c);
  if (TXD) { sprout_tx_look(); if (!VA_FRESH(a)) { sprout_tx_log(2, a, i, c); a->data[i] = (int64_t)(intptr_t)v; return; } }
  void *old = (void *)(intptr_t)a->data[i]; a->data[i] = (int64_t)(intptr_t)v; sprout_release(old, c);
}
void sprout_arr_set_desc(VA *a, const char *d){ if (!a->ed) a->ed = d; }
/* field-by-field overwrite of a struct (inout / for & assignment), logged for rollback */
void sprout_struct_set(int64_t *dst, int64_t *src, const char *d, _Bool own){
  const char *q = d + 1; while (*q != '{') q++; q++;
  for (int k = 0; *q != '}'; k++) {
    while (*q != '=') q++; q++;
    for (int64_t j = desc_slots(q); j > 1; j--) { sprout_tx_log(0, &dst[k], (int64_t)(intptr_t)dst, 0); dst[k] = src[k]; k++; }
    if (counted_desc(q)) sprout_set_logged((void **)&dst[k], (void *)(intptr_t)src[k], *q, 0, dst);
    else { sprout_tx_log(0, &dst[k], (int64_t)(intptr_t)dst, 0); dst[k] = src[k]; }
    q = skip_desc(q) + 1;
  }
  if (own) sprout_release(src, 'S');
}
/* Copy a struct value: nested structs are copied, arrays inside are shared (retained).
   Inside an arena the copy is an arena struct, which pins the heap values it shares. */
int64_t *sprout_struct_clone(int64_t *box){
  if (!box) return box;
  if (!VAR.on) return sprout_struct_lift(box);
  int n = 0; const char *d = (const char *)(intptr_t)box[-1], *q = d + 1; while (*q != '{') q++; q++;
  for (const char *r = q; *r != '}';) { while (*r != '=') r++; r++; n += desc_slots(r); r = skip_desc(r) + 1; }
  int64_t *c = sprout_struct_new(n ? n : 1, d);
  for (int k = 0; *q != '}'; k++) {
    while (*q != '=') q++; q++;
    for (int64_t j = desc_slots(q); j > 1; j--) { c[k] = box[k]; k++; }
    if (*q == 'S') c[k] = (int64_t)(intptr_t)sprout_struct_clone((int64_t *)(intptr_t)box[k]);
    else { c[k] = box[k]; if (counted_desc(q) && !sprout_in_arena((void *)(intptr_t)box[k], *q)) sprout_pin((void *)(intptr_t)box[k], *q, 0); }   /* arrays, maps and strings inside stay shared */
    q = skip_desc(q) + 1;
  }
  return c;
}
VA *sprout_arr_new(int64_t n);
VA *sprout_arr_fill_structs(int64_t n, int64_t *v, const char *d){   /* arrays live on the heap, so their structs do too */
  if (n < 0) n = 0; VA *a = sprout_arr_new(n); a->ed = d;
  for (int64_t i = 0; i < n; i++) a->data[i] = (int64_t)(intptr_t)sprout_struct_lift(v);
  return a;
}
VA *sprout_arr_fill_c(int64_t n, void *v, const char *d){
  if (n < 0) n = 0; VA *a = sprout_arr_new(n); a->ed = d;
  v = sprout_arena_keep(v, *d, 0);
  for (int64_t i = 0; i < n; i++) { sprout_retain(v, *d); a->data[i] = (int64_t)(intptr_t)v; }
  sprout_release(v, *d);
  return a;
}
/* pop a counted element: the array's reference moves to the caller. Inside a failure context
   the array keeps it until commit, and the caller gets its own. */
int64_t sprout_arr_pop_c(VA *a, char c){
  if (TXD) sprout_tx_look();
  int64_t v = va_at(a, a->len - 1);
  if (TXD && !VA_FRESH(a)) { sprout_tx_log(5, a, a->len, c); sprout_retain((void *)(intptr_t)v, c); }
  a->len--;
  return v;
}
${V.SINES.farC()}
double sprout_now(void){ struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
#ifdef __GLIBC__
#include <malloc.h>
#endif
#ifndef SPROUT_KEEP
#define SPROUT_KEEP 128
#endif
static int sprout_keeps = 1; static size_t sprout_asked;
/* Memory for a long list: ask for 2 MB pages, which take a fraction of the time to hand out and to look up.
   Only a hint, and only for whole pages inside the block. */
static void *sprout_huge(void *p, size_t n){
  sprout_fresh += (int64_t)n;
#ifdef __GLIBC__
  /* Linux's malloc gives large blocks back to the system as soon as they're free, and then every page of the next one has to be handed out and cleared again: a program that makes
     the same lists in every round spends a third of its time on that. So once it has asked for a lot, blocks below 32 MB stay, up to 64 MB of them. (Not from the start:
     a list that grows moves without being copied as long as its block is the system's.) */
  if (n >= 1u << 17 && !sprout_keeps && (sprout_asked += n) > (size_t)SPROUT_KEEP << 20) { sprout_keeps = 1; mallopt(M_MMAP_THRESHOLD, 32 << 20); mallopt(M_TRIM_THRESHOLD, 64 << 20); }
#endif
#ifdef MADV_HUGEPAGE
  if (n >= 1u << 22 && p) { uintptr_t a = ((uintptr_t)p + 4095) & ~(uintptr_t)4095, e = ((uintptr_t)p + n) & ~(uintptr_t)4095; madvise((void *)a, e - a, MADV_HUGEPAGE); }
#endif
  return p;
}
VB *sprout_bytes_new(int64_t n){ if (n < 0) n = 0; VB *b = malloc(sizeof *b); b->len = n; b->data = sprout_huge(calloc(n ? n : 1, 1), (size_t)n); b->rc = 1; b->base = 0; b->born = sprout_tx_clk_; return b; }
VB *sprout_bytes_from_arr(VA *a){ VB *b = sprout_bytes_new(a->len); for (int64_t i = 0; i < a->len; i++) b->data[i] = (uint8_t)va_at(a, i); return b; }   /* like Uint8Array.from: each number wraps to 0..255 */
VB *sprout_bytes_from_ptr(const void *p, int64_t n){ VB *b = sprout_bytes_new(p ? n : 0); if (p && n > 0) memcpy(b->data, p, n); return b; }
#include <ctype.h>
VB *sprout_ptr_cell(void *p){ VB *b = sprout_bytes_new(8); memcpy(b->data, &p, 8); return b; }
/* a slice views the same buffer (zero-copy) and holds the bytes that own it */
VB *sprout_bytes_slice(VB *s, int64_t a, int64_t e){
  if (a < 0 || e < a || e > s->len) return 0;
  VB *b = malloc(sizeof *b); b->len = e - a; b->data = s->data + a; b->rc = 1; b->base = s->base && s->base != SPROUT_MAPPED ? s->base : s; b->base->rc++; b->born = s->born; return b;   /* a view writes into its source's memory: as old as the source */
}
VB *sprout_bytes_concat(VB *a, VB *c){ VB *b = sprout_bytes_new(a->len + c->len); memcpy(b->data, a->data, a->len); memcpy(b->data + a->len, c->data, c->len); return b; }
_Bool sprout_bytes_eq(VB *a, VB *b){ return a->len == b->len && memcmp(a->data, b->data, a->len) == 0; }
VB *sprout_read_file(const char *path){
  FILE *f = fopen(path, "rb"); if (!f) return 0;
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  VB *b = sprout_bytes_new(n); if (n > 0 && fread(b->data, 1, n, f) != (size_t)n) { fclose(f); free(b->data); free(b); return 0; }
  fclose(f); return b;
}
/* map_file: the OS pages the file in as it's read; nothing is copied. Private mapping: writes to
   the bytes change this program's view only, never the file. */
VB *sprout_map_file(const char *path){
  int fd = open(path, O_RDONLY); if (fd < 0) return 0;
  struct stat st; if (fstat(fd, &st) != 0) { close(fd); return 0; }
  if (st.st_size == 0) { close(fd); return sprout_bytes_new(0); }
  int flags = MAP_PRIVATE;
#ifdef MAP_NORESERVE
  flags |= MAP_NORESERVE;   /* don't reserve memory for the whole file up front, so files bigger than RAM map */
#endif
  void *m = mmap(0, (size_t)st.st_size, PROT_READ | PROT_WRITE, flags, fd, 0); close(fd);
  if (m == MAP_FAILED) return sprout_read_file(path);
  VB *b = malloc(sizeof *b); b->len = st.st_size; b->data = m; b->rc = 1; b->base = SPROUT_MAPPED; b->born = sprout_tx_clk_; return b;
}
void sprout_write_file(const char *path, VB *b){ FILE *f = fopen(path, "wb"); if (!f) { fprintf(stderr, "runtime error: can't write %s\n", path); exit(1); } fwrite(b->data, 1, b->len, f); fclose(f); }
_Bool sprout_exists(const char *path){ FILE *f = fopen(path, "rb"); if (f) fclose(f); return f != 0; }
VA *sprout_arr_new_w(int64_t n, int64_t w){ VA *a = sprout_take(sizeof *a); a->len = n; a->cap = n > 4 ? n : n ? 4 : 0; a->w = w; a->data = n ? sprout_zeros((size_t)a->cap * (size_t)w) : 0; a->rc = 1; a->ed = 0; a->born = sprout_tx_clk_; return a; }
VA *sprout_arr_new(int64_t n){ return sprout_arr_new_w(n, 8); }
VA *sprout_arr_fill_w(int64_t n, int64_t v, int64_t w){
  if (n < 0) n = 0; VA *a = sprout_arr_new_w(n, w);
  if (!v) return a;     /* it's all zeros already */
  if (w == 1) memset(a->data, 1, (size_t)n); else for (int64_t i = 0; i < n; i++) a->data[i] = v;
  return a;
}
VA *sprout_arr_fill_n(int64_t n, const int64_t *v, int64_t k){   /* n times a flat struct of k numbers */
  if (n < 0) n = 0; VA *a = sprout_arr_new_w(n, 8 * k); int64_t any = 0; for (int64_t j = 0; j < k; j++) any |= v[j];
  if (any) for (int64_t i = 0; i < n; i++) for (int64_t j = 0; j < k; j++) a->data[i * k + j] = v[j];
  return a;
}
VA *sprout_arr_fill(int64_t n, int64_t v){ return sprout_arr_fill_w(n, v, 8); }
/* A packed list (64 flags to a word): switch flags j, j + s, j + 2s, ... below top, and return the last of them.
   Small steps go a word at a time: which flags of a word are switched comes round again after s words. Bigger ones
   go eight at a time: together those move on by s bytes, so they keep their places in the bytes. */
#define BIT_SWITCH(p, m) (*(p) = on ? *(p) | (m) : *(p) & ~(m))
static inline __attribute__((always_inline)) int64_t bits_fill(uint64_t *f, int64_t j, int64_t top, int64_t s, const int on){
  if (s <= 32) {
    int64_t w = j >> 6, e = top >> 6, o = j & 63, r = 64 % s, k; uint64_t p = 0, m[32];
    for (k = 0; k < 64; k += s) p |= 1ull << k;
    if (w < e) {
      BIT_SWITCH(f + w, p << o); w++; o += ((63 - o) / s + 1) * s - 64;
      if (e - w >= 2 * s) {
        for (k = 0; k < s; k++) { m[k] = p << o; o -= r; if (o < 0) o += s; }     /* after s words, o is what it was */
        for (; w + s <= e; w += s) for (k = 0; k < s; k++) BIT_SWITCH(f + w + k, m[k]);
      }
      for (; w < e; w++) { BIT_SWITCH(f + w, p << o); o -= r; if (o < 0) o += s; }
      j = w * 64 + o; if (j >= top) return j - s;
    }
  } else if (j + 8 * s < top) {
    int64_t o[8]; uint8_t m[8]; for (int k = 0; k < 8; k++) { int64_t q = (j & 7) + k * s; o[k] = q >> 3; m[k] = (uint8_t)(1 << (q & 7)); }
    uint8_t *b = (uint8_t *)f + (j >> 3); int64_t n = (top - 1 - j) / (8 * s);                    /* leaves at least one for below */
    j += n * 8 * s;
    #pragma clang loop unroll(disable) vectorize(disable)
    for (; n > 0; n--, b += s) {
      BIT_SWITCH(b, m[0]); BIT_SWITCH(b + o[1], m[1]); BIT_SWITCH(b + o[2], m[2]); BIT_SWITCH(b + o[3], m[3]);
      BIT_SWITCH(b + o[4], m[4]); BIT_SWITCH(b + o[5], m[5]); BIT_SWITCH(b + o[6], m[6]); BIT_SWITCH(b + o[7], m[7]);
    }
  }
  for (;; j += s) { uint8_t *b = (uint8_t *)f + (j >> 3); BIT_SWITCH(b, (uint8_t)(1 << (j & 7))); if (top - j <= s) return j; }
}
/* the ordinary list, a byte for each flag */
VA *sprout_bits_open(const uint8_t *f, int64_t n){
  VA *a = sprout_arr_new_w(n, 1); uint8_t *to = (uint8_t *)a->data; int64_t i = 0;
  for (; i + 8 <= n; i += 8) { uint64_t x = ((f[i >> 3] * 0x0101010101010101ull & 0x8040201008040201ull) + 0x7f7f7f7f7f7f7f7full) >> 7 & 0x0101010101010101ull; memcpy(to + i, &x, 8); }
  for (; i < n; i++) to[i] = f[i >> 3] >> (i & 7) & 1;
  return a;
}
int64_t sprout_bits_fill(uint64_t *f, int64_t j, int64_t top, int64_t s, _Bool on){ return on ? bits_fill(f, j, top, s, 1) : bits_fill(f, j, top, s, 0); }
static void sprout_arr_grow(VA *a){
  size_t was = (size_t)a->cap * (size_t)a->w, n = was ? was * 2 : 4 * (size_t)a->w; a->cap = a->cap ? a->cap * 2 : 4;
  if (was <= SPROUT_SMALL) { int64_t *d = sprout_take(n); if (was) { memcpy(d, a->data, was); sprout_give(a->data, was); } a->data = d; return; }
  a->data = realloc(a->data, n + 16); if (!a->data) sprout_no_memory();
  sprout_huge(a->data, n);
}
void sprout_arr_push(VA *a, int64_t v){ if (a->len == a->cap) sprout_arr_grow(a); va_put(a, a->len++, v); }
void sprout_arr_room(VA *a, int64_t k){ if (!a->cap) a->w = 8 * k; sprout_arr_grow(a); }   /* for more elements of k numbers. A list without any room doesn't know yet how wide its elements are */
void sprout_arr_push_b(VA *a, int64_t v);
/* A [bool] made by the runtime (a map's values, say) arrives 8 bytes per element; compiled code reads
   [bool] one byte per element, so it repacks first. Already packed: nothing to do. */
VA *sprout_arr_as_bools(VA *a){
  if (!a || a->w == 1) return a;
  uint8_t *d = a->cap ? (uint8_t *)sprout_zeros((size_t)a->cap) : 0;
  for (int64_t i = 0; i < a->len; i++) d[i] = a->data[i] != 0;
  sprout_data_give(a); a->data = (int64_t *)d; a->w = 1; return a;
}
void sprout_arr_push_b(VA *a, int64_t v){ sprout_arr_as_bools(a); sprout_arr_push(a, v); }   /* push onto a [bool] */
/* the entries of a map (see there). live: this was the how-manieth entry made; negative once removed */
typedef struct { char *k; uint64_t h; int64_t v; int64_t live; } sprout_ent;
typedef struct sprout_map { int64_t count, n, cap; sprout_ent *e; int64_t *ix; int64_t icap; int64_t rc; const char *ed; int64_t made, born; } sprout_map;
/* ---- undoing ----
   While a failure context is open, whatever a failure has to put back is noted here before it changes. What's in lists and maps is noted by its
   place, not by address: they move when they grow.
     0 a number at p, 1 a byte at p (i: the struct or the bytes it's in; 0: a variable outside functions)
     list p: 2 number i in it, 3 its length, 4 one more element (it was i long; old: what was left in that place), 5 one element less (it was i long)
     string p, which grows where it is: 10 (it was i bytes long, and born at old)
     map p: 13 the value of entry i, 14 entry i is new (old: where ix has it), 15 entry i is removed
     and as it was altogether, in a block of its own (old): 9 list p, 11 bytes p, 12 map p
   -1 is no note any more. c: what kind of thing old is, if it's counted. The note then has the reference that the place had. (9: the block has one to
   each element.) */
typedef struct { int kind; char c; void *p; int64_t i, old; } UE;
static UE *ulog; static int64_t ulen, ucap, ulim; int64_t sprout_tx_depth;
static _Bool udue;      /* is there a note that needs something when all goes well? (Numbers don't.) */
static _Bool ubusy;     /* undoing, or looking through the notes */
/* The open contexts, from 1 on. at: what the clock said when it began, from: how many notes there were, made: what UMADE() was then, and seen: when its
   notes were last looked through (see sprout_tx_ok) */
static struct { int64_t at, from, made, seen; } *uopen; static int64_t uopencap;
/* What has come since the outermost began, also if it's gone again: notes, things that wait, and new memory (256 bytes for one). */
#define UMADE() (ugone + ulen + sprout_dfn + (sprout_fresh >> 8))
#define SPROUT_NOTES 4096                        /* room for this many notes is never too much */
#define SPROUT_MANY 16384                        /* nor is this much of everything. If there's more, and it's more than half of all there is: see sprout_tx_tidy */
static int64_t ugone, unext = SPROUT_MANY;
SPROUT_APART void sprout_tx_room(void);
void sprout_str_unhold(char *p);
void sprout_str_back(char *p, int64_t len);
static void sprout_str_born(char *p, int64_t at);
static void sprout_map_undo(sprout_map *m, UE *e);
static void sprout_map_back(sprout_map *m, sprout_map *b);
static sprout_map *sprout_map_twin(sprout_map *m);
SPROUT_APART void sprout_tx_deeper(void){ uopencap = uopencap ? uopencap * 2 : 64; uopen = realloc(uopen, (size_t)uopencap * sizeof *uopen); if (!uopen) sprout_no_memory(); }
int64_t sprout_tx_enter(void){
  if (++sprout_tx_depth >= uopencap) sprout_tx_deeper();
  TXD = sprout_tx_depth; uopen[TXD].at = sprout_tx_inner = ++sprout_tx_clk_;
  if (TXD == 1) { sprout_fresh = 0; uopen[1].made = uopen[1].seen = 0; } else unext = (uopen[TXD].made = uopen[TXD].seen = UMADE()) + SPROUT_MANY;
  return uopen[TXD].from = ulen;
}
/* lets go of what a note has */
static void utx_drop(UE *e){
  int kind = e->kind; char c = e->c; int64_t *b = (int64_t *)(intptr_t)e->old; e->kind = -1;
  if (kind < 9) { if (c && kind != 4) sprout_release(b, c); return; }
  if (kind == 9 && c) for (int64_t i = 0; i < b[1]; i++) sprout_release((void *)(intptr_t)b[4 + i], c);
  if (kind == 9 || kind == 11) free(b); else if (kind == 10) sprout_str_unhold(e->p); else if (kind == 12) sprout_map_free(b); else if (c) sprout_release(b, c);
}
/* the outermost context is over */
SPROUT_APART void sprout_tx_end_any(void){
  if (udue) for (int64_t k = 0; k < ulen; k++) if (ulog[k].kind >= 0) utx_drop(&ulog[k]);
  ulen = 0; udue = 0; if (sprout_dfn) sprout_flush_deferred();
  if (ucap > 1 << 16) { free(ulog); ulog = 0; ucap = ulim = 0; }
}
static inline void sprout_tx_end(void){
  TXD = 0; sprout_tx_inner = 0; unext = SPROUT_MANY;
  if (udue || sprout_dfn || ucap > 1 << 16) sprout_tx_end_any();
  ulen = ugone = 0;
}
void sprout_tx_ok(void){
  if (--sprout_tx_depth == 0) { sprout_tx_end(); return; }
  TXD = sprout_tx_depth; sprout_tx_inner = uopen[TXD].at;
  /* What was looked through in there may still be too much out here, unless it's more than all that came before it: then there's little it could go
     together with. (So where contexts end one after the other, each around the last, not every one of them looks through the same notes again.) */
  int64_t seen = uopen[TXD + 1].seen - uopen[TXD + 1].made, before = uopen[TXD + 1].made - uopen[TXD].made; if (seen > before) uopen[TXD].seen += seen - before;
  unext = uopen[TXD].seen + SPROUT_MANY; sprout_tx_look();
}
static void sprout_tx_note(int kind, void *p, int64_t i, int64_t old, char c){
  if (ulen >= ulim) sprout_tx_room();
  ulog[ulen++] = (UE){ kind, c, p, i, old }; if (c || (kind >= 9 && kind <= 12)) udue = 1;
}
static void sprout_tx_grows(char *p, int64_t len, int64_t born){ sprout_tx_note(10, p, len, born, 0); }
/* Compiled code calls this, and clang has been told that it changes nothing the program can see. */
void sprout_tx_log(int kind, void *p, int64_t i, char c);
SPROUT_APART void sprout_tx_log_any(int kind, void *p, int64_t i, char c){ sprout_tx_room(); sprout_tx_log(kind, p, i, c); }
void sprout_tx_log(int kind, void *p, int64_t i, char c){
  if (!sprout_tx_depth) return;
  if (ulen >= ulim) { sprout_tx_log_any(kind, p, i, c); return; }
  if (kind >= 2 && (!c || kind == 4) && VA_FRESH(p)) return;   /* made in here: nothing to undo */
  if (kind == 1 && i) {
    VB *b = (VB *)(intptr_t)i; if (b->base && b->base != SPROUT_MAPPED) b = b->base;      /* (a slice: whose bytes they are) */
    if (b->born >= sprout_tx_inner) return; i = (int64_t)(intptr_t)b;
  }
  if (kind == 4) i = ((VA *)p)->len;
  int64_t old = kind == 0 ? *(int64_t *)p : kind == 1 ? *(uint8_t *)p : kind == 2 ? va_at(p, i)
    : kind == 4 ? (i < ((VA *)p)->cap ? va_at(p, i) : 0) : kind == 5 ? va_at(p, i - 1) : ((VA *)p)->len;
  ulog[ulen++] = (UE){ kind, c, p, i, old }; if (c) udue = 1;
}
void sprout_tx_log_bytes(uint8_t *p, VB *b, int64_t n){ for (int64_t k = 0; k < n; k++) sprout_tx_log(1, p + k, (int64_t)(intptr_t)b, 0); }      /* n bytes from p on, which are some of b's */
void sprout_tx_log_slots(int kind, void *p, int64_t i, int64_t n){ for (int64_t k = 0; k < n; k++) if (kind) sprout_tx_log(kind, p, i + k, 0); else sprout_tx_log(0, (int64_t *)p + k, i, 0); }
/* About to add an element of k numbers: the length, and what's in its slots (a pop can have left them there, for a failure to bring back). */
void sprout_tx_log_push(VA *a, int64_t k){
  if (!sprout_tx_depth || VA_FRESH(a)) return;
  if (a->len < a->cap) sprout_tx_log_slots(2, a, a->len * k, k);
  sprout_tx_log(3, a, 0, 0);
}
/* A loop that makes a list of numbers longer goes a block of its rounds at a time (src/longer.js). Before each there's room made for all that it can add: where does the first of those go? apart is -1 if the
   block adds that many for sure. Otherwise nobody knows how long the list will get, and this is a number for it. If there isn't enough room then, or a failure would have to put back what's there now, the
   numbers go to a place apart first. */
static int64_t sprout_apart[${V.AHEAD.lists}][${V.AHEAD.few}];
static void sprout_arr_least(VA *a, int64_t n){      /* room for n numbers in all, or more */
  size_t was = (size_t)a->cap * 8, w; if (!a->cap) a->w = 8; a->cap = a->cap ? a->cap * 2 : 4; if (a->cap < n) a->cap = n; w = (size_t)a->cap * 8;
  if (was <= SPROUT_SMALL) { int64_t *d = sprout_take(w); if (was) { memcpy(d, a->data, was); sprout_give(a->data, was); } a->data = d; return; }
  a->data = realloc(a->data, w + 16); if (!a->data) sprout_no_memory();
  sprout_huge(a->data, w);
}
int64_t *sprout_arr_ahead(VA *a, int64_t n, int64_t apart, _Bool noted){
  int64_t room = a->cap - a->len; _Bool note = noted && TXD && !VA_FRESH(a);
  if (apart >= 0 && (note || room < n)) return sprout_apart[apart];
  if (note) { sprout_tx_log_slots(2, a, a->len, room < n ? room : n); sprout_tx_log(3, a, 0, 0); }      /* (a pop may have left something there: see sprout_tx_log_push) */
  if (room < n) sprout_arr_least(a, a->len + n);
  return a->data + a->len;
}
/* and that's how many the block added */
void sprout_arr_added(VA *a, int64_t *at, int64_t n, _Bool noted){
  if (!n) return;
  if (at < sprout_apart[0] || at >= sprout_apart[0] + sizeof sprout_apart / 8) { a->len += n; return; }
  int64_t room = a->cap - a->len;
  if (noted && TXD && !VA_FRESH(a)) { sprout_tx_log_slots(2, a, a->len, room < n ? room : n); sprout_tx_log(3, a, 0, 0); }
  if (room < n) sprout_arr_least(a, a->len + n);
  memcpy(a->data + a->len, at, (size_t)n * 8); a->len += n;
}
static char utx_code(const char *ed){ return ed && counted_desc(ed) ? *ed : 0; }
/* A list as it is now, in a block: when it was made, how long and how wide it is, how many places come along, and what's in them. */
static int64_t *utx_list_copy(VA *a, int64_t n, char c){
  size_t w = (size_t)n * (size_t)a->w; int64_t *b = malloc(w + 32); if (!b) sprout_no_memory(); sprout_fresh += (int64_t)w;
  b[0] = a->born; b[1] = a->len; b[2] = a->w; b[3] = n; if (w) memcpy(b + 4, a->data, w);
  if (c) for (int64_t i = 0; i < a->len; i++) sprout_retain((void *)(intptr_t)a->data[i], c);
  return b;
}
static void utx_list_back(VA *a, int64_t *b){
  char c = utx_code(a->ed); if (c) for (int64_t i = 0; i < a->len; i++) sprout_release((void *)(intptr_t)a->data[i], c);
  VA was; was.w = b[2]; was.data = b + 4; a->born = b[0]; a->len = b[1];
  if (a->w != was.w) for (int64_t i = 0; i < b[3]; i++) va_put(a, i, va_at(&was, i)); else if (b[3]) memcpy(a->data, was.data, (size_t)b[3] * (size_t)a->w);
  free(b);
}
static int64_t *utx_bytes_copy(VB *y){
  int64_t *b = malloc((size_t)y->len + 16); if (!b) sprout_no_memory(); sprout_fresh += y->len;
  b[0] = y->born; b[1] = y->len; memcpy(b + 2, y->data, (size_t)y->len); return b;
}
/* About to change n bytes from p on, which are some of b's: a note for each, or one with all that b has if they're a good part of it */
void sprout_tx_log_piece(uint8_t *p, VB *b, int64_t n){
  if (!TXD) return;
  if (b->base && b->base != SPROUT_MAPPED) b = b->base;
  if (b->born >= sprout_tx_inner) return;
  if (32 * n < b->len) { sprout_tx_log_bytes(p, b, n); return; }
  sprout_tx_look(); int64_t *c = utx_bytes_copy(b); sprout_tx_note(11, b, 0, (int64_t)(intptr_t)c, 0); b->born = sprout_tx_inner;
}
/* About to change much of a list: remember all of it at once. It then counts as made in here, so nothing else that happens to it needs a note,
   until a context inside this one opens. */
void sprout_arr_whole(VA *a){
  if (!TXD || VA_FRESH(a)) return;
  sprout_tx_look(); if (VA_FRESH(a)) return;
  char c = utx_code(a->ed); int64_t *b = utx_list_copy(a, ulen ? a->cap : a->len, c);   /* (an earlier pop may count on what's in the places past the end) */
  sprout_tx_note(9, a, 0, (int64_t)(intptr_t)b, c); a->born = sprout_tx_inner;
}
/* When was it made, what this note is about? (Structs and variables don't know.) */
static int64_t utx_born(UE *e){
  int k = e->kind; void *b = (void *)(intptr_t)e->old;
  return k < 2 ? -1 : k < 9 ? ((VA *)e->p)->born : k == 10 ? e->old : k == 12 ? ((sprout_map *)b)->born : k < 12 ? *(int64_t *)b : ((sprout_map *)e->p)->born;
}
/* takes back what a note says about a list, there or in a copy of it */
static void utx_list_undo(VA *a, UE *e){
  int64_t i = e->i;
  if (e->c && e->kind != 5) sprout_release((void *)(intptr_t)a->data[i], e->c);
  if (e->kind == 2) va_put(a, i, e->old);
  else if (e->kind == 3) a->len = e->old;
  else if (e->kind == 4) { if (i < a->cap) va_put(a, i, e->old); a->len = i; }
  else { va_put(a, i - 1, e->old); a->len = i; }      /* the element is back, with the reference that the list had to it */
}
void sprout_tx_undo(int64_t mark){
  ubusy = 1; if (ulen > mark) ugone += ulen - mark;
  while (ulen > mark) {
    UE e = ulog[--ulen]; if (e.kind < 0) continue;
    /* Made in here, and changed in a context inside this one? Nobody will see it again, and what happened to it after that context wasn't noted. */
    if (utx_born(&e) >= sprout_tx_inner) { utx_drop(&e); continue; }
    if (e.kind == 0) { if (e.c) sprout_release(*(void **)e.p, e.c); *(int64_t *)e.p = e.old; }
    else if (e.kind == 1) *(uint8_t *)e.p = (uint8_t)e.old;
    else if (e.kind < 9) utx_list_undo(e.p, &e);
    else if (e.kind == 9) utx_list_back(e.p, (int64_t *)(intptr_t)e.old);
    else if (e.kind == 10) { sprout_str_back(e.p, e.i); sprout_str_born(e.p, e.old); sprout_str_unhold(e.p); }
    else if (e.kind == 11) { VB *y = e.p; int64_t *b = (int64_t *)(intptr_t)e.old; y->born = b[0]; memcpy(y->data, b + 2, (size_t)b[1]); free(b); }
    else if (e.kind == 12) sprout_map_back(e.p, (sprout_map *)(intptr_t)e.old);
    else sprout_map_undo(e.p, &e);
  }
  ubusy = 0; sprout_tx_ok();
}
/* ---- looking through the notes ----
   A try can go on for as long as it likes, so once in a while the notes that nobody needs are thrown away. Of those about the same place, only the
   oldest one of a context says anything. What was made in a context needs none in it. For a list, bytes or a map with many of them, a copy as it was
   when the context began takes less room. And what nobody has any more can't come back, so notes about that don't matter either, and it can be freed.
   all: what the notes have may be let go of, and what waits be freed. Not so when compiled code notes a number: see sprout_tx_log. */
typedef struct { void *p; int32_t last, n; char t; } UO;       /* what notes are about: the last of them, how many of them are from this context. t: what it is, as in sprout_release; v: a variable */
static struct { UO *o; UE *log; int64_t n, cap, from; int32_t *at, *prev; _Bool all; } utx;
static UO *utx_find(void *p, _Bool make){
  uint64_t h = (uint64_t)(uintptr_t)p * 0x9E3779B97F4A7C15ull >> 20, mask = (uint64_t)utx.cap * 2 - 1; int32_t x;
  for (; (x = utx.at[h & mask]); h++) if (utx.o[x - 1].p == p) return &utx.o[x - 1];
  if (!make) return 0;
  if (utx.n == utx.cap) {
    utx.cap *= 2; mask = (uint64_t)utx.cap * 2 - 1; free(utx.at); utx.o = realloc(utx.o, (size_t)utx.cap * sizeof *utx.o); utx.at = calloc((size_t)utx.cap * 2, 4); if (!utx.o || !utx.at) sprout_no_memory();
    for (int64_t i = 0; i < utx.n; i++) { for (h = (uint64_t)(uintptr_t)utx.o[i].p * 0x9E3779B97F4A7C15ull >> 20; utx.at[h & mask]; ) h++; utx.at[h & mask] = (int32_t)i + 1; }
    for (h = (uint64_t)(uintptr_t)p * 0x9E3779B97F4A7C15ull >> 20; utx.at[h & mask]; ) h++;
  }
  utx.at[h & mask] = (int32_t)++utx.n; utx.o[utx.n - 1] = (UO){ p, -1, 0, 0 }; return &utx.o[utx.n - 1];
}
/* Frees what waits. What it had goes with it, unless somebody else has that too. */
static void utx_free(void){
  while (sprout_dfn) {
    void *p = sprout_dfr[--sprout_dfn]; char c = sprout_dfc[sprout_dfn]; UO *o = utx_find(p, 0);
    if (o) { for (int64_t k = o->last; k >= 0; k = utx.prev[k]) if (utx.log[k].kind >= 0) utx_drop(&utx.log[k]); o->last = -1; o->n = 0; }
    sprout_free_obj(p, c);
  }
}
/* Leaves only the oldest note about each place of this, going from the newest to the oldest. set: the one about that place so far. gone: the
   element that was there was taken out after that; what it was then doesn't matter if it was already another one. */
static void utx_oldest(UO *o){
  static struct { int64_t j, set, gone; } *seen; static int64_t room; int64_t size = 8; while (size < 2 * o->n) size *= 2;
  if (size > room) { free(seen); seen = malloc((size_t)(room = size) * sizeof *seen); if (!seen) sprout_no_memory(); }
  for (int64_t i = 0; i < size; i++) seen[i].j = -1;
  for (int64_t k = o->last; k >= utx.from; k = utx.prev[k]) {
    UE *e = &utx.log[k]; int kind = e->kind; if (kind < 0 || (e->c && !utx.all)) continue;
    int64_t j = kind == 0 ? (int64_t)(intptr_t)e->p >> 3 : kind == 5 ? e->i - 1 : kind == 1 || kind == 10 ? 0 : e->i, h = (int64_t)((uint64_t)j * 0x9E3779B97F4A7C15ull >> 20) & (size - 1);
    while (seen[h].j >= 0 && seen[h].j != j) h = (h + 1) & (size - 1);
    if (seen[h].j < 0) { seen[h].j = j; seen[h].set = seen[h].gone = -1; }
    int64_t *set = &seen[h].set, *gone = &seen[h].gone; UE *g = *gone < 0 ? 0 : &utx.log[*gone];
    if (kind == 5 || kind == 15) { if (e->c) *gone = k; continue; }      /* (what's not counted stays where it is) */
    if (kind == 4 || kind == 14) {              /* it was only put there in this context */
      if (*set >= 0) utx_drop(&utx.log[*set]);
      if (g && kind == 4) { utx_drop(g); utx_drop(e); } else if (g && g->c) { sprout_release((void *)(intptr_t)g->old, g->c); g->old = 0; }
      *set = *gone = -1; continue;
    }
    if (g) { if (g->c) sprout_release((void *)(intptr_t)g->old, g->c); g->old = e->old; e->kind = -1; continue; }
    if (*set >= 0) utx_drop(&utx.log[*set]);
    *set = k;
  }
}
/* A list, bytes or a map */
static void utx_whole(UO *o){
  VA *a = o->p; VB *y = o->p; sprout_map *m = o->p; char t = o->t, c = t == 'a' ? utx_code(a->ed) : 0;
  if (!utx.all && (c || t == 'm')) return;
  int64_t born = t == 'a' ? a->born : t == 'y' ? y->born : m->born, n = 0, first = -1, whole = -1, size = t == 'a' ? a->cap * a->w : t == 'y' ? y->len : m->cap * 48;
  for (int64_t k = o->last; k >= utx.from; k = utx.prev[k]) { UE *e = &utx.log[k]; if (e->kind < 0) continue; n++; first = k; if (e->kind == 9 || e->kind == 11 || e->kind == 12) { born = utx_born(e); whole = k; } }
  if (born >= sprout_tx_inner) { for (int64_t k = o->last; k >= utx.from; k = utx.prev[k]) if (utx.log[k].kind >= 0) utx_drop(&utx.log[k]); return; }    /* made in here */
  if (whole < 0 && (n < 4 || 32 * n < size)) { if (n > 1 && (c || t == 'm')) utx_oldest(o); return; }
  int64_t *b = whole >= 0 ? (int64_t *)(intptr_t)utx.log[whole].old : t == 'a' ? utx_list_copy(a, a->cap, c) : t == 'y' ? utx_bytes_copy(y) : (int64_t *)sprout_map_twin(m);
  if (whole >= 0) utx.log[whole].kind = -1; else if (t == 'a') a->born = sprout_tx_inner; else if (t == 'y') y->born = sprout_tx_inner; else m->born = sprout_tx_inner;
  for (int64_t k = o->last; k >= utx.from; k = utx.prev[k]) {
    UE *e = &utx.log[k]; if (e->kind < 0) continue;
    if (k > whole && whole >= 0) { utx_drop(e); continue; }
    if (t == 'a') { VA was; was.len = b[1]; was.w = b[2]; was.cap = b[3]; was.data = b + 4; utx_list_undo(&was, e); b[1] = was.len; }
    else if (t == 'y') ((uint8_t *)(b + 2))[(uint8_t *)e->p - y->data] = (uint8_t)e->old;
    else sprout_map_undo((sprout_map *)b, e);
    e->kind = -1;
  }
  utx.log[first] = (UE){ t == 'a' ? 9 : t == 'y' ? 11 : 12, c, o->p, 0, (int64_t)(intptr_t)b }; udue = 1;
}
static void sprout_tx_tidy(_Bool all){
  int64_t from = uopen[TXD].from, low = all ? 0 : from, n = ulen - low, was = ulen + sprout_dfn, seen = uopen[TXD].seen, own = UMADE() - seen; UO *o = 0;
  if (ubusy || n > INT32_MAX) return;
  /* Most of it is from around this context, and gets its turn when this one is over */
  if (all && 2 * own < was) { unext = seen + was - own; return; }
  if (!all && 2 * n < ulen) return;
  ubusy = 1; utx.log = ulog + low; utx.from = from - low; utx.all = all; utx.n = 0; utx.cap = 64;
  utx.o = malloc(64 * sizeof *utx.o); utx.at = calloc(128, 4); utx.prev = malloc((size_t)n * 4 + 4); if (!utx.o || !utx.at || !utx.prev) sprout_no_memory();
  for (int64_t k = 0; k < n; k++) {
    UE *e = &utx.log[k]; int kind = e->kind; if (kind < 0) continue;
    void *p = kind < 2 && e->i ? (void *)(intptr_t)e->i : e->p; if (!o || o->p != p) o = utx_find(p, 1);
    o->t = kind < 2 ? !e->i ? 'v' : kind ? 'y' : 'S' : kind < 10 ? 'a' : kind == 10 ? 's' : kind == 11 ? 'y' : 'm'; utx.prev[k] = o->last; o->last = (int32_t)k; o->n += k >= utx.from;
  }
  if (all) utx_free();
  for (int64_t i = 0; i < utx.n; i++) {
    o = &utx.o[i]; if (!o->n || (o->t == 's' && !all)) continue;
    if (o->t == 'a' || o->t == 'y' || o->t == 'm') utx_whole(o); else if (o->n > 1) utx_oldest(o);
    if (o->t == 's') for (int64_t k = o->last; k >= utx.from; k = utx.prev[k]) { UE *e = &utx.log[k]; if (e->kind >= 0 && (e->old >= sprout_tx_inner || !*sprout_str_rc(e->p))) utx_drop(e); }
  }
  if (all) utx_free();
  int64_t to = from; for (int64_t k = from; k < ulen; k++) if (ulog[k].kind >= 0) ulog[to++] = ulog[k];
  ulen = to; free(utx.o); free(utx.at); free(utx.prev); ubusy = 0; ugone += was - ulen - sprout_dfn;
  if (all) unext = (uopen[TXD].seen = UMADE()) + SPROUT_MANY;
}
static void sprout_tx_look(void){ if (TXD && !ubusy && UMADE() > unext) sprout_tx_tidy(1); }
/* no room for another note */
SPROUT_APART void sprout_tx_room(void){
  if (ulen >= SPROUT_NOTES) sprout_tx_tidy(0);
  if (2 * ulen >= ucap) { ucap = ucap ? ucap * 2 : 64; ulog = realloc(ulog, (size_t)ucap * sizeof *ulog); if (!ulog) sprout_no_memory(); }
  ulim = ucap;
}

/*<runtime-text>*/
/* ---- text output, strings and maps ----
   A Sprout string is a char* to NUL-terminated UTF-8, so C functions take it directly. Just before
   the bytes sits a header: { rc, len (bytes), u16 (length in UTF-16 units: what len() returns), hash, room, born }.
   Indexes, slices and lengths count UTF-16 units, exactly like the JS backend; when u16 == len the
   text is ASCII and everything takes the byte fast path. A lone surrogate (from char() or cutting a
   pair) is kept in its 3-byte form, so every JS string has exactly one native spelling.
   Two things hold for every string. One of fewer than 16 bytes has zeros after it, up to 16: so all of
   it is one 16-byte number, the same number for equal strings. And from any place in a string, its end
   included, 16 bytes can be read; what's past the end of a longer one can be anything.
   Strings are reference counted like arrays (type code 's'): rc < 0 marks a string that is never
   freed (literals, one-character strings). Every builtin that returns a string returns a reference
   of its own (+1), even when the result is one of its arguments, so callers can always take it.
   To the program a string never changes, but one that's put in the place of itself with more behind it (s += x, for a variable, field,
   element or value in a map) grows where it is, if that place is the only one that has it: rc is 1. Whoever else still
   needs it as it was has a reference, just as if it were freed. room says how many blocks of 16 bytes there are for the
   text (in the low half). What a failure has to bring back isn't kept apart: only how long it was (see sprout_str_hold;
   the high half of room counts them), and born is the tx clock when it was made or last remembered that way. */
#include <stddef.h>
#include <wctype.h>
#include <locale.h>
typedef struct { int64_t rc, len, u16; uint64_t h; int64_t room, born; char d[]; } sprout_str;
#define VS(p) ((sprout_str *)((char *)(p) - offsetof(sprout_str, d)))
int64_t *sprout_str_rc(void *p){ return &VS(p)->rc; }
static inline int64_t *sprout_str_count(void *p){ return &VS(p)->rc; }
/* How many blocks of 16 bytes for a string of n and the zero after it, and with the header (which takes three) */
#define SPROUT_ROOM(n) (((n) >> 4) + 1)
#define SPROUT_BLOCKS(s) ((size_t)(uint32_t)(s)->room + 3)
#define SPROUT_ROOM_END(s) ((char *)(s) + SPROUT_BLOCKS(s) * 16)
#define SPROUT_HELD ((int64_t)1 << 32)                       /* in room: one more that may have to make it as short as it was */
void sprout_str_free(void *p){ sprout_str *s = VS(p); if (s->u16 != s->len) sprout_marks_drop(p); sprout_give(s, SPROUT_BLOCKS(s) * 16); }
/* Making a string and letting go of one have a quick way that calls nothing (and so saves no registers), and leave everything else to a function
   of its own, whose name ends in _any. */
/* a block for a string of n bytes, its header filled in but for the units, if there's one at hand; null: see sprout_blank */
static inline __attribute__((always_inline)) sprout_str *sprout_at_hand(int64_t n){
#ifndef SPROUT_NO_POOL
  size_t k = SPROUT_ROOM((size_t)n) + 3; sprout_str *s;
  if (!VAR.on && k <= SPROUT_SMALL / 16 && (s = sprout_spare[k])) { sprout_spare[k] = *(void **)s; s->rc = 1; s->len = n; s->h = 0; s->room = (int64_t)k - 3; s->born = 0; return s; }
#endif
  return 0;
}
static _Bool sprout_str_held(void *p){ return VS(p)->room >= SPROUT_HELD; }
static void sprout_str_born(char *p, int64_t at){ VS(p)->born = at; }
SPROUT_APART void sprout_gone_any(void *p){ if (VS(p)->room >= SPROUT_HELD) sprout_release(p, 's'); else sprout_str_free(p); }
void sprout_str_gone(void *p){                               /* nobody has it any more, once whoever calls this lets go */
#ifndef SPROUT_NO_POOL
  sprout_str *s = VS(p); size_t k = (size_t)s->room + 3;     /* (a very large number if it's held) */
  if (s->u16 == s->len && k <= SPROUT_SMALL / 16) { *(void **)s = sprout_spare[k]; sprout_spare[k] = s; return; }
#endif
  sprout_gone_any(p);
}
static inline char *sprout_keep(const char *p){ sprout_str *s = VS(p); if (s->rc >= 0) s->rc++; return (char *)p; }   /* hand out another reference */
static void sprout_die(const char *m){ fflush(stdout); fprintf(stderr, "runtime error: %s\n", m); exit(1); }
void sprout_fail_die(const char *what){ sprout_die(what); }

/* All program output goes through sprout_emit, so str(x) and join() can capture it. */
typedef struct { char *b; int64_t n, cap; } sprout_sb;
static sprout_sb sprout_caps[64]; static int sprout_ncap = 0;
static void sprout_sb_add(sprout_sb *s, const char *p, int64_t n){
  if (s->n + n > s->cap) { int64_t c = s->cap ? s->cap : 64; while (c < s->n + n) c *= 2; s->b = realloc(s->b, (size_t)c); if (!s->b) sprout_die("out of memory"); s->cap = c; }
  memcpy(s->b + s->n, p, (size_t)n); s->n += n;
}
void sprout_emit(const char *p, int64_t n){ if (sprout_ncap) sprout_sb_add(&sprout_caps[sprout_ncap - 1], p, n); else fwrite(p, 1, (size_t)n, stdout); }
static void sprout_puts(const char *s){ sprout_emit(s, (int64_t)strlen(s)); }
static const char *sprout_memmem(const char *h, int64_t hn, const char *n, int64_t nn){
  if (nn == 0) return h;
  for (const char *p = h, *end = h + hn - nn; p <= end; p++) { p = memchr(p, n[0], (size_t)(end - p + 1)); if (!p) return 0; if (!memcmp(p, n, (size_t)nn)) return p; }
  return 0;
}

/* ---- sixteen bytes at once ---- */
typedef unsigned __int128 sprout_16;
static inline sprout_16 sprout_get16(const char *p){ sprout_16 x; memcpy(&x, p, 16); return x; }
static inline void sprout_put16(char *p, sprout_16 x){ memcpy(p, &x, 16); }
static inline uint64_t sprout_eight(const void *p){ uint64_t x; memcpy(&x, p, 8); return x; }
static const unsigned char sprout_ones[32] = { 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255 };
static inline sprout_16 sprout_first(sprout_16 x, int64_t n){ return x & sprout_get16((const char *)sprout_ones + 16 - n); }      /* n of the 16, n < 16; the rest become zeros */
#define SPROUT_TOPS (((sprout_16)0x8080808080808080ULL << 64) | 0x8080808080808080ULL)   /* on in every byte that isn't ASCII */
/* n bytes from any memory to any other, without a call when there are few */
static inline void sprout_copy(char *to, const char *from, int64_t n){
  if (n >= 16) {
    if (n > 160) { memcpy(to, from, (size_t)n); return; }
    int64_t i = 0; do { sprout_put16(to + i, sprout_get16(from + i)); i += 16; } while (i + 16 <= n);
    sprout_put16(to + n - 16, sprout_get16(from + n - 16));
  } else if (n >= 8) { uint64_t a = sprout_eight(from), b = sprout_eight(from + n - 8); memcpy(to, &a, 8); memcpy(to + n - 8, &b, 8); }
  else if (n >= 4) { uint32_t a, b; memcpy(&a, from, 4); memcpy(&b, from + n - 4, 4); memcpy(to, &a, 4); memcpy(to + n - 4, &b, 4); }
  else if (n > 0) { char a = from[0], b = from[n >> 1], c = from[n - 1]; to[0] = a; to[n >> 1] = b; to[n - 1] = c; }
}
/* is it all ASCII? n bytes somewhere in a string */
static inline _Bool sprout_ascii(const char *p, int64_t n){
  if (n < 16) return !(sprout_first(sprout_get16(p), n) & SPROUT_TOPS);
  sprout_16 any = sprout_get16(p + n - 16); for (int64_t i = 0; i + 16 < n; i += 16) any |= sprout_get16(p + i);
  return !(any & SPROUT_TOPS);
}

/* ---- making strings ---- */
static int64_t sprout_u16_of(const unsigned char *p, int64_t n){            /* a unit for each character, and another for each of four bytes */
  int64_t u = 0; for (int64_t i = 0; i < n; i++) u += ((p[i] & 0xC0) != 0x80) + (p[i] >= 0xF0); return u;
}
/* A lone high surrogate followed by a lone low one is one character: join them into 4 bytes. */
static int64_t sprout_fix_pairs(unsigned char *p, int64_t n){
  if (!memchr(p, 0xED, (size_t)n)) return n;
  int64_t o = 0;
  for (int64_t i = 0; i < n; ) {
    if (i + 6 <= n && p[i] == 0xED && (p[i+1] & 0xF0) == 0xA0 && p[i+3] == 0xED && (p[i+4] & 0xF0) == 0xB0) {
      unsigned hi = 0xD000 | ((p[i+1] & 0x3F) << 6) | (p[i+2] & 0x3F), lo = 0xD000 | ((p[i+4] & 0x3F) << 6) | (p[i+5] & 0x3F);
      unsigned cp = 0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00);
      p[o++] = 0xF0 | (cp >> 18); p[o++] = 0x80 | ((cp >> 12) & 0x3F); p[o++] = 0x80 | ((cp >> 6) & 0x3F); p[o++] = 0x80 | (cp & 0x3F); i += 6;
    } else p[o++] = p[i++];
  }
  p[o] = 0; return o;
}
/* A new string of n bytes, with none of them written yet. New strings come from the arena while one is on (rc -2: never counted, freed
   with the arena), but not those for a place that outlives it (heap). */
static inline sprout_str *sprout_blank(int64_t n, _Bool heap){
  size_t k = SPROUT_ROOM((size_t)n), z = (k + 3) * 16; sprout_str *s; if (k >> 31) sprout_no_memory();
  if (VAR.on && !heap) { s = sprout_arena_alloc((int64_t)z); s->rc = SPROUT_ARENA_RC; } else { s = sprout_take(z); s->rc = 1; }
  s->len = n; s->h = 0; s->room = (int64_t)k; s->born = 0; return s;
}
static inline char *sprout_short(sprout_16 x, int64_t n, int64_t u16){ sprout_str *s = sprout_blank(n, 0); s->u16 = u16; sprout_put16(s->d, x); return s->d; }   /* n < 16 bytes, with zeros after them */
static sprout_str *sprout_raw_heap(int64_t n){ sprout_str *s = sprout_blank(n, 1); sprout_put16(s->d, 0); s->d[n] = 0; return s; }
static sprout_str *sprout_raw(int64_t n){ sprout_str *s = sprout_blank(n, 0); sprout_put16(s->d, 0); s->d[n] = 0; return s; }
/* A heap copy (+1) of an arena string, for a place that outlives the arena. */
char *sprout_str_lift(const char *p){
  sprout_str *s = VS(p), *r = sprout_raw_heap(s->len);
  sprout_copy(r->d, s->d, s->len); r->u16 = s->u16; r->h = s->h; return r->d;
}
/* The bytes are there: join what has become a pair, and count the units. */
static char *sprout_done(sprout_str *s){
  if (sprout_ascii(s->d, s->len)) { s->u16 = s->len; return s->d; }
  int64_t n = sprout_fix_pairs((unsigned char *)s->d, s->len); if (n < 16) sprout_put16(s->d, sprout_first(sprout_get16(s->d), n));
  s->len = n; s->u16 = sprout_u16_of((unsigned char *)s->d, n); return s->d;
}
char *sprout_str_new(const char *p, int64_t n){ sprout_str *s = sprout_raw(n); sprout_copy(s->d, p, n); return sprout_done(s); }
static sprout_str *sprout_ascii1[128];
static inline char *sprout_byte_str(unsigned char c){ if (!sprout_ascii1[c]) { sprout_str *s = sprout_raw_heap(1); s->d[0] = (char)c; s->u16 = 1; s->rc = -1; sprout_ascii1[c] = s; } return sprout_ascii1[c]->d; }
static struct { int64_t rc, len, u16; uint64_t h; int64_t room, born; char d[32]; } sprout_empty_s = { -1, 0, 0, 0, 1, 0, "" }, sprout_true_s = { -1, 4, 4, 0, 1, 0, "true" }, sprout_false_s = { -1, 5, 5, 0, 1, 0, "false" };
#define SPROUT_EMPTY (sprout_empty_s.d)
/* n bytes from somewhere in a string (ascii: they are for sure) as a string of their own */
SPROUT_APART char *sprout_piece_any(const char *p, int64_t n, _Bool ascii){
  if (n < 16) {
    if (!n) return SPROUT_EMPTY;
    sprout_16 x = sprout_first(sprout_get16(p), n);
    if (ascii || !(x & SPROUT_TOPS)) return n == 1 ? sprout_byte_str((unsigned char)x) : sprout_short(x, n, n);
  }
  sprout_str *s = sprout_raw(n); sprout_copy(s->d, p, n); if (!ascii) return sprout_done(s);
  s->u16 = n; return s->d;
}
static inline __attribute__((always_inline)) char *sprout_piece(const char *p, int64_t n, _Bool ascii){
  sprout_str *s; if (!ascii || n < 2 || !(s = sprout_at_hand(n))) return sprout_piece_any(p, n, ascii);
  if (n < 16) sprout_put16(s->d, sprout_first(sprout_get16(p), n)); else { int64_t i = 0; do { sprout_put16(s->d + i, sprout_get16(p + i)); i += 16; } while (i < n); s->d[n] = 0; }
  s->u16 = n; return s->d;
}
void sprout_cap_begin(void){ if (sprout_ncap == 64) sprout_die("output capture nested too deeply"); sprout_caps[sprout_ncap++].n = 0; }
char *sprout_cap_end(void){ sprout_sb *s = &sprout_caps[--sprout_ncap]; return sprout_str_new(s->b ? s->b : "", s->n); }
/* Text from C (a char* a library returned): copy it, since C often reuses the buffer. */
char *sprout_ptr_str(const char *p){ return p ? sprout_str_new(p, (int64_t)strlen(p)) : SPROUT_EMPTY; }

/* ---- UTF-16 units, for the rare non-ASCII index, slice or compare ---- */
static inline unsigned sprout_cp_at(const unsigned char *p, int64_t *k){   /* decode one code point, set its byte length */
  unsigned c = p[0];
  if (c < 0x80) { *k = 1; return c; }
  if (c < 0xE0) { *k = 2; return ((c & 0x1F) << 6) | (p[1] & 0x3F); }
  if (c < 0xF0) { *k = 3; return ((c & 0x0F) << 12) | ((p[1] & 0x3F) << 6) | (p[2] & 0x3F); }
  *k = 4; return ((c & 0x07) << 18) | ((p[1] & 0x3F) << 12) | ((p[2] & 0x3F) << 6) | (p[3] & 0x3F);
}
static int sprout_put_cp(unsigned char *o, unsigned cp){
  if (cp < 0x80) { o[0] = cp; return 1; }
  if (cp < 0x800) { o[0] = 0xC0 | (cp >> 6); o[1] = 0x80 | (cp & 0x3F); return 2; }
  if (cp < 0x10000) { o[0] = 0xE0 | (cp >> 12); o[1] = 0x80 | ((cp >> 6) & 0x3F); o[2] = 0x80 | (cp & 0x3F); return 3; }
  o[0] = 0xF0 | (cp >> 18); o[1] = 0x80 | ((cp >> 12) & 0x3F); o[2] = 0x80 | ((cp >> 6) & 0x3F); o[3] = 0x80 | (cp & 0x3F); return 4;
}
/* Finding unit i means going through all the characters before it. So for the last few long strings asked about, where every 64th
   unit is gets remembered, as far as anyone asked: the byte its character starts at, times two, plus one for the second half of a pair. */
static struct sprout_marks { const char *of; int64_t n, cap, *at; } sprout_marks[4]; static int sprout_marked;
static void sprout_marks_drop(const char *p){ for (int k = 0; k < 4; k++) if (sprout_marks[k].of && (!p || sprout_marks[k].of == p)) { free(sprout_marks[k].at); sprout_marks[k].of = 0; } }
static int64_t sprout_unit_from(const unsigned char *p, int64_t at, int64_t u){  /* u units on from a place written as above */
  int64_t i = at >> 1; u += at & 1;
  while (u) { unsigned c = p[i]; if (u == 1 && c >= 0xF0) return i * 2 + 1; u -= c >= 0xF0 ? 2 : 1; i += c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4; }
  return i * 2;
}
static int64_t sprout_unit(sprout_str *s, int64_t i){                       /* 0 <= i <= u16 */
  const unsigned char *p = (const unsigned char *)s->d;
  if (i == s->u16) return s->len * 2;
  if (i < 128) return sprout_unit_from(p, 0, i);
  struct sprout_marks *m = 0; int64_t k = i >> 6;
  for (int q = 0; q < 4; q++) if (sprout_marks[q].of == s->d) m = &sprout_marks[q];
  if (!m) { m = &sprout_marks[sprout_marked++ & 3]; if (m->of) free(m->at); m->of = s->d; m->n = m->cap = 0; m->at = 0; }
  if (k >= m->cap) { m->cap = k + 1 > m->cap * 2 ? k + 64 : m->cap * 2; m->at = realloc(m->at, (size_t)m->cap * 8); if (!m->at) sprout_die("out of memory"); if (!m->n) m->at[m->n++] = 0; }
  for (; m->n <= k; m->n++) m->at[m->n] = sprout_unit_from(p, m->at[m->n - 1], 64);
  return sprout_unit_from(p, m->at[k], i & 63);
}
static char *sprout_units(sprout_str *s, int64_t a, int64_t b){             /* units a to b, of a string that isn't all ASCII */
  int64_t x = sprout_unit(s, a), y = b - a < 64 ? sprout_unit_from((const unsigned char *)s->d, x, b - a) : sprout_unit(s, b), from = x >> 1, to = y >> 1, k;
  if (!((x | y) & 1)) return sprout_piece(s->d + from, to - from, 0);
  sprout_str *r = sprout_raw(to - from + 6); unsigned char *o = (unsigned char *)r->d; int64_t n = 0;     /* cut through a pair: half of it is a character of its own */
  if (x & 1) { unsigned cp = sprout_cp_at((unsigned char *)s->d + from, &k); n = sprout_put_cp(o, 0xDC00 + (cp & 0x3FF)); from += k; }
  if (to > from) { sprout_copy(r->d + n, s->d + from, to - from); n += to - from; }
  if (y & 1 && to >= from) { unsigned cp = sprout_cp_at((unsigned char *)s->d + to, &k); n += sprout_put_cp(o + n, 0xD800 + ((cp - 0x10000) >> 10)); }
  r->len = n; o[n] = 0; r->u16 = b - a; return r->d;
}

/* ---- the string builtins (arguments and results are Sprout strings) ---- */
int64_t sprout_str_len(const char *a){ return VS(a)->u16; }
/* May joining these make one character of two halves? */
static inline _Bool sprout_halves(sprout_str *a, sprout_str *b){ return (unsigned char)b->d[0] == 0xED && a->len && (unsigned char)a->d[a->len - 1] >= 0x80; }
SPROUT_APART char *sprout_concat_any(const char *ap, const char *bp){
  sprout_str *a = VS(ap), *b = VS(bp); int64_t n = a->len + b->len;
  if (!a->len) return sprout_keep(bp); if (!b->len) return sprout_keep(ap);
  _Bool odd = sprout_halves(a, b);
  if (n < 16 && !odd) return sprout_short(sprout_get16(a->d) | sprout_get16(b->d) << (8 * a->len), n, a->u16 + b->u16);
  sprout_str *s = sprout_raw(n); sprout_copy(s->d, a->d, a->len); sprout_copy(s->d + a->len, b->d, b->len);
  if (odd) return sprout_done(s);
  s->u16 = a->u16 + b->u16; return s->d;
}
char *sprout_str_concat(const char *ap, const char *bp){
  sprout_str *a = VS(ap), *b = VS(bp); int64_t n = a->len, m = b->len; sprout_str *s;
  if (n < 16 && m && n + m < 16 && (unsigned char)bp[0] != 0xED && (s = sprout_at_hand(n + m))) { s->u16 = a->u16 + b->u16; sprout_put16(s->d, sprout_get16(ap) | sprout_get16(bp) << (8 * n)); return s->d; }
  return sprout_concat_any(ap, bp);
}
/* ---- a string that grows where it is ----
   What a failure has to put back in a variable: the string is held, which leaves it free to grow. slot is where that's kept. -> how long it is now */
void sprout_str_unhold(char *p){ sprout_str *s = VS(p); if (s->rc < 0) return; s->room -= SPROUT_HELD; if (!s->rc && s->room < SPROUT_HELD) sprout_let_go(p, 's'); }
void sprout_str_unheld(char **slot){ char *p = *slot; *slot = 0; if (p) sprout_str_unhold(p); }
int64_t sprout_str_hold(char **slot, char *p){ sprout_str_unheld(slot); sprout_str *s = VS(p); *slot = p; if (s->rc >= 0) s->room += SPROUT_HELD; return s->len; }
/* as short as it was */
void sprout_str_back(char *p, int64_t len){
  sprout_str *s = VS(p); if (s->len <= len) return;
  if (s->u16 != s->len) { sprout_marks_drop(p); s->u16 -= sprout_u16_of((unsigned char *)p + len, s->len - len); } else s->u16 = len;
  s->len = len; s->h = 0; if (len < 16) sprout_put16(p, sprout_first(sprout_get16(p), len)); else p[len] = 0;
}
/* About to grow. how: twice the number of references that are the place's and the caller's own (if there are more, somebody else has it; 0: the
   place has another string by now), and one more if a failure has to put the place back. */
static inline void sprout_str_note(sprout_str *a, int64_t how){ if (how & 1 && a->born < sprout_tx_inner) { sprout_tx_grows(a->d, a->len, a->born); a->room += SPROUT_HELD; a->born = sprout_tx_inner; } }
/* a new string of len bytes, the first of them those of a, with room for as many again if it's for a place where it can grow */
static inline sprout_str *sprout_roomy(sprout_str *a, int64_t len, int64_t how){
  sprout_str *s = sprout_blank(!how ? len : len < 16 ? 32 : len * 2, how != 0); s->len = len; s->born = sprout_tx_clk_; sprout_put16(s->d, 0); sprout_copy(s->d, a->d, a->len); return s;
}
/* a with b behind it, for the place that has a. Null: it has grown, and there's nothing to store. Otherwise a new string for that place. */
char *sprout_str_append(const char *ap, const char *bp, int64_t how){
  sprout_str *a = VS(ap), *b = VS(bp); int64_t n = a->len + b->len;
  if (!b->len) return how ? 0 : sprout_keep(ap);
  _Bool odd = sprout_halves(a, b);
  if (!odd && a->rc == how >> 1 && n < (int64_t)(uint32_t)a->room * 16) {
    sprout_str_note(a, how); sprout_copy(a->d + a->len, b->d, b->len); a->u16 += b->u16; a->len = n; a->h = 0; a->d[n] = 0; return 0;
  }
  int64_t u16 = a->u16 + b->u16; sprout_str *s = sprout_roomy(a, n, how); sprout_copy(s->d + a->len, b->d, b->len); s->d[n] = 0;
  if (odd) sprout_done(s); else s->u16 = u16;
  return s->d;
}
/* The order is that of UTF-16 units, like JavaScript's. For ASCII that's the order of the bytes, eight at a time with the first one on
   top; and also for other characters, unless one of the two that differ first takes four bytes: its first unit comes before U+E000. */
static inline uint64_t sprout_front(const char *p){ return __builtin_bswap64(sprout_eight(p)); }
static int sprout_cmp_on(sprout_str *a, sprout_str *b){                      /* the first 16 bytes may differ too */
  int64_t n = a->len < b->len ? a->len : b->len, i = 0;
  while (i + 8 <= n && sprout_eight(a->d + i) == sprout_eight(b->d + i)) i += 8;
  while (i < n && a->d[i] == b->d[i]) i++;
  if (i == n) return a->len < b->len ? -1 : a->len > b->len;
  const unsigned char *x = (const unsigned char *)a->d + i, *y = (const unsigned char *)b->d + i;
  if ((*x < 0xED) | (*y < 0xED) | ((*x < 0xF0) & (*y < 0xF0))) return *x < *y ? -1 : 1;
  int64_t k; unsigned p = sprout_cp_at(x, &k), q = sprout_cp_at(y, &k);     /* both are whole: the bytes before are the same */
  if (p >= 0x10000 && q >= 0x10000) return p < q ? -1 : 1;
  unsigned u = p >= 0x10000 ? 0xD800 + ((p - 0x10000) >> 10) : p, v = q >= 0x10000 ? 0xD800 + ((q - 0x10000) >> 10) : q;
  if (u != v) return u < v ? -1 : 1;
  /* half a pair against the same half of a whole one: the next unit decides */
  _Bool pair = p >= 0x10000; sprout_str *s = pair ? b : a; const unsigned char *z = (pair ? y : x) + 3;
  unsigned rest = 0xDC00 + (((pair ? p : q) - 0x10000) & 0x3FF), next = z < (const unsigned char *)s->d + s->len ? sprout_cp_at(z, &k) : 0;
  if (next >= 0x10000) next = 0xD800 + ((next - 0x10000) >> 10);
  return (next < rest) == pair ? 1 : -1;
}
static inline int sprout_cmp(sprout_str *a, sprout_str *b){
  uint64_t x = sprout_front(a->d), y = sprout_front(b->d);
  if (x != y && a->u16 == a->len && b->u16 == b->len) return x < y ? -1 : 1;
  return sprout_cmp_on(a, b);
}
int sprout_str_cmp(const char *ap, const char *bp){ return ap == bp ? 0 : sprout_cmp(VS(ap), VS(bp)); }
static inline _Bool sprout_same(const char *ap, const char *bp){
  sprout_str *a = VS(ap), *b = VS(bp);
  if (ap == bp) return 1; if (a->len != b->len) return 0;
  return sprout_get16(ap) == sprout_get16(bp) && (a->len <= 16 || !memcmp(ap + 16, bp + 16, (size_t)a->len - 16));
}
_Bool sprout_str_eq(const char *ap, const char *bp){ return sprout_same(ap, bp); }
char *sprout_str_at(const char *p, int64_t i){              /* s[i]: one UTF-16 unit; null = out of range */
  sprout_str *s = VS(p);
  if ((uint64_t)i >= (uint64_t)s->u16) return 0;
  return s->u16 == s->len ? sprout_byte_str((unsigned char)s->d[i]) : sprout_units(s, i, i + 1);
}
char *sprout_str_slice(const char *p, int64_t a, int64_t b){   /* null = bad range (fails) */
  sprout_str *s = VS(p);
  if (a < 0 || a > b || b > s->u16) return 0;
  if (a == b) return SPROUT_EMPTY;
  if (a == 0 && b == s->u16) return sprout_keep(p);
  return s->u16 == s->len ? sprout_piece(s->d + a, b - a, 1) : sprout_units(s, a, b);
}
/* for c in s: code points, as JavaScript's string iterator does. *pos is a byte offset. */
char *sprout_str_next(const char *p, int64_t *pos){
  unsigned char c = (unsigned char)p[*pos];
  int k = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
  char *r = k == 1 ? sprout_byte_str(c) : sprout_piece(p + *pos, k, 0);
  *pos += k; return r;
}
int64_t sprout_str_bytes(const char *p){ return VS(p)->len; }
int64_t sprout_str_find(const char *p, const char *q){       /* -1 = not found (fails) */
  sprout_str *s = VS(p), *sub = VS(q);
  if (!sub->len) return 0;
  const char *at = sprout_memmem(s->d, s->len, sub->d, sub->len);
  if (!at) return -1;
  return s->u16 == s->len ? at - s->d : sprout_u16_of((const unsigned char *)s->d, at - s->d);
}
static inline _Bool sprout_here(const char *p, sprout_str *x){ return x->len < 16 ? sprout_first(sprout_get16(p), x->len) == sprout_get16(x->d) : !memcmp(p, x->d, (size_t)x->len); }
_Bool sprout_str_starts_with(const char *p, const char *q){ sprout_str *s = VS(p), *x = VS(q); return x->len <= s->len && sprout_here(s->d, x); }
_Bool sprout_str_ends_with(const char *p, const char *q){ sprout_str *s = VS(p), *x = VS(q); return x->len <= s->len && sprout_here(s->d + s->len - x->len, x); }
char *sprout_str_repeat(const char *p, int64_t n){
  sprout_str *s = VS(p);
  if (n <= 0 || !s->len) return SPROUT_EMPTY;
  sprout_str *r = sprout_raw(s->len * n);
  for (int64_t i = 0; i < n; i++) sprout_copy(r->d + i * s->len, s->d, s->len);
  if ((unsigned char)s->d[0] == 0xED) return sprout_done(r);
  r->u16 = s->u16 * n; return r->d;
}
static inline int sprout_js_space(unsigned cp){              /* String.prototype.trim's whitespace */
  if (cp > 32 && cp < 0xA0) return 0;
  return cp == 9 || cp == 10 || cp == 11 || cp == 12 || cp == 13 || cp == 32 || cp == 0xA0 || cp == 0x1680 || (cp >= 0x2000 && cp <= 0x200A)
    || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF;
}
static void sprout_trim_range(sprout_str *s, int64_t *a, int64_t *b){
  const unsigned char *p = (const unsigned char *)s->d; int64_t i = 0, j = s->len, k;
  while (i < j && sprout_js_space(sprout_cp_at(p + i, &k))) i += k;
  while (j > i) { int64_t q = j - 1; while (q > i && (p[q] & 0xC0) == 0x80) q--; if (!sprout_js_space(sprout_cp_at(p + q, &k))) break; j = q; }
  *a = i; *b = j;
}
char *sprout_str_trim(const char *p){
  sprout_str *s = VS(p); int64_t a, b; sprout_trim_range(s, &a, &b);
  return a == 0 && b == s->len ? sprout_keep(p) : sprout_piece(s->d + a, b - a, s->u16 == s->len);
}
static char *sprout_case(const char *src, int up){
  sprout_str *s = VS(src); const unsigned char *p = (const unsigned char *)s->d; int64_t n = 0;
  if (s->u16 == s->len) {
    sprout_str *r = sprout_raw(s->len); unsigned char *o = (unsigned char *)r->d, from = up ? 'a' : 'A';
    for (int64_t i = 0; i < s->len; i++) o[i] = p[i] ^ ((unsigned char)(p[i] - from) < 26 ? 32 : 0);
    r->u16 = s->len; return r->d;
  }
  sprout_str *r = sprout_raw(s->len * 3); unsigned char *o = (unsigned char *)r->d;
  for (int64_t i = 0, k; i < s->len; i += k) {
    unsigned c = sprout_cp_at(p + i, &k);
    if (c < 0x80) { o[n++] = up ? (c >= 'a' && c <= 'z' ? c - 32 : c) : (c >= 'A' && c <= 'Z' ? c + 32 : c); continue; }
    if (up && c == 0xDF) { o[n++] = 'S'; o[n++] = 'S'; continue; }      /* German sharp s, as JavaScript does */
    if (c >= 0xD800 && c < 0xE000) { memcpy(o + n, p + i, (size_t)k); n += k; continue; }
    n += sprout_put_cp(o + n, (unsigned)(up ? towupper((wint_t)c) : towlower((wint_t)c)));
  }
  r->len = n; r->d[n] = 0; return sprout_done(r);
}
char *sprout_str_upper(const char *s){ return sprout_case(s, 1); }
char *sprout_str_lower(const char *s){ return sprout_case(s, 0); }
char *sprout_str_char(int64_t c){                            /* String.fromCodePoint */
  if (c < 0 || c > 0x10FFFF) sprout_die("char(): not a valid code point");
  if (c < 0x80) return sprout_byte_str((unsigned char)c);
  unsigned char b[4]; int k = sprout_put_cp(b, (unsigned)c); return sprout_str_new((char *)b, k);
}
int64_t sprout_str_code(const char *p){ sprout_str *s = VS(p); int64_t k; return s->len ? (int64_t)sprout_cp_at((const unsigned char *)s->d, &k) : -1; }
VA *sprout_arr_new(int64_t n);
void sprout_arr_push(VA *a, int64_t v);
static void sprout_push_str(VA *a, char *s){ union { int64_t i; void *p; } u; u.p = sprout_in_arena(s, 's') ? sprout_str_lift(s) : s; sprout_arr_push(a, u.i); }   /* arrays live on the heap */
/* Which of the next SPROUT_STEP bytes are c: a bit for each, SPROUT_BIT apart */
#ifdef __SSE2__
#define SPROUT_STEP 16
#define SPROUT_BIT 1
static inline uint64_t sprout_hits(const char *p, char c){ typedef char v16 __attribute__((vector_size(16))); v16 x; memcpy(&x, p, 16); return (uint64_t)(uint32_t)__builtin_ia32_pmovmskb128((v16)(x == (x - x + c))); }
#else
#define SPROUT_STEP 8
#define SPROUT_BIT 8
static inline uint64_t sprout_hits(const char *p, char c){ uint64_t x = sprout_eight(p) ^ 0x0101010101010101ULL * (unsigned char)c, y = 0x7F7F7F7F7F7F7F7FULL; return ~(((x & y) + y) | x | y) >> 7; }
#endif
static inline uint64_t sprout_hits_to(const char *p, const char *end, char c){ uint64_t m = sprout_hits(p, c); return end - p < SPROUT_STEP ? m & ((1ULL << (SPROUT_BIT * (end - p))) - 1) : m; }
/* The first c between p and end, or end: bytes of a string, so some more can be read past them. */
static inline const char *sprout_seek(const char *p, const char *end, char c){
  for (; p < end; p += SPROUT_STEP) { uint64_t m = sprout_hits_to(p, end, c); if (m) return p + __builtin_ctzll(m) / SPROUT_BIT; }
  return end;
}
/* The next piece of s, up to sep or the end; null after the last one. *pos is where it starts, -1 when there are no more. */
char *sprout_str_part(const char *sp, const char *sepp, int64_t *pos){
  sprout_str *s = VS(sp), *sep = VS(sepp); int64_t at = *pos;
  if (at < 0) return 0;
  if (!sep->len) { if (at >= s->u16) return 0; *pos = at + 1; return sprout_str_at(sp, at); }       /* "" splits into UTF-16 units */
  const char *p = s->d + at, *end = s->d + s->len, *q;
  if (sep->len == 1) q = sprout_seek(p, end, sep->d[0]);
  else if (!(q = end - p >= sep->len ? sprout_memmem(p, end - p, sep->d, sep->len) : 0)) q = end;
  *pos = q == end ? -1 : q - s->d + sep->len;                                 /* (the separator can't be at the very end: there it starts before it) */
  return sprout_piece(p, q - p, s->u16 == s->len);
}
VA *sprout_str_split(const char *sp, const char *sepp){
  VA *a = sprout_arr_new(0); a->ed = "s"; sprout_str *s = VS(sp);
  if (VS(sepp)->len == 1) {                                  /* first how many there are, then all of them */
    const char *p = s->d, *end = p + s->len, *from = p; char c = sepp[0]; _Bool ascii = s->u16 == s->len; int64_t n = 1, k = 0;
    for (const char *q = p; q < end; q += SPROUT_STEP) n += __builtin_popcountll(sprout_hits_to(q, end, c));
    a->cap = n > 4 ? n : 4; a->w = 8; a->data = sprout_take((size_t)a->cap * 8);
    #define SPROUT_PIECE(upto) { char *x = sprout_piece(from, (upto) - from, ascii); a->data[k++] = (int64_t)(intptr_t)(VAR.on && sprout_in_arena(x, 's') ? sprout_str_lift(x) : x); }       /* (arrays live on the heap) */
    for (; p < end; p += SPROUT_STEP) for (uint64_t m = sprout_hits_to(p, end, c); m; m &= m - 1) { const char *at = p + __builtin_ctzll(m) / SPROUT_BIT; SPROUT_PIECE(at) from = at + 1; }
    SPROUT_PIECE(end)
    a->len = n; return a;
  }
  int64_t pos = 0; for (char *x; (x = sprout_str_part(sp, sepp, &pos)); ) sprout_push_str(a, x);
  return a;
}
char *sprout_str_join(VA *xs, const char *sepp){             /* join for [str] */
  sprout_str *sep = VS(sepp); int64_t n = 0, u16 = 0; _Bool odd = 0;
  for (int64_t i = 0; i < xs->len; i++) { sprout_str *x = VS((char *)(intptr_t)xs->data[i]); n += x->len; u16 += x->u16; odd |= (unsigned char)x->d[0] == 0xED; }
  if (xs->len) { n += (xs->len - 1) * sep->len; u16 += (xs->len - 1) * sep->u16; odd |= (unsigned char)sep->d[0] == 0xED; }
  sprout_str *r = sprout_raw(n); char *o = r->d;
  for (int64_t i = 0; i < xs->len; i++) {
    sprout_str *x = VS((char *)(intptr_t)xs->data[i]);
    if (i) { sprout_copy(o, sep->d, sep->len); o += sep->len; }
    sprout_copy(o, x->d, x->len); o += x->len;
  }
  if (odd) return sprout_done(r);                            /* may join surrogates */
  r->u16 = u16; return r->d;
}
char *sprout_str_replace(const char *s, const char *a, const char *b){   /* s.split(a).join(b) */
  VA *parts = sprout_str_split(s, a); char *r = sprout_str_join(parts, b); sprout_release(parts, 'a'); return r;
}

/* to_int: the JS backend's rules (trim, drop _, optional sign, then 0x / 0b / 0o or decimal digits; and it has to fit). */
static int64_t sprout_to_int_all(const char *sp, _Bool *ok){
  sprout_str *s = VS(sp); int64_t a, b; sprout_trim_range(s, &a, &b); const char *p = s->d + a, *e = s->d + b, *q; *ok = 0;
  while (p < e && *p == '_') p++;
  int neg = 0, base = 10; if (p < e && (*p == '-' || *p == '+')) neg = *p++ == '-';
  while (p < e && *p == '_') p++;
  if (p < e && *p == '0') {
    for (q = p + 1; q < e && *q == '_'; q++) { }
    if (q < e && (*q == 'x' || *q == 'b' || *q == 'o')) { base = *q == 'x' ? 16 : *q == 'b' ? 2 : 8; p = q + 1; }
  }
  uint64_t v = 0; int any = 0, big = 0;
  for (; p < e; p++) {
    if (*p == '_') continue;
    int d = *p >= '0' && *p <= '9' ? *p - '0' : *p >= 'a' && *p <= 'f' ? *p - 'a' + 10 : *p >= 'A' && *p <= 'F' ? *p - 'A' + 10 : 99;
    if (d >= base) return 0;
    any = 1; if (v > (UINT64_MAX - (uint64_t)d) / (uint64_t)base) big = 1; else v = v * (uint64_t)base + (uint64_t)d;
  }
  if (!any || big || v > (uint64_t)INT64_MAX + (uint64_t)neg) return 0;
  *ok = 1; return neg ? (int64_t)(0 - v) : (int64_t)v;
}
/* the eight digits in x, the first one lowest, as a number */
static inline uint64_t sprout_from_digits(uint64_t x){
  x = (x * 10 + (x >> 8)) & 0x00FF00FF00FF00FFULL; x = (x * 100 + (x >> 16)) & 0x0000FFFF0000FFFFULL; return (x * 10000 + (x >> 32)) & 0xFFFFFFFFULL;
}
int64_t sprout_to_int(const char *sp, _Bool *ok){
  sprout_str *s = VS(sp); int64_t n = s->len;
  if ((uint64_t)(n - 1) < 8) {                               /* nothing but digits, most often: put them at the end of eight, with zeros before them */
    uint64_t a = (sprout_eight(sp) ^ 0x3030303030303030ULL) << (64 - 8 * n);       /* a byte that's over 9 now wasn't a digit */
    if (!(((a + 0x7676767676767676ULL) | a) & 0x8080808080808080ULL)) { *ok = 1; return (int64_t)sprout_from_digits(a); }
  } else if ((uint64_t)(n - 1) < 15) {
    sprout_16 x = (sprout_get16(sp) ^ (((sprout_16)0x3030303030303030ULL << 64) | 0x3030303030303030ULL)) << (8 * (16 - n));
    uint64_t a = (uint64_t)x, b = (uint64_t)(x >> 64);
    if (!(((a + 0x7676767676767676ULL) | a | (b + 0x7676767676767676ULL) | b) & 0x8080808080808080ULL)) { *ok = 1; return (int64_t)(sprout_from_digits(a) * 100000000 + sprout_from_digits(b)); }
  }
  return sprout_to_int_all(sp, ok);
}
/* Up to 19 digits, and a power of ten no larger than 10^22 either way: with both exact as a double, one multiplication or division is the
   closest double there is. *p has been checked: digits, maybe a point and more digits, maybe an exponent. */
static double sprout_decimal(const char *p){
  static const double ten[] = { 1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22 };
  uint64_t m = 0; int e = 0, n = 0, x = 0, neg = 0; const char *q = p;
  for (; *q >= '0' && *q <= '9'; q++) { m = m * 10 + (uint64_t)(*q - '0'); n += m != 0; }
  if (*q == '.') for (q++; *q >= '0' && *q <= '9'; q++) { m = m * 10 + (uint64_t)(*q - '0'); n += m != 0; e--; }
  if (*q == 'e' || *q == 'E') { q++; if (*q == '+' || *q == '-') neg = *q++ == '-'; for (; *q >= '0' && *q <= '9'; q++) if (x < 10000) x = x * 10 + (*q - '0'); e += neg ? -x : x; }
  if (n <= 19 && m <= 1ULL << 53 && e >= -22 && e <= 22) return e < 0 ? (double)m / ten[-e] : (double)m * ten[e];
  return strtod(p, 0);
}
/* to_float: decimal with optional exponent, or inf / nan (the JS backend's rules) */
static double sprout_float_in(char *buf, const char *d, int64_t n, _Bool *ok);
double sprout_to_float(const char *sp, _Bool *ok){
  sprout_str *s = VS(sp); int64_t a, b; sprout_trim_range(s, &a, &b);
  char few[512]; int64_t n = b - a; *ok = 0; if (n <= 0) return 0;
  if (n < 512) return sprout_float_in(few, s->d + a, n, ok);
  char *buf = malloc((size_t)n + 1); if (!buf) sprout_no_memory();
  double x = sprout_float_in(buf, s->d + a, n, ok); free(buf); return x;
}
static double sprout_float_in(char *buf, const char *d, int64_t n, _Bool *ok){      /* (buf: room for them and one more) */
  sprout_copy(buf, d, n); buf[n] = 0;
  char *p = buf; int neg = 0; if (*p == '-' || *p == '+') { neg = *p == '-'; p++; }
  if (p + 3 == buf + n && !strcmp(p, "inf")) { *ok = 1; return neg ? -INFINITY : INFINITY; }
  if (p + 3 == buf + n && !strcmp(p, "nan")) { *ok = 1; return NAN; }
  int digits = 0, i = 0;
  while (p[i] >= '0' && p[i] <= '9') { i++; digits++; }
  if (p[i] == '.') { i++; while (p[i] >= '0' && p[i] <= '9') { i++; digits++; } }
  if (!digits) return 0;
  if (p[i] == 'e' || p[i] == 'E') { i++; if (p[i] == '+' || p[i] == '-') i++; if (!(p[i] >= '0' && p[i] <= '9')) return 0; while (p[i] >= '0' && p[i] <= '9') i++; }
  if (p + i != buf + n) return 0;                            /* (a zero inside doesn't end it) */
  *ok = 1; double x = sprout_decimal(p); return neg ? -x : x;
}
/* int("12 apples") is the whole number a text begins with, 0 if there's none */
int64_t sprout_str_parse_int(const char *sp, int64_t line){
  sprout_str *s = VS(sp); int64_t a, b; sprout_trim_range(s, &a, &b);
  const char *p = s->d + a, *e = s->d + b; int neg = 0, base = 10, big = 0; uint64_t v = 0;
  if (p < e && (*p == '-' || *p == '+')) { neg = *p == '-'; p++; }
  if (e - p > 2 && p[0] == '0' && (p[1] | 32) == 'x') { base = 16; p += 2; }
  for (; p < e; p++) {
    int c = *p | 32, d = *p >= '0' && *p <= '9' ? *p - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : 99; if (d >= base) break;
    if (v > (UINT64_MAX - (uint64_t)d) / (uint64_t)base) big = 1; else v = v * (uint64_t)base + (uint64_t)d;
  }
  if (big || v > (uint64_t)INT64_MAX + (uint64_t)neg) { fflush(stdout); fprintf(stderr, "integer overflow: int() of a text whose number doesn't fit in 64 bits (line %lld)\n", (long long)line); exit(3); }
  return neg ? (int64_t)(0 - v) : (int64_t)v;
}
/* float("...") is JavaScript's Number(...) */
static double sprout_number_in(char *buf, const char *d, int64_t n);
double sprout_str_number(const char *sp){
  sprout_str *s = VS(sp); int64_t a, b; sprout_trim_range(s, &a, &b);
  char few[512]; int64_t n = b - a; if (!n) return 0;
  if (n < 512) return sprout_number_in(few, s->d + a, n);
  char *buf = malloc((size_t)n + 1); if (!buf) sprout_no_memory();
  double x = sprout_number_in(buf, s->d + a, n); free(buf); return x;
}
static double sprout_number_in(char *buf, const char *from, int64_t n){      /* (buf: room for them and one more) */
  sprout_copy(buf, from, n); buf[n] = 0; char *p = buf;
  if (p[0] == '0' && ((p[1] | 32) == 'x' || (p[1] | 32) == 'o' || (p[1] | 32) == 'b')) {
    int k = (p[1] | 32) == 'x' ? 4 : (p[1] | 32) == 'o' ? 3 : 1, e = 0; uint64_t v = 0; p += 2; if (p == buf + n) return NAN;
    for (; p < buf + n; p++) {       /* what no longer fits only counts for how it's rounded: whether anything there isn't 0 */
      int c = *p | 32, d = *p >= '0' && *p <= '9' ? *p - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : 99; if (d >= 1 << k) return NAN;
      if (v >> 59) { v |= d != 0; if (e < 2000) e += k; } else v = v << k | (uint64_t)d;
    }
    return ldexp((double)v, e);
  }
  int neg = 0; if (*p == '-' || *p == '+') { neg = *p == '-'; p++; }
  if (p + 8 == buf + n && !strcmp(p, "Infinity")) return neg ? -INFINITY : INFINITY;
  int digits = 0, i = 0;
  while (p[i] >= '0' && p[i] <= '9') { i++; digits++; }
  if (p[i] == '.') { i++; while (p[i] >= '0' && p[i] <= '9') { i++; digits++; } }
  if (!digits) return NAN;
  if (p[i] == 'e' || p[i] == 'E') { i++; if (p[i] == '+' || p[i] == '-') i++; if (!(p[i] >= '0' && p[i] <= '9')) return NAN; while (p[i] >= '0' && p[i] <= '9') i++; }
  if (p + i != buf + n) return NAN;
  double x = sprout_decimal(p); return neg ? -x : x;
}

/* ---- numbers and values as text ---- */
/* The eight digits of v < 10^8, the first one lowest: split in two, and those in two, and those in two again. */
static inline uint64_t sprout_eight_digits(uint64_t v){
  uint64_t x = v / 10000 | (v % 10000) << 32, h = x * 10486 >> 20 & 0x0000007F0000007FULL;
  x = h | (x - h * 100) << 16; h = x * 103 >> 10 & 0x000F000F000F000FULL;
  return h | (x - h * 10) << 8;
}
/* Whole numbers of at most 16 characters, as a string would hold them, and how many those are. */
#define SPROUT_FITS(v) ((uint64_t)(v) + 999999999999999ULL < 10999999999999999ULL)
static const uint32_t sprout_three[1000] = { ${THREE} };        /* 0 to 999 in three digits, and how many of them are zeros in front */
SPROUT_APART sprout_16 sprout_digits_any(int64_t v, int64_t *n){
  uint64_t u = v < 0 ? -(uint64_t)v : (uint64_t)v; sprout_16 x; int64_t k;
  if (u < 1000) { uint32_t t = sprout_three[u]; x = (t & 0xFFFFFF) >> (t >> 24); k = 3 - (t >> 27); }
  else if (u < 1000000) { uint32_t q = (uint32_t)u / 1000, t = sprout_three[q]; k = 3 - (t >> 27); x = (t & 0xFFFFFF) >> (t >> 24) | (uint64_t)(sprout_three[u - q * 1000ULL] & 0xFFFFFF) << (8 * k); k += 3; }
  else if (u < 100000000) { uint64_t d = sprout_eight_digits(u); int z = __builtin_ctzll(d) & 56; x = (d | 0x3030303030303030ULL) >> z; k = 8 - (z >> 3); }
  else {
    uint64_t t = u / 100000000, d = sprout_eight_digits(t); int z = __builtin_ctzll(d) & 56; k = 16 - (z >> 3);
    x = (d | 0x3030303030303030ULL) >> z | (sprout_16)(sprout_eight_digits(u - t * 100000000) | 0x3030303030303030ULL) << (64 - z);
  }
  if (v < 0) { x = x << 8 | '-'; k++; }
  *n = k; return x;
}
static inline __attribute__((always_inline)) sprout_16 sprout_digits(int64_t v, int64_t *n){
  if ((uint64_t)v < 1000) { uint32_t t = sprout_three[v]; *n = 3 - (t >> 27); return (t & 0xFFFFFF) >> (t >> 24); }
  return sprout_digits_any(v, n);
}
static sprout_str *sprout_small_ints[256];                                      /* 0 to 255, made once */
char *sprout_str_of_int(int64_t v){
  if ((uint64_t)v < 256) {
    sprout_str *s = sprout_small_ints[v];
    if (!s) { if (v < 10) return sprout_byte_str((unsigned char)('0' + v)); int64_t k; sprout_16 x = sprout_digits(v, &k); s = sprout_raw_heap(k); sprout_put16(s->d, x); s->u16 = k; s->rc = -1; sprout_small_ints[v] = s; }
    return s->d;
  }
  if (SPROUT_FITS(v)) { int64_t k; sprout_16 x = sprout_digits(v, &k); if (k < 16) return sprout_short(x, k, k); sprout_str *s = sprout_raw(k); sprout_put16(s->d, x); s->u16 = k; return s->d; }
  char b[24]; int64_t n = fmt_i(b, v); sprout_str *s = sprout_raw(n); sprout_copy(s->d, b, n); s->u16 = n; return s->d;
}
/* a + str(v) */
SPROUT_APART char *sprout_cat_int_any(const char *ap, int64_t v){
  sprout_str *a = VS(ap); int64_t k;
  if (SPROUT_FITS(v)) {
    sprout_16 x = sprout_digits(v, &k); int64_t n = a->len + k;
    if (n < 16) return sprout_short(sprout_get16(ap) | x << (8 * a->len), n, a->u16 + k);
    char t[16]; sprout_put16(t, x); sprout_str *s = sprout_raw(n); sprout_copy(s->d, ap, a->len); sprout_copy(s->d + a->len, t, k); s->u16 = a->u16 + k; return s->d;
  }
  char *b = sprout_str_of_int(v), *r = sprout_str_concat(ap, b); sprout_release(b, 's'); return r;
}
char *sprout_str_cat_int(const char *ap, int64_t v){
  int64_t n = VS(ap)->len;
  if ((uint64_t)v < 1000 && n < 13) {
    uint32_t t = sprout_three[v]; int64_t k = 3 - (t >> 27); sprout_str *s = sprout_at_hand(n + k);
    if (s) { s->u16 = VS(ap)->u16 + k; sprout_put16(s->d, sprout_get16(ap) | (sprout_16)((t & 0xFFFFFF) >> (t >> 24)) << (8 * n)); return s->d; }
  }
  return sprout_cat_int_any(ap, v);
}
/* One to sixteen strings and whole numbers (bit i of nums: the i-th is one): what they'll look like next to each other */
typedef struct { sprout_16 x[16]; const char *far[16]; int64_t l[16], n, len, u16; _Bool odd; char big[16][24]; } sprout_pieces;
static inline __attribute__((always_inline)) void sprout_look(sprout_pieces *s, int64_t n, const int64_t *v, int64_t nums){
  int64_t len = 0, u16 = 0; _Bool odd = 0;
  for (int64_t i = 0; i < n; i++) {
    int64_t k; s->far[i] = 0;
    if (nums >> i & 1) { if (SPROUT_FITS(v[i])) s->x[i] = sprout_digits(v[i], &k); else { k = fmt_i(s->big[i], v[i]); s->far[i] = s->big[i]; } u16 += k; }
    else { const char *p = (const char *)(intptr_t)v[i]; sprout_str *t = VS(p); k = t->len; u16 += t->u16; odd |= (unsigned char)p[0] == 0xED; if (k < 16) s->x[i] = sprout_get16(p); else s->far[i] = p; }
    s->l[i] = k; len += k;
  }
  s->n = n; s->len = len; s->u16 = u16; s->odd = odd;
}
/* write them from o on; whole blocks of 16 bytes fit up to end */
static inline __attribute__((always_inline)) void sprout_lay(sprout_pieces *s, char *o, char *end){
  end -= 16;
  for (int64_t i = 0; i < s->n; o += s->l[i++]) {
    if (s->far[i]) sprout_copy(o, s->far[i], s->l[i]);
    else if (o <= end) sprout_put16(o, s->x[i]);
    else { char t[16]; sprout_put16(t, s->x[i]); sprout_copy(o, t, s->l[i]); }
  }
}
/* The same all in one go into 256 bytes and a bit, if they fit (and hold no half of a pair): how many bytes, or -1. */
static inline __attribute__((always_inline)) int64_t sprout_set_down(char *b, int64_t n, const int64_t *v, int64_t nums, int64_t *u16){
  char *o = b; int64_t u = 0; unsigned odd = 0;
  for (int64_t i = 0; i < n; i++) {
    int64_t k; if (o > b + 240) return -1;
    if (nums >> i & 1) { if (!SPROUT_FITS(v[i])) return -1; sprout_put16(o, sprout_digits(v[i], &k)); u += k; }
    else { const char *p = (const char *)(intptr_t)v[i]; sprout_str *t = VS(p); k = t->len; u += t->u16; odd |= (unsigned char)p[0] == 0xED; if (k <= 16) sprout_put16(o, sprout_get16(p)); else { if (k > 256 - (o - b)) return -1; sprout_copy(o, p, k); } }
    o += k;
  }
  *u16 = u; return odd ? -1 : o - b;
}
char *sprout_str_cat(int64_t n, const int64_t *v, int64_t nums){
  char b[272]; int64_t u16, len = sprout_set_down(b, n, v, nums, &u16);
  if (len >= 0) {
    if (len < 16) return sprout_short(sprout_get16(b), len, u16);
    sprout_str *s = sprout_blank(len, 0); for (int64_t i = 0; i < len; i += 16) sprout_put16(s->d + i, sprout_get16(b + i));
    s->d[len] = 0; s->u16 = u16; return s->d;
  }
  sprout_pieces p; sprout_look(&p, n, v, nums);
  if (p.len < 16 && !p.odd) { sprout_16 r = 0; for (int64_t i = 0, at = 0; i < n; at += p.l[i++]) r |= p.x[i] << (8 * at); return sprout_short(r, p.len, p.u16); }
  sprout_str *s = sprout_raw(p.len); sprout_lay(&p, s->d, SPROUT_ROOM_END(s)); s->d[p.len] = 0;
  if (p.odd) return sprout_done(s);                          /* may join surrogates */
  s->u16 = p.u16; return s->d;
}
/* What the compiler writes out itself for a few pieces (see quickCat) puts them down in a row with these, and makes a string of them. */
SPROUT_APART int64_t sprout_put_int_any(char *o, int64_t v){ if (SPROUT_FITS(v)) { int64_t k; sprout_put16(o, sprout_digits(v, &k)); return k; } return fmt_i(o, v); }
int64_t sprout_put_int(char *o, int64_t v){ if ((uint64_t)v < 1000) { uint32_t t = sprout_three[v]; sprout_put16(o, (t & 0xFFFFFF) >> (t >> 24)); return 3 - (t >> 27); } return sprout_put_int_any(o, v); }
void sprout_put_text(char *o, const char *p, int64_t n){ sprout_copy(o, p, n); }
SPROUT_APART char *sprout_from_any(const char *b, int64_t len, int64_t u16){
  if (len < 16) return sprout_short(sprout_get16(b), len, u16);
  sprout_str *s = sprout_blank(len, 0); for (int64_t i = 0; i < len; i += 16) sprout_put16(s->d + i, sprout_get16(b + i));
  s->d[len] = 0; s->u16 = u16; return s->d;
}
char *sprout_str_from(const char *b, int64_t len, int64_t u16){
  sprout_str *s = sprout_at_hand(len); if (!s) return sprout_from_any(b, len, u16);
  int64_t i = 0; do { sprout_put16(s->d + i, sprout_get16(b + i)); i += 16; } while (i < len);
  s->d[len] = 0; s->u16 = u16; return s->d;
}
/* the same at the end of a: see sprout_str_append */
char *sprout_str_grow(const char *ap, int64_t n, const int64_t *v, int64_t nums, int64_t how){
  sprout_str *a = VS(ap); int64_t room = (int64_t)(uint32_t)a->room * 16; _Bool mine = a->rc == how >> 1;
  if (mine && a->len >= 16 && room - a->len > 256) {
    int64_t u16, len = sprout_set_down(a->d + a->len, n, v, nums, &u16);
    if (len >= 0) { sprout_str_note(a, how); a->len += len; a->u16 += u16; a->h = 0; a->d[a->len] = 0; return 0; }
    a->d[a->len] = 0;
  }
  sprout_pieces p; sprout_look(&p, n, v, nums);
  if (!p.len) return how ? 0 : sprout_keep(ap);
  if (p.odd) { char *b = sprout_str_cat(n, v, nums), *r = sprout_str_append(ap, b, how); sprout_str_release(b); return r; }
  int64_t len = a->len + p.len;
  if (mine && len < room) {
    sprout_str_note(a, how); sprout_lay(&p, a->d + a->len, SPROUT_ROOM_END(a)); a->len = len; a->u16 += p.u16; a->h = 0; a->d[len] = 0; return 0;
  }
  sprout_str *s = sprout_roomy(a, len, how); sprout_lay(&p, s->d + a->len, SPROUT_ROOM_END(s)); s->d[len] = 0; s->u16 = a->u16 + p.u16; return s->d;
}
char *sprout_str_of_float(double x){ char b[64]; fmt_f(b, sizeof b, x); return sprout_str_new(b, (int64_t)strlen(b)); }     /* str(x): 2.0 */
char *sprout_str_of_float_js(double x){ char b[64]; fmt_js(b, sizeof b, x); return sprout_str_new(b, (int64_t)strlen(b)); }  /* "" + x: 2 */
char *sprout_str_of_bool(_Bool b){ return b ? sprout_true_s.d : sprout_false_s.d; }
static void print_val(int64_t bits, const char *d);
char *sprout_str_of_val(int64_t bits, const char *d){ sprout_cap_begin(); print_val(bits, d); return sprout_cap_end(); }
char *sprout_join_vals(VA *xs, const char *sep, const char *d){   /* join for arrays of non-strings */
  sprout_cap_begin();
  for (int64_t i = 0; i < xs->len; i++) { if (i) sprout_emit(sep, VS(sep)->len); print_val(va_val(xs, i, d), d); }
  return sprout_cap_end();
}

/* ---- bytes <-> text ---- */
VB *sprout_bytes_from_ptr(const void *p, int64_t n);
/* What leaves the program is UTF-8 for others to read: there, half of a pair on its own becomes U+FFFD (as from JavaScript), also three bytes. */
static _Bool sprout_has_half(sprout_str *s){ if (s->u16 != s->len) for (int64_t i = 0; i + 2 < s->len; i++) if ((unsigned char)s->d[i] == 0xED && (s->d[i + 1] & 0xE0) == 0xA0) return 1; return 0; }
VB *sprout_bytes_of(const char *s){
  VB *b = sprout_bytes_from_ptr(s, VS(s)->len); if (!sprout_has_half(VS(s))) return b;
  uint8_t *d = b->data; for (int64_t i = 0; i + 2 < b->len; i++) if (d[i] == 0xED && (d[i + 1] & 0xE0) == 0xA0) { d[i] = 0xEF; d[i + 1] = 0xBF; d[i + 2] = 0xBD; }
  return b;
}
static void sprout_write_out(const char *s, FILE *f){
  if (!sprout_has_half(VS(s))) { fwrite(s, 1, (size_t)VS(s)->len, f); return; }
  VB *b = sprout_bytes_of(s); fwrite(b->data, 1, (size_t)b->len, f); sprout_release(b, 'y');
}
/* text(b) decodes like TextDecoder: each invalid sequence becomes U+FFFD */
char *sprout_text(VB *b){
  const unsigned char *p = b->data; int64_t n = 0, i = 0; unsigned char any = 0; for (; i < b->len; i++) any |= p[i];
  if (any < 0x80) { sprout_str *r = sprout_raw(b->len); sprout_copy(r->d, (const char *)p, b->len); r->u16 = b->len; return r->d; }
  sprout_str *r = sprout_raw(b->len * 3); unsigned char *o = (unsigned char *)r->d;
  i = b->len > 2 && p[0] == 0xEF && p[1] == 0xBB && p[2] == 0xBF ? 3 : 0;      /* some files start with a mark that says they're UTF-8: that's no letter */
  while (i < b->len) {
    unsigned c = p[i]; int need = 0; unsigned cp = 0, lo = 0x80, hi = 0xBF;
    if (c < 0x80) { o[n++] = c; i++; continue; }
    if (c >= 0xC2 && c <= 0xDF) { need = 1; cp = c & 0x1F; }
    else if (c >= 0xE0 && c <= 0xEF) { need = 2; cp = c & 0x0F; if (c == 0xE0) lo = 0xA0; if (c == 0xED) hi = 0x9F; }
    else if (c >= 0xF0 && c <= 0xF4) { need = 3; cp = c & 0x07; if (c == 0xF0) lo = 0x90; if (c == 0xF4) hi = 0x8F; }
    else { o[n++] = 0xEF; o[n++] = 0xBF; o[n++] = 0xBD; i++; continue; }
    int64_t j = i + 1; int good = 1;
    for (int k = 0; k < need; k++, j++) {
      if (j >= b->len || p[j] < lo || p[j] > hi) { good = 0; break; }
      cp = (cp << 6) | (p[j] & 0x3F); lo = 0x80; hi = 0xBF;
    }
    if (good) { n += sprout_put_cp(o + n, cp); i = j; }
    else { o[n++] = 0xEF; o[n++] = 0xBF; o[n++] = 0xBD; i = j; }
  }
  r->len = n; r->d[n] = 0; r->u16 = sprout_u16_of((unsigned char *)r->d, n); return r->d;
}
void sprout_write_file_str(const char *path, const char *s){ FILE *f = fopen(path, "wb"); if (!f) { fprintf(stderr, "runtime error: can't write %s\n", path); exit(1); } sprout_write_out(s, f); fclose(f); }

/* ---- printing ---- */
void sprout_print_s(const char *s){ if (s) sprout_write_out(s, stdout); }
static void print_quoted(const char *sp){                   /* JSON.stringify(s) */
  sprout_str *s = VS(sp); sprout_emit("\"", 1);
  const unsigned char *p = (const unsigned char *)s->d; int64_t run = 0;
  for (int64_t i = 0; i < s->len; i++) {
    unsigned c = p[i]; char esc[8]; int en = 0;
    if (c == '"') { esc[0] = '\\'; esc[1] = '"'; en = 2; }
    else if (c == '\\') { esc[0] = '\\'; esc[1] = '\\'; en = 2; }
    else if (c < 0x20) {
      const char *named = c == 8 ? "\\b" : c == 9 ? "\\t" : c == 10 ? "\\n" : c == 12 ? "\\f" : c == 13 ? "\\r" : 0;
      if (named) { memcpy(esc, named, 2); en = 2; } else en = snprintf(esc, sizeof esc, "\\u%04x", c);
    } else if (c == 0xED && i + 2 < s->len && (p[i+1] & 0xE0) == 0xA0) {   /* lone surrogate */
      en = snprintf(esc, sizeof esc, "\\u%04x", 0xD000 | ((p[i+1] & 0x3F) << 6) | (p[i+2] & 0x3F));
      sprout_emit((const char *)p + i - run, run); run = 0; sprout_emit(esc, en); i += 2; continue;
    }
    if (en) { sprout_emit((const char *)p + i - run, run); run = 0; sprout_emit(esc, en); } else run++;
  }
  sprout_emit((const char *)p + s->len - run, run);
  sprout_emit("\"", 1);
}

/* ---- maps: str keys, insertion-ordered (like a JS Map), 8-byte value slots like arrays ----
   Maps are reference counted like arrays (code 'm'); ed describes the values once one is stored,
   so a freed map releases counted values (structs, arrays, maps, strings). Each entry holds a
   reference to its key, kept after a remove until the entry is dropped (grow) or the map is freed.
   Inside a failure context every change is noted, unless the map was made in it.
   ix finds a key's entry: its slots hold the low half of the key's hash (which is never 0) below the entry's number. */
int64_t *sprout_map_rc(void *m){ return &((sprout_map *)m)->rc; }
static inline uint64_t sprout_fold(uint64_t a, uint64_t b){ unsigned __int128 m = (unsigned __int128)a * b; return (uint64_t)m ^ (uint64_t)(m >> 64); }
static inline uint64_t sprout_hash(const char *p){           /* kept with the string */
  sprout_str *s = VS(p); if (s->h) return s->h;
  uint64_t h = 0x2545F4914F6CDD1DULL * (uint64_t)s->len; const char *d = p, *last = s->len > 16 ? p + s->len - 16 : p;
  for (; d < last; d += 16) h = sprout_fold(sprout_eight(d) ^ 0xA0761D6478BD642FULL, sprout_eight(d + 8) ^ h);
  h = sprout_fold(sprout_eight(last) ^ 0xA0761D6478BD642FULL, sprout_eight(last + 8) ^ 0xE7037ED1A0B428DBULL ^ h);
  return s->h = h | 1;
}
sprout_map *sprout_map_new(void){ sprout_map *m = calloc(1, sizeof *m); if (!m) sprout_die("out of memory"); m->rc = 1; m->born = sprout_tx_clk_; return m; }
void sprout_map_free(void *p){
  sprout_map *m = p;
  if (m->ed && counted_desc(m->ed)) for (int64_t i = 0; i < m->n; i++) if (m->e[i].live > 0) release_bits(m->e[i].v, m->ed);
  for (int64_t i = 0; i < m->n; i++) sprout_release(m->e[i].k, 's');
  free(m->e); free(m->ix); free(m);
}
static inline int64_t sprout_map_find(sprout_map *m, const char *k, uint64_t h, int64_t *slot){
  if (!m->icap) { *slot = -1; return -1; }
  uint64_t mask = (uint64_t)m->icap - 1;
  for (uint64_t j = h >> 32 & mask; ; j = (j + 1) & mask) {
    uint64_t x = (uint64_t)m->ix[j];
    if (!x) { *slot = (int64_t)j; return -1; }
    if ((uint32_t)x != (uint32_t)h) continue;
    sprout_ent *e = &m->e[x >> 32];
    if (e->live > 0 && e->h == h && sprout_same(e->k, k)) { *slot = (int64_t)j; return (int64_t)(x >> 32); }
  }
}
/* Grow (dropping removed entries). What the map was before that is one note, if there has to be one: it then has the old arrays, and the map counts
   as made in here. */
static void sprout_map_grow(sprout_map *m){
  int64_t cap = 8; while (cap < m->count * 2 + 2) cap *= 2;
  int64_t icap = cap * 2; if (cap >> 32) sprout_die("a map can't hold this many keys");
  sprout_ent *e = calloc((size_t)cap, sizeof *e); int64_t *ix = calloc((size_t)icap, 8); if (!e || !ix) sprout_die("out of memory");
  sprout_huge(e, (size_t)cap * sizeof *e); sprout_huge(ix, (size_t)icap * 8);
  _Bool due = TXD && m->born < sprout_tx_inner; char c = utx_code(m->ed); int64_t n = 0;
  for (int64_t i = 0; i < m->n; i++) if (m->e[i].live > 0) {
    uint64_t h = (e[n] = m->e[i]).h, mask = (uint64_t)icap - 1, j = h >> 32 & mask; while (ix[j]) j = (j + 1) & mask;
    if (due) { sprout_keep(e[n].k); if (c) sprout_retain((void *)(intptr_t)e[n].v, c); }
    ix[j] = (int64_t)((uint64_t)n++ << 32 | (uint32_t)h);
  } else if (!due) sprout_release(m->e[i].k, 's');
  if (due) { sprout_map *b = malloc(sizeof *b); if (!b) sprout_die("out of memory"); *b = *m; sprout_tx_note(12, m, 0, (int64_t)(intptr_t)b, 0); m->born = sprout_tx_inner; }
  else { free(m->e); free(m->ix); }
  m->e = e; m->ix = ix; m->icap = icap; m->cap = cap; m->n = n;
}
/* For undoing: a map as it is now, */
static sprout_map *sprout_map_twin(sprout_map *m){
  size_t x = (size_t)m->cap * sizeof(sprout_ent), y = (size_t)m->icap * 8; char c = utx_code(m->ed);
  sprout_map *b = malloc(sizeof *b); if (!b) sprout_die("out of memory"); *b = *m; b->e = malloc(x + 1); b->ix = malloc(y + 1); if (!b->e || !b->ix) sprout_die("out of memory");
  if (x) { memcpy(b->e, m->e, (size_t)m->n * sizeof(sprout_ent)); memcpy(b->ix, m->ix, y); } sprout_fresh += (int64_t)(x + y);
  for (int64_t i = 0; i < m->n; i++) { sprout_keep(m->e[i].k); if (c && m->e[i].live > 0) sprout_retain((void *)(intptr_t)m->e[i].v, c); }
  return b;
}
/* the map as it was, */
static void sprout_map_back(sprout_map *m, sprout_map *b){
  sprout_map now = *m; *m = *b; m->rc = now.rc; m->ed = now.ed; m->made = now.made; *b = now; sprout_map_free(b);
}
/* and one change taken back, in the map itself or in a copy of it. */
static void sprout_map_undo(sprout_map *m, UE *u){
  sprout_ent *e = &m->e[u->i]; char c = utx_code(m->ed);
  if (u->kind == 13) { if (c) sprout_release((void *)(intptr_t)e->v, c); e->v = u->old; }
  else if (u->kind == 14) { if (c) sprout_release((void *)(intptr_t)e->v, c); sprout_release(e->k, 's'); m->ix[u->old] = 0; m->n = u->i; m->count--; }
  else { if (c) e->v = u->old; e->live = -e->live; m->count++; }
}
SPROUT_APART int64_t *sprout_map_get_any(sprout_map *m, const char *k){
  int64_t s, x = sprout_map_find(m, k, sprout_hash(k), &s); return x < 0 ? 0 : &m->e[x].v;
}
int64_t *sprout_map_get(sprout_map *m, const char *k){        /* the value slot; null = missing (fails) */
  sprout_str *a = VS(k); uint64_t h = a->h;
  if (m->icap && a->len < 16) {                              /* a short key, nearly always at the first place it can be */
    if (!h) h = sprout_hash(k);
    uint64_t x = (uint64_t)m->ix[h >> 32 & ((uint64_t)m->icap - 1)];
    if (x && (uint32_t)x == (uint32_t)h) { sprout_ent *e = &m->e[x >> 32]; if (e->live > 0 && (e->k == k || (VS(e->k)->len == a->len && sprout_get16(e->k) == sprout_get16(k)))) return &e->v; }
  }
  return sprout_map_get_any(m, k);
}
_Bool sprout_map_has(sprout_map *m, const char *k){ return sprout_map_get(m, k) != 0; }
/* m[k] = ...: the slot, made (holding 0) if missing. d describes the values. */
int64_t *sprout_map_slot(sprout_map *m, const char *k, const char *d){
  if (!m->ed) m->ed = d;
  uint64_t h = sprout_hash(k); int64_t s, x = sprout_map_find(m, k, h, &s);
  if (x >= 0) return &m->e[x].v;
  if (TXD) sprout_tx_look();
  if (m->n == m->cap || (m->n + 1) * 2 > m->icap) { sprout_map_grow(m); sprout_map_find(m, k, h, &s); }
  if (TXD && m->born < sprout_tx_inner) sprout_tx_note(14, m, m->n, s, 0);
  sprout_ent *e = &m->e[m->n];
  e->k = sprout_in_arena((void *)k, 's') ? sprout_str_lift(k) : sprout_keep(k); e->h = h; e->v = 0; e->live = ++m->made;   /* maps live on the heap */
  m->ix[s] = (int64_t)((uint64_t)m->n++ << 32 | (uint32_t)h); m->count++;
  return &e->v;
}
/* Does a change to the value of entry i need a note? Not if the map was made in this context, nor if the last thing noted there is that this entry is new. */
static inline _Bool sprout_map_due(sprout_map *m, int64_t i){
  if (!TXD || m->born >= sprout_tx_inner) return 0;
  sprout_tx_look(); if (m->born >= sprout_tx_inner) return 0;
  return !(ulen > uopen[TXD].from && ulog[ulen - 1].kind == 14 && ulog[ulen - 1].p == m && ulog[ulen - 1].i == i);
}
static inline int64_t sprout_map_at(sprout_map *m, int64_t *slot){ return ((char *)slot - (char *)&m->e->v) / (int64_t)sizeof(sprout_ent); }
/* About to store a number in a slot. */
void sprout_map_note(sprout_map *m, int64_t *slot){ int64_t i = sprout_map_at(m, slot); if (sprout_map_due(m, i)) sprout_tx_note(13, m, i, *slot, 0); }
/* Store something that's counted. */
void sprout_map_store(sprout_map *m, int64_t *slot, void *v, char c, _Bool own){
  if (sprout_in_arena(v, c)) { v = sprout_arena_keep(v, c, own); own = 1; }
  if (!own) sprout_retain(v, c);
  int64_t i = sprout_map_at(m, slot); _Bool due = sprout_map_due(m, i); void *old = (void *)(intptr_t)*slot;
  if (due) sprout_tx_note(13, m, i, *slot, c);
  *slot = (int64_t)(intptr_t)v; if (!due) sprout_release(old, c);
}
void sprout_map_remove(sprout_map *m, const char *k){
  if (TXD) sprout_tx_look();
  int64_t s, x = sprout_map_find(m, k, sprout_hash(k), &s); if (x < 0) return;
  sprout_ent *e = &m->e[x]; char c = utx_code(m->ed); int64_t v = e->v; _Bool due = TXD && m->born < sprout_tx_inner;
  if (due) sprout_tx_note(15, m, x, c ? v : 0, c);
  if (c) e->v = 0; e->live = -e->live; m->count--;
  if (c && !due) sprout_release((void *)(intptr_t)v, c);
}
/* The next key of a loop over a map, null at the end. The entry before *at is the last one it gave, made *last-th;
   if that isn't so any more, the entries have moved (grown, or a failure put the old ones back). */
char *sprout_map_walk(sprout_map *m, int64_t *at, int64_t *last){
  int64_t i = *at;
  if (*last && !(i <= m->n && llabs(m->e[i - 1].live) == *last)) for (i = 0; i < m->n && llabs(m->e[i].live) <= *last; ) i++;
  for (; i < m->n; i++) if (m->e[i].live > 0) { *at = i + 1; *last = m->e[i].live; return m->e[i].k; }
  *at = i; return 0;
}
int64_t sprout_map_len(sprout_map *m){ return m->count; }
VA *sprout_map_keys(sprout_map *m){
  VA *a = sprout_arr_new(0); a->ed = "s";
  for (int64_t i = 0; i < m->n; i++) if (m->e[i].live > 0) sprout_push_str(a, sprout_keep(m->e[i].k));
  return a;
}
/* ---- sort: in place, smallest first, stable ----
   Numbers go through a radix sort (see RADIX; the ones it can't take, 8 bits at a time, skipping bytes
   that are the same in every element); strings go by their first bytes (see sort_strs). Inside a failure context the old order is logged. */
static inline uint64_t sort_key(int64_t v, char k){
  if (k == 'i') return (uint64_t)v ^ (1ull << 63);
  double d; memcpy(&d, &v, 8);
  if (d != d) return ~0ull;                         /* NaN last */
  if (d == 0) return 1ull << 63;                    /* -0 and 0 are equal */
  uint64_t u = (uint64_t)v; return u >> 63 ? ~u : u | (1ull << 63);
}
/* Keys that say everything about their number (all ints; floats with no -0 and no NaN) are sorted as keys:
   counted when there are few different ones, and otherwise a radix sort, on 32 bits when the largest and the
   smallest are that close. A long list is first split by its highest bits, so that each part then fits the
   processor's cache; the parts take no more memory accesses that miss it. */
#define RADIX(T, NAME, W, SPLIT) \
static void NAME(T *from, T *to, int64_t n, int bits, uint64_t lo, uint64_t *out){ \
  if (n < 40) { \
    for (int64_t i = 1; i < n; i++) { T v = from[i]; int64_t j = i; while (j > 0 && from[j - 1] > v) { from[j] = from[j - 1]; j--; } from[j] = v; } \
    for (int64_t i = 0; i < n; i++) out[i] = from[i] + lo; \
    return; \
  } \
  int w = n < 3000 ? 8 : W, ps = (bits + w - 1) / w; if (ps < 1) ps = 1; w = (bits + ps - 1) / ps; if (w < 1) w = 1; \
  static _Thread_local uint32_t c[8][4096]; T m = ((T)1 << w) - 1; \
  for (int p = 0; p < ps; p++) memset(c[p], 0, sizeof(uint32_t) << w); \
  for (int64_t i = 0; i < n; i++) { T u = from[i]; for (int p = 0; p < ps; p++) c[p][u >> (p * w) & m]++; } \
  for (int p = 0; p < ps; p++) { \
    int s = p * w; uint32_t *h = c[p]; \
    if (h[from[0] >> s & m] == (uint64_t)n) { if (p == ps - 1) for (int64_t i = 0; i < n; i++) out[i] = from[i] + lo; continue; } \
    uint32_t at = 0; for (T x = 0; x <= m; x++) { uint32_t k = h[x]; h[x] = at; at += k; } \
    if (p == ps - 1) for (int64_t i = 0; i < n; i++) out[h[from[i] >> s & m]++] = from[i] + lo; \
    else { for (int64_t i = 0; i < n; i++) to[h[from[i] >> s & m]++] = from[i]; T *t = from; from = to; to = t; } \
  } \
} \
static void NAME##_split(uint64_t *a, int64_t n, int bits, uint64_t lo){ \
  T *tmp = sort_room((size_t)n * sizeof(T)); \
  if (n < SPLIT || bits <= 12) { T *u = sort_room((size_t)n * sizeof(T)); for (int64_t i = 0; i < n; i++) tmp[i] = (T)(a[i] - lo); NAME(tmp, u, n, bits, lo, a); free(u); free(tmp); return; } \
  int s = bits - 8; uint32_t c[257] = { 0 }, e[256], big = 0; \
  for (int64_t i = 0; i < n; i++) c[((a[i] - lo) >> s) + 1]++; \
  for (int x = 0; x < 256; x++) { if (c[x + 1] > big) big = c[x + 1]; c[x + 1] += c[x]; e[x] = c[x]; } \
  for (int64_t i = 0; i < n; i++) { T k = (T)(a[i] - lo); tmp[e[k >> s]++] = k; } \
  T *u = sort_room((size_t)big * sizeof(T)); \
  for (int x = 0; x < 256; x++) NAME(tmp + c[x], u, c[x + 1] - c[x], s, lo, a + c[x]); \
  free(u); free(tmp); \
}
static void *sort_room(size_t n){ void *p = malloc(n ? n : 1); if (!p) { fputs("out of memory\n", stderr); exit(1); } return sprout_huge(p, n); }
RADIX(uint32_t, radix32, 12, 100000)
RADIX(uint64_t, radix64, 11, 50000)
static void sort_nums(int64_t *a, int64_t n, char k){
  if (n < 48) {
    for (int64_t i = 1; i < n; i++) { int64_t v = a[i], j = i; uint64_t kv = sort_key(v, k); while (j > 0 && sort_key(a[j - 1], k) > kv) { a[j] = a[j - 1]; j--; } a[j] = v; }
    return;
  }
  int64_t i = 1; while (i < n && sort_key(a[i - 1], k) <= sort_key(a[i], k)) i++;
  if (i == n) return;                               /* already sorted */
  uint64_t lo = ~0ull, hi = 0; _Bool odd = n >> 32 != 0;
  for (i = 0; i < n; i++) { uint64_t x = sort_key(a[i], k); lo = x < lo ? x : lo; hi = x > hi ? x : hi; if (k == 'f') odd |= a[i] == INT64_MIN || x == ~0ull; }
  int bits = 64 - __builtin_clzll(hi - lo);
  if (!odd && (k == 'f' || bits < 60 || n >= 50000)) {
    uint64_t *u = (uint64_t *)a;                    /* an int less the smallest one is its key less the smallest key */
    if (k == 'i') lo ^= 1ull << 63; else for (i = 0; i < n; i++) u[i] = sort_key(a[i], k);
    if (bits <= 32) radix32_split(u, n, bits, lo); else radix64_split(u, n, bits, lo);
    if (k != 'i') for (i = 0; i < n; i++) { uint64_t x = u[i]; u[i] = x >> 63 ? x ^ 1ull << 63 : ~x; }
    return;
  }
  int64_t (*c)[256] = calloc(8, sizeof *c), *tmp = malloc((size_t)n * 8), *from = a, *to = tmp; if (!c || !tmp) { fputs("out of memory\n", stderr); exit(1); }
  for (i = 0; i < n; i++) { uint64_t u = sort_key(a[i], k); for (int b = 0; b < 8; b++) c[b][u >> (b * 8) & 255]++; }
  uint64_t u0 = sort_key(a[0], k);
  for (int b = 0; b < 8; b++) {
    if (c[b][u0 >> (b * 8) & 255] == n) continue;   /* every element has this byte in common */
    int64_t at = 0; for (int x = 0; x < 256; x++) { int64_t m = c[b][x]; c[b][x] = at; at += m; }
    for (i = 0; i < n; i++) to[c[b][sort_key(from[i], k) >> (b * 8) & 255]++] = from[i];
    int64_t *t = from; from = to; to = t;
  }
  if (from != a) memcpy(a, from, (size_t)n * 8);
  free(tmp); free(c);
}
/* Strings, by their first eight bytes as a number next to the string itself: most comparisons then need nothing else. Many at
   once go through a radix sort of the bits in which those numbers differ; strings that have all eight bytes in common follow
   with the next eight. at: which eight bytes k holds. */
typedef struct { uint64_t k; char *p; } sprout_key;
static inline uint64_t sprout_key_at(const char *p, int64_t at){
  int64_t n = VS(p)->len - at; if (n <= 0) return 0;
  uint64_t x = sprout_front(p + at); return n < 8 ? x & ~0ULL << (64 - 8 * n) : x;
}
static inline _Bool sprout_key_over(const sprout_key *a, const sprout_key *b){ return a->k != b->k ? a->k > b->k : sprout_str_cmp(a->p, b->p) > 0; }
static void sort_few(sprout_key *a, sprout_key *tmp, int64_t n){
  if (n < 12) { for (int64_t i = 1; i < n; i++) { sprout_key v = a[i]; int64_t j = i; while (j > 0 && sprout_key_over(&a[j - 1], &v)) { a[j] = a[j - 1]; j--; } a[j] = v; } return; }
  int64_t m = n / 2; sort_few(a, tmp, m); sort_few(a + m, tmp, n - m);
  if (!sprout_key_over(&a[m - 1], &a[m])) return;
  memcpy(tmp, a, (size_t)m * sizeof *a);
  int64_t i = 0, j = m, o = 0;
  while (i < m && j < n) { _Bool r = sprout_key_over(&tmp[i], &a[j]); a[o++] = r ? a[j] : tmp[i]; j += r; i += !r; }
  while (i < m) a[o++] = tmp[i++];
}
/* the bits of x that are on in mask, next to each other */
static inline uint64_t sprout_squeeze(uint64_t x, uint64_t mask){
#ifdef __BMI2__
  return __builtin_ia32_pext_di(x, mask);
#else
  uint64_t r = 0; int at = 0;
  for (; mask; mask >>= 8, x >>= 8) if (mask & 255) { int w = 32 - __builtin_clz((unsigned)mask & 255); r |= (x & ((1u << w) - 1)) << at; at += w; }
  return r;
#endif
}
static void sort_strs(sprout_key *a, sprout_key *tmp, int64_t n, int64_t at){
  for (;;) {
    if (n < 256) { sort_few(a, tmp, n); return; }
    uint64_t vary = 0; for (int64_t i = 1; i < n; i++) vary |= a[i].k ^ a[0].k;
    if (vary) {
      uint64_t all = sprout_squeeze(vary, vary); for (int s = 1; s < 64; s *= 2) all |= all >> s;            /* the most the squeezed numbers can be: all of its bits */
#ifndef __BMI2__
      for (int64_t i = 0; i < n; i++) all |= sprout_squeeze(a[i].k, vary);
      for (int s = 1; s < 64; s *= 2) all |= all >> s;
#endif
      int bits = 64 - __builtin_clzll(all), w = n < 4000 ? 8 : 11, ps = (bits + w - 1) / w; w = (bits + ps - 1) / ps;
      uint64_t m = (1ULL << w) - 1; uint32_t *c = calloc((size_t)ps << w, 4); if (!c) sprout_die("out of memory");
      if (n >> 32) sprout_die("a list of more than 4 billion strings can't be sorted");
      for (int64_t i = 0; i < n; i++) { uint64_t x = sprout_squeeze(a[i].k, vary); for (int p = 0; p < ps; p++) c[((size_t)p << w) + (x >> (p * w) & m)]++; }
      sprout_key *from = a, *to = tmp;
      for (int p = 0; p < ps; p++) {
        uint32_t *h = c + ((size_t)p << w), sum = 0; if (h[sprout_squeeze(from[0].k, vary) >> (p * w) & m] == (uint64_t)n) continue;
        for (uint64_t x = 0; x <= m; x++) { uint32_t k = h[x]; h[x] = sum; sum += k; }
        for (int64_t i = 0; i < n; i++) to[h[sprout_squeeze(from[i].k, vary) >> (p * w) & m]++] = from[i];
        sprout_key *t = from; from = to; to = t;
      }
      if (from != a) memcpy(a, from, (size_t)n * sizeof *a);
      free(c); break;
    }
    int64_t most = 0; for (int64_t i = 0; i < n; i++) if (VS(a[i].p)->len > most) most = VS(a[i].p)->len;
    at += 8; if (at >= most) { sort_few(a, tmp, n); return; }  /* all the same, but maybe for zeros at the end */
    for (int64_t i = 0; i < n; i++) a[i].k = sprout_key_at(a[i].p, at);
  }
  for (int64_t i = 0, j; i < n; i = j) {
    for (j = i + 1; j < n && a[j].k == a[i].k; ) j++;
    if (j - i < 2) continue;
    if (j - i >= 256) for (int64_t k = i; k < j; k++) a[k].k = sprout_key_at(a[k].p, at + 8);
    sort_strs(a + i, tmp, j - i, at + 8);
  }
}
/* Can eight bytes be compared as a number? Not if there may be characters of four bytes: see sprout_cmp_on. */
static _Bool sprout_simple(sprout_str *s){ if (s->u16 == s->len) return 1; for (int64_t i = 0; i < s->len; i++) if ((unsigned char)s->d[i] >= 0xF0) return 0; return 1; }
static void sort_texts(int64_t *a, int64_t n){
  sprout_key *k = malloc((size_t)n * 2 * sizeof *k); if (!k) sprout_die("out of memory"); sprout_huge(k, (size_t)n * 2 * sizeof *k);
  _Bool simple = 1; for (int64_t i = 0; i < n; i++) { char *p = (char *)(intptr_t)a[i]; k[i].p = p; k[i].k = sprout_front(p); simple &= sprout_simple(VS(p)); }
  if (simple) sort_strs(k, k + n, n, 0); else { for (int64_t i = 0; i < n; i++) k[i].k = 0; sort_few(k, k + n, n); }
  for (int64_t i = 0; i < n; i++) a[i] = (int64_t)(intptr_t)k[i].p;
  free(k);
}
void sprout_arr_sort(VA *a, char k){
  int64_t n = a->len; if (n < 2) return;
  sprout_arr_whole(a);
  if (a->w == 1) { uint8_t *b = (uint8_t *)a->data; int64_t t = 0; for (int64_t i = 0; i < n; i++) t += b[i] != 0; memset(b, 0, (size_t)(n - t)); memset(b + n - t, 1, (size_t)t); return; }
  if (k == 's') sort_texts(a->data, n);
  else sort_nums(a->data, n, k == 'f' ? 'f' : 'i');
}
/* same keys with equal values; order doesn't matter */
static _Bool sprout_map_eq(void *a, void *b, const char *d){
  sprout_map *p = a, *q = b; if (sprout_map_len(p) != sprout_map_len(q)) return 0;
  for (int64_t i = 0; i < p->n; i++) if (p->e[i].live > 0) { int64_t *v = sprout_map_get(q, p->e[i].k); if (!v || !sprout_val_eq(p->e[i].v, *v, d)) return 0; }
  return 1;
}
VA *sprout_map_values(sprout_map *m){                          /* a new array of the values: structs are copied, the others shared (counted ones retained) */
  VA *a = sprout_arr_new(0);
  char c = m->ed && counted_desc(m->ed) ? *m->ed : 0;
  if (c) a->ed = m->ed;
  for (int64_t i = 0; i < m->n; i++) if (m->e[i].live > 0) { int64_t v = m->e[i].v; if (c == 'S') v = (int64_t)(intptr_t)sprout_struct_lift((int64_t *)(intptr_t)v); else if (c) sprout_retain((void *)(intptr_t)v, c); sprout_arr_push(a, v); }
  return a;
}
static void print_map(struct sprout_map *m, const char *d){
  sprout_emit("{", 1); int first = 1;
  for (int64_t i = 0; i < m->n; i++) if (m->e[i].live > 0) {
    if (!first) sprout_emit(", ", 2); first = 0;
    print_quoted(m->e[i].k); sprout_emit(": ", 2); print_val(m->e[i].v, d);
  }
  sprout_emit("}", 1);
}
__attribute__((constructor)) static void sprout_init_locale(void){ setlocale(LC_CTYPE, "C.UTF-8"); }
/* The first thing a program does (not a library in somebody else's program): see sprout_huge */
void sprout_start(void){ sprout_keeps = 0; }
/* concat and slice on arrays: new arrays, like the JS backend; structs are copied, other counted elements shared (retained) */
static VA *sprout_arr_share(VA *r, VA *from){
  if (from->ed && *from->ed == 'S') { r->ed = from->ed; for (int64_t i = 0; i < r->len; i++) r->data[i] = (int64_t)(intptr_t)sprout_struct_lift((int64_t *)(intptr_t)r->data[i]); }
  else if (from->ed && counted_desc(from->ed)) { r->ed = from->ed; for (int64_t i = 0; i < r->len; i++) sprout_retain((void *)(intptr_t)r->data[i], *from->ed); }
  return r;
}
VA *sprout_arr_concat(VA *a, VA *b){
  VA *r = sprout_arr_new_w(a->len + b->len, a->len ? a->w : b->w);
  if (!a->len || !b->len) { VA *x = a->len ? a : b; if (x->len) memcpy(r->data, x->data, (size_t)(x->len * x->w)); }      /* (an empty one may not know how wide its elements are) */
  else if (a->w == b->w) { memcpy(r->data, a->data, (size_t)(a->len * a->w)); memcpy((char *)r->data + a->len * a->w, b->data, (size_t)(b->len * b->w)); }
  else for (int64_t i = 0; i < r->len; i++) va_put(r, i, i < a->len ? va_at(a, i) : va_at(b, i - a->len));
  return sprout_arr_share(r, a->ed ? a : b);
}
VA *sprout_arr_slice(VA *a, int64_t i, int64_t j){ if (i < 0 || i > j || j > a->len) return 0; VA *r = sprout_arr_new_w(j - i, a->w); if (j > i) memcpy(r->data, (char *)a->data + i * a->w, (size_t)((j - i) * a->w)); return sprout_arr_share(r, a); }
/* ---- Python bridge (std/py), linked only when a program uses it: sprout build adds -DSPROUT_PYTHON
   and python3-config's flags. One interpreter per program; code and values cross as text. ---- */
#ifdef SPROUT_PYTHON
#include <Python.h>
static PyObject *sprout_py_g; static char *sprout_py_last;
static void sprout_py_init(void){
  if (!Py_IsInitialized()) Py_InitializeEx(0);
  if (!sprout_py_g) { PyObject *m = PyImport_AddModule("__main__"); sprout_py_g = PyModule_GetDict(m); }
}
static void sprout_py_fail(void){
  PyObject *t, *v, *tb; PyErr_Fetch(&t, &v, &tb); PyErr_NormalizeException(&t, &v, &tb);
  PyObject *s = v ? PyObject_Str(v) : 0; const char *msg = s ? PyUnicode_AsUTF8(s) : "error";
  const char *name = t ? ((PyTypeObject *)t)->tp_name : "Error";
  free(sprout_py_last); size_t n = strlen(name) + strlen(msg ? msg : "") + 3; sprout_py_last = malloc(n); snprintf(sprout_py_last, n, "%s: %s", name, msg ? msg : "");
  Py_XDECREF(s); Py_XDECREF(t); Py_XDECREF(v); Py_XDECREF(tb);
}
_Bool sprout_py_exec(const char *code){
  sprout_py_init(); PyObject *r = PyRun_String(code, Py_file_input, sprout_py_g, sprout_py_g);
  if (!r) { sprout_py_fail(); return 0; } Py_DECREF(r); return 1;
}
char *sprout_py_eval(const char *expr, _Bool as_json){
  sprout_py_init(); PyObject *r = PyRun_String(expr, Py_eval_input, sprout_py_g, sprout_py_g);
  if (!r) { sprout_py_fail(); return 0; }
  PyObject *s = 0;
  if (as_json) { PyObject *json = PyImport_ImportModule("json"); s = json ? PyObject_CallMethod(json, "dumps", "O", r) : 0; Py_XDECREF(json); }
  else s = PyObject_Str(r);
  Py_DECREF(r);
  if (!s) { sprout_py_fail(); return 0; }
  Py_ssize_t n; const char *u = PyUnicode_AsUTF8AndSize(s, &n);
  char *out = u ? sprout_str_new(u, (int64_t)n) : 0; Py_DECREF(s); if (!out) sprout_py_fail(); return out;
}
_Bool sprout_py_set(const char *name, const char *json_text){
  sprout_py_init(); PyObject *json = PyImport_ImportModule("json");
  PyObject *v = json ? PyObject_CallMethod(json, "loads", "s", json_text) : 0; Py_XDECREF(json);
  if (!v) { sprout_py_fail(); return 0; }
  int bad = PyDict_SetItemString(sprout_py_g, name, v); Py_DECREF(v);
  if (bad) { sprout_py_fail(); return 0; } return 1;
}
char *sprout_py_error(void){ const char *e = sprout_py_last ? sprout_py_last : ""; return sprout_str_new(e, (int64_t)strlen(e)); }
#endif
/*</runtime-text>*/
`;

  V.genLLVM = genLLVM; V.nativeReport = nativeReport; V.C_RUNTIME = C_RUNTIME;
})(globalThis.Sprout = globalThis.Sprout || {});
