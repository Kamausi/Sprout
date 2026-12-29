// What's always there: which places in lists a program can look at without asking first, because it did already, or because a
// loop or an `if` keeps the number below the list's length. Shared by the native and WebAssembly backends.
//
// Goes through a function the way it runs, and keeps what's known as steps between numbers: a <= b + c, where a and b are variables,
// lengths of lists, or sums and products of those (`i * n + j`), and c is a constant. After `xs[i]` it's known that 0 <= i and that
// i <= len(xs) - 1. A loop is gone through until what's known at the start of a round no longer changes.
(function (V) {
  'use strict';
  const NOT = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'callee', 'stuck']), SKIP = new Set([...NOT, 'invariants', 'decreases', 'requires', 'ensures', 'clause']);
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind) f(n); for (const k in n) if (!SKIP.has(k)) walk(n[k], f); };
  const recOf = (c) => (!c || c.builtin ? null : c.kind === 'Ident' ? c.rec : c.modRec);
  const ownFn = (c) => { const r = recOf(c); return r && r.kind === 'fn' && r.fn && r.fn.body ? r.fn : null; };
  const effects = (c) => (Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name][2] || [] : null);
  const root = (e) => { while (e.kind === 'Field') e = e.obj; return e.kind === 'Ident' ? e.rec : null; };
  // The places in lists and bytes that a node looks up: [{ obj, idx, wide }], `wide` of them from idx on (a number, or what says how many)
  const looksUp = (n) => {
    if (n.kind === 'Index') return n.obj.ty && n.obj.ty.k !== 'map' ? [{ obj: n.obj, idx: n.idx, wide: 1 }] : [];
    if (n.kind !== 'Call' || !n.callee.builtin || !n.args.length) return []; const w = V.FROM_BYTES.get(n.callee.name) || V.INTO_BYTES.get(n.callee.name);
    return w ? [{ obj: n.args[0], idx: n.args[1], wide: w }] : n.callee.name === 'copy_bytes' ? [{ obj: n.args[0], idx: n.args[1], wide: n.args[4] }, { obj: n.args[2], idx: n.args[3], wide: n.args[4] }] : [];
  };
  // Code that may run at another moment than where it stands, or change what this can't see. (Another task may change a shared list while one waits.)
  const ODD = new Set(['Lambda', 'Fn', 'Arena', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime']);
  const isOdd = (n) => ODD.has(n.kind) || (n.kind === 'Call' && (n.callee.builtin ? !effects(n.callee) || effects(n.callee).includes('suspends') : !ownFn(n.callee) || (ownFn(n.callee).effects || []).includes('suspends')));

  // What calling a function can do to lists that others hold (make one longer or shorter), and which global variables it gives a new value (odd: any)
  const deeds = new WeakMap(), doesHere = (body) => {
    const out = { longer: false, shorter: false, globals: new Set(), odd: false, kinds: new Set(), calls: new Set() };
    const gives = (e) => { const r = root(e); if (r && r.global) out.globals.add(r); };
    walk(body, (n) => {
      if (isOdd(n)) out.longer = out.shorter = out.odd = true;
      if (n.kind === 'Assign') gives(n.target); if (n.kind === 'Ref') gives(n.e);
      if (n.kind !== 'Call') return;
      if (n.callee.builtin) { const up = V.GROWS.has(n.callee.name), down = n.callee.name === 'pop'; if (up) out.longer = true; if (down) out.shorter = true; if (up || down) out.kinds.add(V.showType(n.args[0].ty)); return; }
      const g = ownFn(n.callee); if (g) out.calls.add(g);
    });
    return out;
  };
  function doesTo(fn) {
    if (deeds.has(fn)) return deeds.get(fn);
    const out = { longer: false, shorter: false, globals: new Set(), odd: false, kinds: new Set() }, seen = new Set([fn]), todo = [fn];      // (kinds: the types of the lists that it makes longer or shorter)
    while (todo.length) {
      const d = V.ofPiece('deeds', todo.pop().body, doesHere); for (const k of ['longer', 'shorter', 'odd']) if (d[k]) out[k] = true; for (const k of ['globals', 'kinds']) for (const x of d[k]) out[k].add(x);
      for (const g of d.calls) if (!seen.has(g)) { seen.add(g); todo.push(g); }
    }
    deeds.set(fn, out); return out;
  }

  const LISTS = new Set(['arr', 'bytes', 'str']), isInt = (e) => !!e && !!e.ty && e.ty.k === 'int', isList = (e) => !!e && !!e.ty && LISTS.has(e.ty.k);
  const FAR = 2 ** 41, NONE = [-Infinity, Infinity], TOO_MUCH = {};
  const PART = /\.[^\w.*]/, STEPS = { '>>': [0, 31], '&': [0, 2 ** 31 - 1], '/': [1, 2 ** 31], '%': [1, 2 ** 31] };      // `x >> 6` and so on, by a fixed number between these: that can't fail
  const BUDGET = 60000, ROOM = 140;      // how much work a function may take before this gives up on it, and how many steps are kept

  // sure: `xs[i]` (also as what's assigned to), `a / b`, `a % b`, `pop(xs)`, `slice(xs, a, b)`, `code(s)` and what reads or writes numbers in bytes,
  // if it can't fail whenever it runs.
  // placed(p): the same for one place, of several that a node looks up (`copy_bytes`).
  // within(p, steady, w): for another place p (see looksUp), the smallest and largest that it can be, worked out from numbers that are `steady`: { lo, hi }, or null.
  // body: a function's block, or a list of statements. R: how small and how large each whole number can get (V.ranges).
  function find(body, R, fn) {
    const marked = new Map(), near = new Map(), result = { sure: new Set(), placed: () => false, within: () => null }, top = Array.isArray(body) ? new Set(body) : null;
    let odd = false; walk(top ? body.filter((x) => x.kind !== 'Fn' && x.kind !== 'Import') : body, (n) => { if (isOdd(n)) odd = true; }); if (odd) return result;
    const alone = fn ? V.ownLists(fn) : null;               // the lists that only this function can see (undo.js)
    let work = 0; const spend = (k) => { if ((work += k) > BUDGET) throw TOO_MUCH; };

    // ---- names for numbers ----
    // A variable, or a field of one, is a path: '3' or '3.width'. An atom: 'v' and a path (its value), or '#' and a path (its length).
    // ('v3@0': what variable 3 was just before try 0, for as long as that try runs.)
    // ('v3.>>6', 'v3.width.%4': what's left of it after `>> 6` or `% 4`. It's named like a field, because it's another number whenever that one is.)
    // A sum: Map of products of atoms -> how many times; '' holds the constant. A term: the name of a sum without its constant.
    const ids = new Map(), recs = [], id = (r) => { if (!ids.has(r)) { ids.set(r, recs.length); recs.push(r); } return String(ids.get(r)); };
    const pathOf = (e) => {
      if (e.kind === 'Ident') return e.rec && !e.rec.kind && !e.rec.byRef && !e.rec.inout && !e.constPI && !e.constInt ? id(e.rec) : null;
      if (e.kind !== 'Field' || e.modRec || !e.obj.ty || e.obj.ty.k !== 'struct') return null;
      const p = pathOf(e.obj); return p === null ? null : `${p}.${e.name}`;
    };
    const partOf = (e) => {
      if (e.kind !== 'Bin') return pathOf(e); const c = isInt(e) && isInt(e.l) && e.r.kind === 'Num' && !e.r.isFloat ? Number(e.r.value) : -1, [low, high] = STEPS[e.op] || [Infinity, 0];
      const p = c >= low && c <= high ? partOf(e.l) : null; return p === null ? null : `${p}.${e.op}${c}`;
    };
    const plus = (a, b, by = 1) => { const m = new Map(a); for (const [k, c] of b) { const x = (m.get(k) || 0) + c * by; if (x || k === '') m.set(k, x); else m.delete(k); } return m; };
    const times = (a, b) => { let m = num(0); for (const [x, c] of a) for (const [y, d] of b) m = plus(m, new Map([[[...x.split('*'), ...y.split('*')].filter(Boolean).sort().join('*'), c * d]])); return m; };
    const num = (c) => new Map([['', c]]), one = (atom) => new Map([['', 0], [atom, 1]]);
    const fine = (m) => { if (!m || m.size > 6) return null; for (const c of m.values()) if (Math.abs(c) > FAR) return null; return m; };
    function sum(e) {
      if (!isInt(e)) return null;
      switch (e.kind) {
        case 'Num': return Number.isSafeInteger(Number(e.value)) && !e.isFloat ? fine(num(Number(e.value))) : null;
        case 'Ident': case 'Field': { const p = pathOf(e); return p === null ? null : one('v' + p); }
        case 'Call': { const x = e.callee.builtin && e.callee.name === 'len' && isList(e.args[0]) ? pathOf(e.args[0]) : null; return x === null ? null : one('#' + x); }
        case 'Unary': { const a = e.op === '-' ? sum(e.e) : null; return a && plus(num(0), a, -1); }
        case 'Bin': {
          if (!['+', '-', '*'].includes(e.op)) { const p = partOf(e); return p === null ? null : one('v' + p); }
          const a = sum(e.l), b = a && sum(e.r); if (!b) return null;
          return e.op !== '*' ? fine(plus(a, b, e.op === '+' ? 1 : -1)) : a.size * b.size > 12 ? null : fine(times(a, b));
        }
      }
      return null;
    }
    // Terms are numbered: what they're made of, whether it's one atom, and the smallest and largest that one can be, whenever
    const terms = [], numbered = new Map();
    const limits = (a) => {
      const [v, ...l] = a.split('.'), at = l.findIndex((x) => /^\W/.test(x)), field = at < 0 ? l.length : at;
      return l.slice(field).reduce(([lo, hi], x) => {
        const [, o, n] = /^(\D+)(\d+)$/.exec(x), c = +n, near = (y) => (Math.abs(y) > Number.MAX_SAFE_INTEGER ? Math.sign(y) * Infinity : Math.trunc(y / c));
        if (o === '&') return [0, lo >= 0 ? Math.min(c, hi) : c]; if (o === '%') return lo >= 0 ? [0, Math.min(c - 1, hi)] : [1 - c, c - 1]; if (o === '/') return [near(lo), near(hi)];
        return lo >= -(2 ** 31) && hi < 2 ** 31 ? [lo >> c, hi >> c] : [-(2 ** 31) >> c, (2 ** 31 - 1) >> c];
      }, (!field && R.all.get(recs[parseInt(v.slice(1), 10)])) || NONE);
    };
    const named = (name, m, atoms) => {
      let t = numbered.get(name); if (t !== undefined) return t;
      t = terms.length; if (t >= 2 ** 15) throw TOO_MUCH; numbered.set(name, t);
      const a = atoms.length === 1 && name === atoms[0] ? name : null, r = !name ? [0, 0] : !a ? NONE : a[0] === '#' ? [0, 2 ** 48] : limits(a);
      terms.push({ sum: m, atoms, atom: a, low: r[0], high: r[1], in: new Map() }); return t;
    };
    const ONE = named('', num(0), []);        // no atom at all: the constant is all there is
    const atomTerm = (atom) => { const t = numbered.get(atom); return t !== undefined ? t : named(atom, one(atom), [atom]); };
    const term = (m) => {                             // a sum as a term and a constant
      const c = m.get('') || 0; if (m.size === 1) return { t: ONE, c };
      if (m.size === 2) for (const [k, x] of m) if (k && x === 1 && !k.includes('*')) return { t: atomTerm(k), c };
      const parts = [...m].filter(([k]) => k !== '').sort((a, b) => (a[0] < b[0] ? -1 : 1));
      return { t: named(parts.map(([k, x]) => `${x}*${k}`).join('+'), new Map([['', 0], ...parts]), parts.flatMap(([k]) => k.split('*'))), c };
    };
    // is path p, or a part of it, or what it's a part of, in term t?
    const has = (t, p) => { const x = terms[t]; let y = x.in.get(p); if (y === undefined) x.in.set(p, y = x.atoms.some((a) => { const q = a.slice(1); return q === p || q.startsWith(p + '.') || p.startsWith(q + '.'); })); return y; };

    // ---- what's known at a moment ----
    // steps: a << 16 | b -> c, for a <= b + c. dead: nothing gets here. Copies share their steps until one of them changes.
    const fresh = (dead = false) => ({ steps: new Map(), mine: true, dead, far: null }), copy = (s) => { s.mine = false; return { steps: s.steps, mine: false, dead: s.dead, far: s.far }; };
    const become = (s, o) => { o.mine = s.mine = false; s.steps = o.steps; s.dead = o.dead; s.far = o.far; };
    const change = (s) => { if (!s.mine) { s.steps = new Map(s.steps); s.mine = true; } s.far = null; return s.steps; };
    function add(s, a, b, c) {
      if (a === b || !(Math.abs(c) <= FAR) || (a === ONE && terms[b].low >= -c) || (b === ONE && terms[a].high <= c)) return;      // always so, or too far to matter
      const k = a << 16 | b, was = s.steps.get(k); if (was === undefined ? s.steps.size >= ROOM : was <= c) return;
      change(s).set(k, c);
    }
    // how far a can be above each of the others: term -> c, for a <= term + c
    function above(s, a) {
      if (!s.far) s.far = new Map(); let d = s.far.get(a); if (d) return d;
      d = new Map([[a, 0]]); let more = true;
      for (let k = 0; more && k < 8; k++) { more = false; spend(1); for (const [e, c] of s.steps) { const x = d.get(e >> 16); if (x === undefined) continue; const b = e & 65535, y = d.get(b); if (y === undefined || x + c < y) { d.set(b, x + c); more = true; } } }
      let most = Infinity; for (const [t, c] of d) most = Math.min(most, c + terms[t].high);
      if (Number.isFinite(most) && !(d.get(ONE) <= most)) d.set(ONE, most);
      s.far.set(a, d); return d;
    }
    // the smallest c with a <= b + c
    function gap(s, a, b) {
      if (a === b) return 0;
      const d = above(s, a), x = d.get(b), most = d.get(ONE); let best = x === undefined ? Infinity : x;
      if (most !== undefined) { const y = above(s, ONE).get(b); best = Math.min(best, y === undefined ? Infinity : most + y, most - terms[b].low); }
      return best;
    }
    // p <= q + k, for sums: as a step between two terms
    function step(p, q, k) {
      const d = plus(p, q, -1), c = d.get('') || 0; let up = ONE, down = ONE, two = true;
      for (const [x, by] of d) { if (x === '') continue; if (by === 1 && up === ONE) up = x.includes('*') ? term(one(x)).t : atomTerm(x); else if (by === -1 && down === ONE) down = x.includes('*') ? term(one(x)).t : atomTerm(x); else { two = false; break; } }
      if (two) return { a: up, b: down, c: k - c };
      const a = term(p), b = term(q); return { a: a.t, b: b.t, c: k + b.c - a.c };
    }
    const learn = (s, p, q, k) => { const x = step(p, q, k); add(s, x.a, x.b, x.c); };
    const holds = (s, p, q, k) => { const x = step(p, q, k); return x.a === x.b ? x.c >= 0 : gap(s, x.a, x.b) <= x.c; };
    // what holds after one of two ways
    function both(a, b) {
      if (!a || a.dead) return b || a; if (!b || b.dead || a.steps === b.steps) return a;
      const s = fresh(), from = (x, y) => { for (const [k, e] of x.steps) { const f = y.steps.get(k), c = f <= e ? e : Math.max(e, gap(y, k >> 16, k & 65535)); if (c < FAR) add(s, k >> 16, k & 65535, c); } };
      spend(4); from(a, b); from(b, a); return s;
    }
    const all = (l) => l.reduce(both, null);
    // These terms get another value, that has nothing to do with the old one. What they said about the others stays.
    function drop(s, gone) {
      const names = new Set(); for (const k of s.steps.keys()) { const a = k >> 16, b = k & 65535; if (gone(a)) names.add(a); if (gone(b)) names.add(b); }
      for (const x of names) {
        const into = [], out = []; for (const [k, c] of s.steps) if ((k & 65535) === x) into.push([k >> 16, c, k]); else if (k >> 16 === x) out.push([k & 65535, c, k]);
        const m = change(s); for (const l of [into, out]) for (const i of l) m.delete(i[2]);
        for (const i of into) for (const o of out) add(s, i[0], o[0], i[1] + o[1]);
      }
    }
    const forget = (s, p) => drop(s, (t) => has(t, p));
    // the path p gets the value that's called NEW, so far
    const NEW = { v: one('v?'), '#': one('#?') };
    function settle(s, p, sort) {
      forget(s, p); const from = atomTerm(sort + '?'), to = atomTerm(sort + p), l = []; for (const [k, c] of s.steps) if (k >> 16 === from || (k & 65535) === from) l.push([k, c]);
      if (l.length) { const m = change(s); for (const [k] of l) m.delete(k); for (const [k, c] of l) add(s, k >> 16 === from ? to : k >> 16, (k & 65535) === from ? to : k & 65535, c); }
    }

    // ---- what an expression is at most, and at least: sums ----
    // only of expressions that just compute: they're looked at when nothing can have changed since they were worked out
    const stills = new Map(), still = (e) => {
      if (stills.has(e)) return stills.get(e);
      let ok = true; walk(e, (n) => { if (!['Num', 'Ident', 'Field', 'Bin', 'Unary', 'Index', 'Call', 'Bool', 'Str', 'Array'].includes(n.kind) || (n.kind === 'Call' && !(n.callee.builtin && effects(n.callee).includes('pure')))) ok = false; });
      stills.set(e, ok); return ok;
    };
    // could working out e change one of the variables in `about`, or how long a list is whose length `about` asks for?
    const touches = (e, about) => {
      if (still(e)) return false; const of = new Set(); let long = false; walk(about, (n) => { if (n.kind === 'Ident' && n.rec) of.add(n.rec); if (n.kind === 'Call' && n.callee.builtin && n.callee.name === 'len') long = true; });
      let hit = false; walk(e, (n) => {
        if (n.kind === 'Assign' || n.kind === 'Ref') { const r = root(n.kind === 'Assign' ? n.target : n.e); if (r && (of.has(r) || ((r.inout || r.byRef) && [...of].some((x) => x.global || x.inout || x.byRef)))) hit = true; }      // (what a reference leads to isn't a variable of this function)
        if (n.kind === 'Call') {
          const g = ownFn(n.callee), d = g && doesTo(g); if (d) for (const r of of) if (r.global && (d.odd || d.globals.has(r))) hit = true;
          if (long && (d ? d.longer || d.shorter : V.GROWS.has(n.callee.name) || n.callee.name === 'pop')) hit = true;
        }
      }); return hit;
    };
    const cons = (up, e) => { const x = R.of(e)[up ? 1 : 0]; return Math.abs(x) < FAR ? [num(x)] : []; };
    const atLeast = (s, e, k) => R.of(e)[0] >= k || (still(e) && ends(s, e, false).some((m) => holds(s, num(k), m, 0)));
    function ends(s, e, up, deep = 0) {
      if (!isInt(e) || !still(e)) return cons(up, e);
      const m = sum(e), cut = m && [...m.keys()].some((k) => PART.test(k)); if (m && !cut) return m.size > 1 && terms[term(m).t].atom === null ? [m, ...cons(up, e)] : [m];
      const out = [...(m ? [m] : []), ...cons(up, e)]; if (deep > 4) return out;
      const put = (l) => { for (const x of l) if (fine(x) && out.length < 5) out.push(x); }, on = (x, u) => ends(s, x, u, deep + 1);
      if (e.kind === 'Bin') {
        const k = e.r.kind === 'Num' ? Number(e.r.value) : null, low = R.of(e.l), most = low[1] < 2 ** 31;
        if (e.op === '+' || e.op === '-') { const b = on(e.r, e.op === '+' ? up : !up); for (const x of on(e.l, up)) put(b.map((y) => plus(x, y, e.op === '+' ? 1 : -1))); }
        if (((e.op === '/' && k >= 1) || e.op === '%' || (e.op === '>>' && most)) && atLeast(s, e.l, 0)) {
          if (!up) put([num(0)]); else { const less = e.op === '/' && k >= 2 && atLeast(s, e.l, 1) ? -1 : 0; put(on(e.l, true).map((x) => plus(x, num(less)))); }
          const t = e.op === '/' && k === 2 ? sum(e.l) : null, two = t && t.size === 3 ? [...t].filter(([x, c]) => x !== '' && c === 1).map(([x]) => x) : [];
          if (two.length === 2) for (const [x, y] of [two, [two[1], two[0]]]) {      // halfway between two numbers: x <= y + g, or y <= x + g
            const a = term(one(x)).t, b = term(one(y)).t, g = up ? gap(s, a, b) : gap(s, b, a); if (g < FAR) put([plus(one(y), num(Math.floor((t.get('') + (up ? g : -g)) / 2)))]);
          }
        }
        if (e.op === '%' && up && atLeast(s, e.r, 0)) put(on(e.r, true).map((x) => plus(x, num(-1))));
      }
      if (e.kind === 'Call' && (e.callee.name === 'min' || e.callee.name === 'max') && e.args.length === 2) {
        const a = on(e.args[0], up), b = on(e.args[1], up), least = e.callee.name === 'min';
        if (least === up) { put(a); put(b); }
        else { const than = (x, y) => (up ? holds(s, y, x, 0) : holds(s, x, y, 0)); put(a.filter((x) => b.some((y) => than(x, y)))); put(b.filter((x) => a.some((y) => than(x, y)))); }
      }
      return out;
    }
    // The path p gets a value: what's known about it from then on. (The value has been worked out just now.)
    function give(s, p, e, type) {
      if (type && type.k === 'int') {
        const me = NEW.v, u = ends(s, e, true), l = ends(s, e, false);
        for (const m of u) learn(s, me, m, 0); for (const m of l) learn(s, m, me, 0); settle(s, p, 'v'); return;
      }
      if (type && LISTS.has(type.k)) {
        const me = NEW['#'], from = pathOf(e), c = e.kind === 'Call' && e.callee.builtin && still(e) ? e.callee.name : null;
        const exactly = (m) => { learn(s, me, m, 0); learn(s, m, me, 0); };
        if (from !== null) exactly(one('#' + from));
        else if (e.kind === 'Array') exactly(num(e.items.length));
        else if (e.kind === 'Str') exactly(num(e.value.length));
        else if (c === 'array' || c === 'new_bytes') { const n = e.args[0]; for (const m of ends(s, n, false)) learn(s, m, me, 0); if (atLeast(s, n, 0)) for (const m of ends(s, n, true)) learn(s, me, m, 0); }
        else if (c === 'slice') { const a = sum(e.args[1]), b = sum(e.args[2]); if (a && b) exactly(plus(b, a, -1)); }
        settle(s, p, '#'); return;
      }
      let mine = false; if (e.kind === 'StructLit') walk(e, (n) => { if (n.kind === 'Ident' && n.rec && id(n.rec) === p.split('.')[0]) mine = true; });
      forget(s, p); if (e.kind === 'StructLit' && type && type.k === 'struct' && !mine && e.fields.every((f) => still(f.value))) for (const f of e.fields) give(s, `${p}.${f.name}`, f.value, f.value.ty);
    }

    // ---- lists that change ----
    const typeOf = (atom) => { const r = recs[parseInt(atom.slice(1), 10)]; return r ? r.type : null; };
    const hidden = (atom) => !!alone && !atom.includes('.') && alone.has(recs[+atom.slice(1)]);        // nobody but this function has it
    // could the list called atom be the one that x stands for?
    const maybe = (atom, x) => {
      const p = pathOf(x), other = p === null ? null : '#' + p; if (atom === other) return true;
      if (!atom.includes('.')) { const t = typeOf(atom); if (!t || t.k !== 'arr' || (t.of && x.ty && x.ty.of && t.of.k !== 'any' && x.ty.of.k !== 'any' && V.showType(t.of) !== V.showType(x.ty.of))) return false; }
      if (!hidden(atom)) return !(other !== null && hidden(other));
      return other !== null && hidden(other) && alone.get(recs[+atom.slice(1)]) === alone.get(recs[+p]);
    };
    // These lists may be longer (up) or shorter by now, by at most `by`
    function resize(s, which, up, down, by) {
      const list = (t) => terms[t].atom !== null && terms[t].atom[0] === '#', mine = new Map(), hit = (t) => { if (!mine.has(t)) mine.set(t, terms[t].atoms.some((x) => x[0] === '#' && which(x))); return mine.get(t); };
      drop(s, (t) => !list(t) && hit(t)); const names = new Set(); for (const k of s.steps.keys()) { const a = k >> 16, b = k & 65535; if (hit(a)) names.add(a); if (hit(b)) names.add(b); }
      for (const t of names) {
        const into = [], out = []; for (const [k, c] of s.steps) if ((k & 65535) === t) into.push([k >> 16, c, k]); else if (k >> 16 === t) out.push([k & 65535, c, k]);
        for (const i of into) for (const o of out) add(s, i[0], o[0], i[1] + o[1]);
        for (const l of [up ? out : [], down ? into : []]) for (const [x, c, k] of l) { change(s).delete(k); if (l === out) add(s, t, x, c + by); else add(s, x, t, c + by); }
      }
    }
    function grow(s, x, by) {     // push or pop
      const p = pathOf(x), at = p === null ? null : '#' + p;
      resize(s, (t) => t !== at && maybe(t, x), by > 0, by < 0, 1);
      if (at) { const me = NEW['#']; learn(s, me, one(at), by); learn(s, one(at), me, -by); settle(s, p, '#'); }
    }
    const everyGlobal = (s) => recs.forEach((g) => { if (g.global) forget(s, id(g)); });
    // something changed through a reference: an inout parameter may be a global variable
    const through = (s, e) => { const r = root(e), p = pathOf(e); if (p !== null) forget(s, p); if (r && r.inout) everyGlobal(s); };
    function called(s, e) {
      const d = doesTo(ownFn(e.callee)), given = new Set(alone ? e.args.map((a) => (a.kind === 'Ident' ? alone.get(a.rec) : undefined)).filter(Boolean) : []);
      for (const a of e.args) if (a.kind === 'Ref') through(s, a.e);
      if (d.odd) everyGlobal(s); else for (const r of d.globals) forget(s, id(r));
      if (d.longer || d.shorter) resize(s, (t) => !hidden(t) || given.has(alone.get(recs[+t.slice(1)])), d.longer, d.shorter, Infinity);
    }

    // ---- going through the code ----
    const again = !!fn && (fn.effects || []).includes('fails') && !!V.selfCalls(fn);      // (V.planFirm asks about these)
    const placed = new Map(); let page = { marked, near, placed }, tries = 0; const loops = [], heads = new Map();
    const put = (m, e, ok) => { m.set(e, ok && m.get(e) !== false); }, mark = (e, ok) => put(page.marked, e, ok);
    const apart = (f) => { const was = page, mine = page = { marked: new Map(), near: new Map(), placed: new Map() }; try { f(); } finally { page = was; } return mine; };      // what f marks doesn't count, unless it's kept
    const keep = (x) => { for (const [e, ok] of x.marked) page.marked.set(e, ok); for (const [e, n] of x.near) page.near.set(e, n); for (const [e, ok] of x.placed) page.placed.set(e, ok); };
    function test(e, s) {      // a condition: what holds if it's true, and if it's false
      if (e.kind === 'Unary' && e.op === '!') { const [y, n] = test(e.e, s); return [n, y]; }
      if (e.kind === 'Bin' && (e.op === '&&' || e.op === '||')) {
        const [y, n] = test(e.l, s), and = e.op === '&&', [y2, n2] = test(e.r, copy(and ? y : n));
        return and ? [y2, both(n, n2)] : [both(y, y2), n2];
      }
      if (e.kind === 'Bool') return e.value ? [copy(s), fresh(true)] : [fresh(true), copy(s)];
      ex(e, s); const yes = copy(s), no = copy(s);
      if (e.kind === 'Bin' && isInt(e.l) && isInt(e.r) && still(e)) {
        const less = (w, a, b, k) => { for (const x of ends(w, a, false)) for (const y of ends(w, b, true)) learn(w, x, y, k); };      // a <= b + k
        const o = e.op, l = e.l, r = e.r, differ = (w) => { const a = sum(l), b = sum(r); if (!a || !b) return; if (holds(w, a, b, 0)) learn(w, a, b, -1); else if (holds(w, b, a, 0)) learn(w, b, a, -1); };
        if (o === '<') { less(yes, l, r, -1); less(no, r, l, 0); } if (o === '<=') { less(yes, l, r, 0); less(no, r, l, -1); }
        if (o === '>') { less(yes, r, l, -1); less(no, l, r, 0); } if (o === '>=') { less(yes, r, l, 0); less(no, l, r, -1); }
        if (o === '==') { less(yes, l, r, 0); less(yes, r, l, 0); differ(no); } if (o === '!=') { less(no, l, r, 0); less(no, r, l, 0); differ(yes); }
      }
      return [yes, no];
    }
    // This place isn't sure, but may be known to lie between certain sums: `within` can ask. (Kept by the index, because copy_bytes looks up two places.)
    const close = (s, obj, idx, most, low) => { if (obj.kind === 'Ident' && (loops.length || tries || again)) page.near.set(idx, { s: copy(s), most, low }); };
    function place(e, s) {     // after its list and its index were worked out: the check itself
      if (e.there) { mark(e, true); return; }      // (longer.js saw to it)
      const p = isList(e.obj) ? pathOf(e.obj) : null; if (p === null || !still(e.idx)) { mark(e, false); return; }
      const len = one('#' + p), most = ends(s, e.idx, true), low = ends(s, e.idx, false);
      const ok = most.some((m) => holds(s, m, len, -1)) && low.some((m) => holds(s, num(0), m, 0)); mark(e, ok);
      if (!ok) close(s, e.obj, e.idx, most, low);
      const m = sum(e.idx); if (m) { learn(s, num(0), m, 0); learn(s, m, len, -1); }
    }
    // A place that something is written to, or that's handed over with &. What leads to it (the last list on the way, and the index into
    // it) is worked out in its turn; the place itself is looked up later, when what comes after it is known too.
    const lead = (e, s) => { if (e.kind === 'Ref') lead(e.e, s); else if (e.kind === 'Field' && !e.modRec) lead(e.obj, s); else if (e.kind === 'Index') { ex(e.obj, s); ex(e.idx, s); } else ex(e, s); };
    const there = (e) => { while (e.kind === 'Ref' || (e.kind === 'Field' && !e.modRec)) e = e.kind === 'Ref' ? e.e : e.obj; return e.kind === 'Index' && e.obj.ty && e.obj.ty.k !== 'map' ? e : null; };
    const arrive = (x, after, s) => { if (touches(after, x)) { mark(x, false); page.near.delete(x.idx); } else place(x, s); };
    // A value: worked out, and handed over (`to`) at each of the places it can come from
    function value(e, s, to) {
      switch (e.kind) {
        case 'If': {
          let yes, no; const was = copy(s);       // (a condition that fails has changed nothing)
          if (e.bind) { yes = copy(s); value(e.cond, yes, (x, w) => { if (e.rec) give(w, id(e.rec), x, e.rec.type); }); no = was; }
          else { [yes, no] = test(e.cond, s); if (e.condFails) no = both(no, was); }
          yes = copy(yes); no = copy(no); run(e.then, yes, to); if (e.bind && e.rec) forget(yes, id(e.rec)); if (e.else) run(e.else, no, to);      // (its variable is gone by then: natively it may never have got a value)
          become(s, both(yes, no)); return;
        }
        case 'Or': case 'Try': {
          const b = copy(s), was = e.kind === 'Try' ? before(e, s) : null; tries++; run(e.kind === 'Or' ? e.l : e.body, s, to); tries--; if (was) drop(s, (t) => terms[t].atoms.some((a) => a.endsWith(was)));
          run(e.kind === 'Or' ? e.r : e.else, b, to); become(s, both(copy(s), b)); return;
        }
        case 'Block': run(e, s, to); return;
        case 'Match': {
          ex(e.subj, s); const ways = e.arms.map((a) => { const w = copy(s), own = () => { for (const r of (a.pat && a.pat.recs) || []) if (r) forget(w, id(r)); }; own(); run(a.body, w, to); own(); return w; });
          become(s, all(ways) || s); return;
        }
      }
      ex(e, s); if (to && !s.dead) to(e, s);
    }
    // The whole numbers that a try gives another value, as they are when it begins, if it writes to a list: `within` can then say what has to hold
    // before the try for the places in it to be there. -> how their names end
    const begins = new Map();
    function before(e, s) {
      if (!begins.has(e)) {
        const made = new Set(names(e.body)), l = new Set(); let writes = false;
        walk(e.body, (n) => { if (n.kind !== 'Assign') return; if (n.target.kind === 'Index') writes = true; if (n.target.kind === 'Ident' && isInt(n.target)) { const p = pathOf(n.target); if (p !== null && !made.has(p)) l.add(p); } });
        begins.set(e, { end: '@' + begins.size, l: writes && l.size <= 6 ? [...l] : [] });
      }
      const { end, l } = begins.get(e); if (l.length) drop(s, (t) => terms[t].atoms.some((a) => a.endsWith(end)));      // (from the last time round)
      for (const p of l) { const v = one('v' + p), was = one('v' + p + end); learn(s, v, was, 0); learn(s, was, v, 0); }
      return l.length ? end : null;
    }
    function run(b, s, to) {
      if (b.kind !== 'Block') { value(b, s, to); return; }
      b.stmts.forEach((x, i) => { if (to && i === b.stmts.length - 1 && x.kind === 'ExprStmt') value(x.expr, s, to); else st(x, s); });
      for (const x of b.stmts) if (x.kind === 'Let' && x.rec) forget(s, id(x.rec));
    }
    function ex(e, s) {
      if (!e || typeof e !== 'object') return; spend(1);
      if (Array.isArray(e)) { for (const x of e) ex(x, s); return; }
      switch (e.kind) {
        case 'Num': case 'Str': case 'Bool': case 'Null': case 'Ident': case 'Quant': case 'Old': return;
        case 'Index': ex(e.obj, s); ex(e.idx, s); if (e.obj.ty && e.obj.ty.k !== 'map') place(e, s); return;
        case 'If': case 'Or': case 'Try': case 'Block': case 'Match': value(e, s, null); return;
        case 'Bin':
          if (e.op === '&&' || e.op === '||') { const [y, n] = test(e, s); become(s, both(y, n)); return; }
          ex(e.l, s); ex(e.r, s);
          if ((e.op === '/' || e.op === '%') && isInt(e.r)) {
            const r = R.of(e.r), m = still(e.r) ? sum(e.r) : null; let ok = r[0] > 0 || r[1] < 0;
            if (m && !ok) { ok = holds(s, num(1), m, 0) || holds(s, m, num(-1), 0); if (!ok && holds(s, num(0), m, 0)) learn(s, num(1), m, 0); }
            mark(e, ok);
          }
          return;
        case 'Call': {
          for (const a of e.args) if (a.kind === 'Ref') lead(a, s); else ex(a, s);
          e.args.forEach((a, i) => { const x = a.kind === 'Ref' && there(a); if (x) arrive(x, e.args.slice(i + 1), s); });      // when all are known
          const c = e.callee, moved = e.args.length > 1 && e.args.some((a, i) => i && touches(a, e.args.slice(0, i)));
          if (moved) become(s, fresh(s.dead));       // what's handed over isn't what the names stand for by now
          if (!c.builtin) { called(s, e); return; }
          const p = !moved && e.args.length && isList(e.args[0]) ? pathOf(e.args[0]) : null, len = p !== null && one('#' + p);
          if (c.name === 'push') { if (moved) return; grow(s, e.args[0], 1); }
          if (c.name === '$longer') resize(s, (t) => maybe(t, e.args[0]), true, false, Infinity);
          if (c.name === 'pop') { mark(e, !!len && holds(s, num(1), len, 0)); if (len) learn(s, num(1), len, 0); grow(s, e.args[0], -1); }
          if (c.name === 'slice') { const a = len && still(e) && sum(e.args[1]), b = a && sum(e.args[2]); mark(e, !!b && holds(s, num(0), a, 0) && holds(s, a, b, 0) && holds(s, b, len, 0)); if (b) { learn(s, num(0), a, 0); learn(s, a, b, 0); learn(s, b, len, 0); } }
          // (these look their bytes up when all that's in the brackets is known: `moved` says that they're still the ones, and still(e) that the numbers are)
          const pieces = V.FROM_BYTES.has(c.name) || V.INTO_BYTES.has(c.name) ? looksUp(e) : [];
          const each = pieces.map((p) => {
            const q = !moved && isList(p.obj) ? pathOf(p.obj) : null; if (q === null || !still(p.idx) || (typeof p.wide === 'object' && !still(p.wide))) return false;
            const long = one('#' + q), fixed = typeof p.wide === 'number', low = ends(s, p.idx, false), wide = fixed ? [num(p.wide)] : ends(s, p.wide, true).slice(0, 2), room = fixed || atLeast(s, p.wide, 0);
            const most = ends(s, p.idx, true).flatMap((m) => wide.map((k) => plus(m, k))).filter(fine);       // where the first one after them would be, at most
            const ok = room && most.some((m) => holds(s, m, long, 0)) && low.some((m) => holds(s, num(0), m, 0)); if (!ok && room) close(s, p.obj, p.idx, most.map((m) => plus(m, num(-1))), low);
            const a = sum(p.idx), k = fixed ? num(p.wide) : sum(p.wide); if (a) { learn(s, num(0), a, 0); if (k) learn(s, plus(a, k), long, 0); } return ok;
          });
          if (pieces.length) mark(e, each.every(Boolean)); if (pieces.length > 1) pieces.forEach((p, i) => put(page.placed, p.idx, each[i]));      // (by the index, as in `near`)
          if (c.name === 'code') { const x = e.args[0]; mark(e, (x.kind === 'Index' && !!x.obj.ty && x.obj.ty.k === 'str') || (!!len && holds(s, num(1), len, 0))); }
          return;
        }
      }
      for (const k in e) if (!SKIP.has(k)) { const x = e[k]; if (x && typeof x === 'object') { if (Array.isArray(x)) for (const y of x) ex(y && !y.kind && y.value ? y.value : y, s); else if (x.kind) ex(x, s); } }
    }
    // clauses hold where they stand: they're proven, or looked at as the program runs
    const given = (list, s) => { for (const c of list || []) if (c.expr && still(c.expr)) apart(() => become(s, test(c.expr, copy(s))[0])); };
    // A loop. round(s) goes through one from what holds at its start, and returns what holds at the ends of rounds (back) and on the ways out.
    // (When the loop around it goes round again, this one starts from what it found the last time.)
    function repeat(n, s, round) {
      let head = both(copy(s), heads.get(n)), out = null;
      for (let k = 0; ; k++) {
        if (k > 10) head = fresh();
        let l; const mine = apart(() => { l = round(copy(head)); }), b = all(l.back); let next = head;
        if (b && !b.dead && k <= 10) {
          if (!k) { next = both(head, b); if (next.steps.size === head.steps.size && [...head.steps].every(([x, c]) => next.steps.get(x) === c)) next = head; }
          else {
            const m = fresh(); let same = true;
            for (const [x, e] of head.steps) { const f = b.steps.get(x), c = f <= e ? f : gap(b, x >> 16, x & 65535); if (c <= e) m.steps.set(x, e); else { same = false; if (k < 3 && c < FAR) m.steps.set(x, c); } }      // a step that keeps growing goes
            if (!same) next = m;
          }
        }
        if (next === head) { keep(mine); out = all(l.out); break; }
        head = next;
      }
      heads.set(n, copy(head)); become(s, out || fresh(true));
    }
    const sumsUp = new WeakMap(), asBin = (n, type) => { if (!sumsUp.has(n)) sumsUp.set(n, { kind: 'Bin', op: n.op.slice(0, -1), l: n.target, r: n.value, idiv: true, ty: type }); return sumsUp.get(n); };
    function st(n, s) {
      spend(1);
      switch (n.kind) {
        case 'Fn': case 'Struct': case 'Enum': case 'Import': case 'Extern': return;
        case 'ExprStmt': value(n.expr, s, null); return;
        case 'Let': { const p = n.rec ? id(n.rec) : null; if (p !== null) forget(s, p); value(n.value, s, p === null ? null : (e, w) => give(w, p, e, n.rec.type)); return; }
        case 'Assign': {
          const g = n.target;
          if (g.kind === 'Index') {
            ex(g.obj, s); ex(g.idx, s); const map = g.obj.ty && g.obj.ty.k === 'map'; if (n.op !== '=' && !map) place(g, s);
            ex(n.value, s); if (!map && (n.op === '=' || !still(n.value))) arrive(g, n.value, s); return;
          }
          if (g.kind === 'Field') { if (n.op === '=') lead(g.obj, s); else ex(g.obj, s); }
          const p = pathOf(g), type = g.ty || (g.rec && g.rec.type);
          if (p === null) { ex(n.value, s); const x = g.kind === 'Field' && there(g.obj); if (x && (n.op === '=' || !still(n.value))) arrive(x, n.value, s); through(s, g); return; }
          if (n.op === '=') { value(n.value, s, (e, w) => give(w, p, e, type)); return; }
          ex(n.value, s); if (type && type.k === 'int' && !touches(n.value, g)) give(s, p, asBin(n, type), type); else forget(s, p);
          return;
        }
        case 'While': {
          const inside = names(n.body);
          repeat(n, s, (w) => {
            given(n.invariants, w); const [yes, no] = test(n.cond, w), b = copy(yes), l = { out: [copy(no)], back: [] }; loops.push(l);
            run(n.body, b, null); loops.pop(); l.back.push(b); return shut(l, inside);
          }); return;
        }
        case 'For': {
          const r = n.iter.kind === 'Range' ? n.iter : null, me = n.rec ? id(n.rec) : null, lo = 'l' + me, hi = 'h' + me, inside = [...names(n.body), ...(me === null ? [] : [me])];
          if (me !== null) forget(s, me);
          if (r) { const x = r.says || r; ex(r.lo, s); ex(r.hi, s); if (touches(r.hi, r.lo)) forget(s, lo); else give(s, lo, x.lo, x.lo.ty); give(s, hi, x.hi, x.hi.ty); } else ex(n.iter, s);        // (says: a part of a loop, see middle.js. In its rounds the counter lies between those)
          repeat(n, s, (w) => {
            const out = copy(w); if (r) { learn(w, one('v' + lo), one('v' + hi), -1); learn(w, one('v' + lo), one('v' + me), 0); learn(w, one('v' + me), one('v' + hi), -1); }
            else if (me !== null && n.iter.ty && n.iter.ty.k === 'str') learn(w, num(1), one('#' + me), 0);       // a character is never empty
            given(n.invariants, w); const l = { out: [out], back: [] }; loops.push(l); run(n.body, w, null); loops.pop(); l.back.push(w); return shut(l, inside);
          });
          if (r) { forget(s, lo); forget(s, hi); } return;
        }
        case 'Return': if (n.value) ex(n.value, s); s.dead = true; return;
        case 'Fail': s.dead = true; return;
        case 'Break': loops[loops.length - 1].out.push(copy(s)); s.dead = true; return;
        case 'Continue': loops[loops.length - 1].back.push(copy(s)); s.dead = true; return;
        case 'Assert': given([n.clause], s); return;
      }
      throw TOO_MUCH;
    }
    // the variables made inside a loop: each round has its own
    const made = new Map(), names = (b) => {
      if (!made.has(b)) { const l = []; walk(b, (n) => { if (['Let', 'For', 'If'].includes(n.kind) && n.rec) l.push(id(n.rec)); if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) if (r) l.push(id(r)); }); made.set(b, l); }
      return made.get(b);
    };
    const shut = (l, inside) => { for (const w of [...l.out, ...l.back]) if (!w.dead) for (const p of inside) forget(w, p); return l; };

    const s = fresh();
    try { if (fn) given(fn.requires, s); if (top) for (const x of body) st(x, s); else run(body, s, fn ? () => {} : null); } catch (e) { if (e !== TOO_MUCH) throw e; return result; }
    for (const [e, ok] of marked) if (ok) result.sure.add(e); result.placed = (p) => placed.get(p.idx) === true;

    // ---- places that a test before a loop can vouch for ----
    // m, or something larger (up) or smaller, in atoms that are steady: [{ m, pos: sums that must be at least 0 for it to hold }]
    function bound(s, m, up, steady) {
      let out = [{ m: num(m.get('')), pos: [] }];
      for (const [k, c] of m) {
        if (k === '') continue; const atoms = k.split('*'), loose = atoms.filter((a) => !steady(a));
        if (!loose.length) { out = out.map((x) => ({ ...x, m: plus(x.m, new Map([[k, c]])) })); continue; }
        if (loose.length > 1) return [];
        const rest = atoms.slice(); rest.splice(rest.indexOf(loose[0]), 1); const by = rest.reduce((x, a) => times(x, one(a)), num(c)), pos = rest.filter((a) => terms[atomTerm(a)].low < 0).map(one);
        let plain = false; const ways = [], it = atomTerm(loose[0]), put = (t, d) => { if ((ways.length < 3 || (t === ONE && !plain)) && Math.abs(d) < FAR && terms[t].atoms.every(steady)) { ways.push(plus(terms[t].sum, num(d))); if (t === ONE) plain = true; } };
        if ((c > 0) === up) for (const [t, d] of above(s, it)) put(t, d);                      // it's at most t + d (three of them, and a plain number if there is one)
        else for (const t of new Set([ONE, ...[...s.steps.keys()].map((k) => k >> 16)])) put(t, -gap(s, t, it));      // t <= it + g: it's at least t - g
        out = out.flatMap((x) => ways.map((w) => ({ m: plus(x.m, times(w, by)), pos: [...x.pos, ...pos] }))).slice(0, 4);
      }
      return out.filter((x) => fine(x.m));
    }
    // steady(variable, len): does it keep its value, or its length? w: gives start(variable) and len(variable), op(o, a, b) that's exact, and atLeast0(v) (see fastloops.js)
    // (hi: where the last of them is, if it's more than one place.)
    // owner: a try that p is in, when it's asked what has to hold just before it. What variables were then may be used too: steady(variable, false, true).
    result.within = (p, steady, owner) => {
      const x = near.get(p.idx); if (!x) return null;
      const known = new Map(), end = owner && begins.has(owner) ? begins.get(owner).end : null, firm = (a) => { if (!known.has(a)) known.set(a, /^(#\d+|v\d+(\.\W+\d+)*)$/.test(a) ? steady(recs[parseInt(a.slice(1), 10)], a[0] === '#') : end !== null && a.endsWith(end) && steady(recs[parseInt(a.slice(1), 10)], false, true)); return known.get(a); };
      // (Not two that are known to be the same, as the lengths of `a` and `b` are after `let b = a`.)
      const same = (p, q) => (p.t === q.t ? p.c === q.c : gap(x.s, p.t, q.t) <= q.c - p.c && gap(x.s, q.t, p.t) <= p.c - q.c), twice = (l) => { const had = []; return l.filter(({ m, pos }) => { const q = term(m); return pos.length > 0 || (!had.some((p) => same(p, q)) && !!had.push(q)); }); };
      // (What never holds is no use as a test: at most as much as the list is long, as after `out[k] = x; k += 1`, whatever that length is called; or at least a number below 0.)
      const own = atomTerm('#' + recs.indexOf(p.obj.rec)), useful = (up) => ({ m }) => { const q = term(m); return up ? gap(x.s, own, q.t) > q.c : gap(x.s, q.t, ONE) >= -q.c; };
      const get = (l, up) => { try { work = 0; return twice(l.flatMap((m) => bound(x.s, m, up, firm))).slice(0, 4).filter(useful(up)); } catch (err) { if (err !== TOO_MUCH) throw err; return []; } };
      const lo = get(x.low, false), hi = get(x.most, true); if (!lo.length || !hi.length) return null;
      const total = (w, m) => {
        let r = null; for (const [k, c] of m) {
          if (k === '') continue; let v = k.split('*').map((a) => (a[0] === '#' ? w.len(recs[+a.slice(1)]) : a.split('.').slice(1).reduce((v, x) => { const [, o, c] = /^(\D+)(\d+)$/.exec(x); return w.op(o, v, c); }, w.start(recs[parseInt(a.slice(1), 10)])))).reduce((a, b) => w.op('*', a, b)); if (Math.abs(c) !== 1) v = w.op('*', v, String(Math.abs(c)));
          r = r === null ? (c < 0 ? w.op('-', '0', v) : v) : w.op(c < 0 ? '-' : '+', r, v);
        }
        const c = m.get(''); return r === null ? String(c) : c ? w.op(c < 0 ? '-' : '+', r, String(Math.abs(c))) : r;
      };
      const best = (l, o) => (w) => l.map(({ m, pos }) => { for (const p of pos) w.atLeast0(total(w, p)); return total(w, m); }).reduce((a, b) => w.op(o, a, b));
      // (than: the list has to be longer than one of these, by `by` more than one, if that's all the test comes to: see `circles` in fastloops.js)
      const than = hi.map(({ m, pos }) => { const l = [...m].filter(([k]) => k !== ''); return !pos.length && l.length === 1 && l[0][1] === 1 && /^#\d+$/.test(l[0][0]) ? { rec: recs[+l[0][0].slice(1)], by: m.get('') || 0 } : null; });
      return { lo: best(lo, 'max'), hi: best(hi, 'min'), than: than.every(Boolean) ? than : null };
    };
    return result;
  }
  V.looksUp = looksUp;
  // The lists with a name of their own that a loop makes longer, and that nothing else in there makes longer or shorter, or another list: while it runs,
  // wasm.js keeps in registers how long they are, and where the next one goes. Where a push may have to be undone, inside a `try` in the loop, it has to
  // be noted each time: so those don't count. ok(rec): could the backend do it for this variable?
  V.growing = (s, ok) => {
    const found = new Set(), not = new Set(), kinds = new Set(); let odd = false;
    (function look(n, here) {
      if (odd || !n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) look(x, here); return; }
      if (isOdd(n)) { odd = true; return; }
      for (const r of [n.kind === 'Ident' ? null : n.rec, ...(n.recs || [])]) if (r) not.add(r); if (n.kind === 'Match') for (const a of n.arms) for (const r of (a.pat && a.pat.recs) || []) if (r) not.add(r);
      if (n.kind === 'Assign' && n.target.kind === 'Ident') not.add(n.target.rec); if (n.kind === 'Ref') not.add(root(n.e));
      if (n.kind === 'Call') {
        if (!n.callee.builtin) { const d = doesTo(ownFn(n.callee)); if (d.odd) { odd = true; return; } for (const k of d.kinds) kinds.add(k); }
        else if (n.callee.name === 'push' && here && n.args[0].kind === 'Ident' && n.args[0].rec) found.add(n.args[0].rec); else if (V.GROWS.has(n.callee.name) || n.callee.name === 'pop') kinds.add(V.showType(n.args[0].ty));
      }
      for (const k in n) if (!SKIP.has(k)) look(n[k], here && !((n.kind === 'Try' && k === 'body') || (n.kind === 'Or' && k === 'l') || (n.kind === 'If' && k === 'cond' && (n.bind || n.condFails))));
    })(s, true);
    if (odd) return []; const fine = [];
    for (const r of found) if (r.type && r.type.k === 'arr' && !not.has(r) && ok(r)) fine.push(r); else kinds.add(V.showType(r.type));
    return fine.filter((r) => !kinds.has(V.showType(r.type)));
  };
  // Could running this make a list longer or shorter? (Undoing that in a `try` is part of running it.)
  V.resizes = (node) => {
    let hit = false;
    walk(node, (n) => {
      if (isOdd(n)) hit = true; if (n.kind !== 'Call') return;
      if (n.callee.builtin) { if (V.GROWS.has(n.callee.name) || n.callee.name === 'pop') hit = true; return; }
      const g = ownFn(n.callee), d = g && doesTo(g); if (d && (d.longer || d.shorter)) hit = true;
    });
    return hit;
  };
  // The global variables that calls in this can give another value: a set, or null if it could be any
  V.givenByCalls = (node) => {
    const out = new Set(); let odd = false; walk(node, (n) => { if (isOdd(n)) odd = true; if (n.kind !== 'Call' || n.callee.builtin) return; const g = ownFn(n.callee), d = g && doesTo(g); if (d && d.odd) odd = true; if (d) for (const r of d.globals) out.add(r); });
    return odd ? null : out;
  };
  const found = new WeakMap(), wholes = new WeakMap();
  // for one function of a program, or for the code outside functions (fn: null)
  V.places = (prog, fn, whole) => { const k = fn || prog, m = whole ? wholes : found; if (!m.has(k)) m.set(k, find(fn ? fn.body : prog.body, V.ranges(prog, whole), fn)); return m.get(k); };
})(globalThis.Sprout = globalThis.Sprout || {});
