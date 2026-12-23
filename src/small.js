// Loops over small lists, in registers.
//
//   for s in 0..steps { for i in 0..n { for j in i + 1..n { ...; v[i] = v[i] - d * m[j] } } }
//
// If the lists are as long as they look from what the program makes them of, every index in a round of the outer loop is
// known beforehand. `planSmall` plays one round through. What's left is plain float arithmetic on the lists' elements, and
// those can stay in registers for as long as the loop runs. The arithmetic is then paired up, two operations to a vector,
// in the cheapest way it finds. The backends write the result out (`smallLoop` in wasm.js and in llvm.js) behind a check
// that the lists are what was guessed. The loop as written comes after it: it does nothing if this one ran, everything if
// it couldn't.
(function (V) {
  const NO = {}, BREAK = {}, CONTINUE = {}, k = (t) => (t ? t.k : 'void');
  const MOST = { steps: 6000, nodes: 1500, cells: 120 };
  const live = (cs) => (cs || []).filter((c) => !c.proven);

  // ---- what lengths and ints probably are ----
  // From what lists are made of (`[1.0, 2.0]`, `array(4, 0.0)`) and what functions are called with. Only a guess: a list may have
  // grown since. Gives Map: variable -> a number (its length, or what it is if it's an int).
  V.likelySizes = (prog) => {
    const size = new Map(), lets = [], calls = [], params = new Map(), changed = new Set(), seen = new Set();
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(visit); return; }
      if (n.kind === 'Import') { if (n.module && !seen.has(n.module)) { seen.add(n.module); visit(n.module.body); } return; }
      if (n.kind === 'Fn' && n.rec) params.set(n.rec, n.params);
      if (n.kind === 'Let' && n.rec && n.value) lets.push([n.rec, n.value]);
      if (n.kind === 'Assign' && n.target.kind === 'Ident' && n.target.rec) changed.add(n.target.rec);
      if (n.kind === 'Call' && n.callee.kind === 'Ident' && n.callee.rec) calls.push(n);
      for (const key in n) if (key !== 'rec' && key !== 'ty' && key !== 'type' && key !== 'sig' && key !== 'scope' && key !== 'module' && key !== 'calls' && key !== 'refs') { const v = n[key]; if (v && typeof v === 'object') visit(v); }
    };
    visit(prog.body);
    const guess = (e) => {
      switch (e.kind) {
        case 'Num': return e.isFloat ? undefined : Number(e.value);
        case 'Ident': return e.rec ? size.get(e.rec) : undefined;
        case 'Array': return e.items.length || undefined;
        case 'Call': return e.callee.builtin && (e.callee.name === 'len' || e.callee.name === 'array') && e.args.length ? guess(e.args[0]) : undefined;
        case 'Bin': { const a = guess(e.l), b = guess(e.r); return a === undefined || b === undefined ? undefined : e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : undefined; }
      }
    };
    const mixed = new Set();
    for (let again = true, n = 0; again && n < 8; n++) {
      again = false;
      const put = (rec, v) => {
        if (!rec || !rec.type || v === undefined || mixed.has(rec) || changed.has(rec) || !(k(rec.type) === 'arr' || k(rec.type) === 'int')) return;
        if (!size.has(rec)) { size.set(rec, v); again = true; } else if (size.get(rec) !== v) { size.delete(rec); mixed.add(rec); again = true; }
      };
      for (const [rec, e] of lets) put(rec, guess(e));
      for (const c of calls) { const ps = params.get(c.callee.rec); if (ps) ps.forEach((p, i) => { if (c.args[i]) put(p.rec, guess(c.args[i])); }); }
    }
    return size;
  };

  // ---- one round, played through ----
  // Returns null, or what a round does:
  //   nodes   the arithmetic: { op, a, b, v }, where a and b are the numbers of other nodes. `op` is + - * / sqrt abs neg, or
  //           'const' (v: the number), 'cell' (v: the number of the cell: what's in it when a round starts), 'input' (v: the
  //           number of a variable that stays the same), 'count' (the loop's counter, as a float)
  //   cells   { rec, index }: an element of a list, or { rec } alone: a variable. `node`: what's in it at the start; `last`: at the end
  //   inputs  variables; lists: { rec, least, exact }: how long the list has to be; ints: Map variable -> what it has to be
  //   needs   every variable from outside the loop: the backend has to know that nothing but the loop can change them
  // Anything that could fail, print or depend on a float makes it null, so there's never anything to stop for. Things are done
  // in the order the program does them in: a call may write what the rest of its line reads.
  function playRound(s, size) {
    if (s.kind !== 'For' || s.iter.kind !== 'Range' || s.byRef || live(s.invariants).length) return null;
    const nodes = [], ids = new Map(), cells = [], cellOf = new Map(), inputs = [], inputOf = new Map(), lists = new Map(), ints = new Map(), env = new Map(), needs = new Set();
    let steps = 0;
    const F = { sqrt: Math.sqrt, abs: Math.abs, neg: (x) => -x, '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '/': (x, y) => x / y };
    const node = (op, a = -1, b = -1, v = 0) => {
      if (a >= 0 && nodes[a].op === 'const' && (b < 0 || nodes[b].op === 'const')) { v = F[op](nodes[a].v, b < 0 ? 0 : nodes[b].v); op = 'const'; a = b = -1; }
      const [x, y] = (op === '+' || op === '*') && a > b ? [b, a] : [a, b], key = `${op} ${x} ${y} ${Object.is(v, -0) ? '-0' : v}`;
      if (!ids.has(key)) { if (nodes.length >= MOST.nodes) throw NO; ids.set(key, nodes.length); nodes.push({ op, a, b, v }); }
      return ids.get(key);
    };
    const int = (v) => { if (!(Math.abs(v) <= 2 ** 31)) throw NO; return { int: v }; }, num = (v) => ({ f: node('const', -1, -1, v) });
    const cell = (c) => { if (cells.length >= MOST.cells) throw NO; c.node = c.last = node('cell', -1, -1, cells.length); cells.push(c); return c; };
    const input = (rec) => { if (!inputOf.has(rec)) { inputOf.set(rec, node('input', -1, -1, inputs.length)); inputs.push(rec); } return inputOf.get(rec); };
    const float = (x) => { if (x.f !== undefined) return x.f; if (x.int !== undefined) return num(x.int).f; if (x.count) return node('count'); if (x.still) return input(x.still); throw NO; };
    const whole = (x) => { if (x.int === undefined) throw NO; return x.int; }, yes = (x) => { if (x.bool === undefined) throw NO; return x.bool; };
    // a variable from outside the loop
    const changed = new Set(); V.laneWalk(s.body, (n) => { if (n.kind === 'Assign' && n.target.kind === 'Ident') changed.add(n.target.rec); });
    const outside = (rec) => {
      if (rec === s.rec) return { count: true };
      const t = k(rec.type), c = rec.wasmConst;
      if (c) return t === 'int' ? int(Number(c.value)) : t === 'float' ? num(Number(c.value)) : { bool: !!c.value };
      if (rec.kind || rec.byRef || rec.inout || (rec.global && changed.has(rec))) throw NO;
      needs.add(rec);
      if (t === 'arr') { if (changed.has(rec) || k(rec.type.of) !== 'float') throw NO; if (!lists.has(rec)) lists.set(rec, { rec, least: 0, exact: null, cells: new Map() }); return { list: lists.get(rec) }; }
      if (t === 'float') { if (!changed.has(rec)) return { f: input(rec) }; if (!cellOf.has(rec)) cellOf.set(rec, cell({ rec })); return { f: cellOf.get(rec).last }; }
      if (t !== 'int' || changed.has(rec)) throw NO;
      if (!size.has(rec)) return { still: rec };
      ints.set(rec, size.get(rec)); return int(size.get(rec));
    };
    const place = (e) => {        // an element of a list
      const x = ev(e.obj), i = whole(ev(e.idx)); if (!x.list || i < 0) throw NO;
      const n = x.list.exact !== null ? x.list.exact : size.get(x.list.rec); if (n !== undefined && i >= n) throw NO;
      x.list.least = Math.max(x.list.least, i + 1); if (!x.list.cells.has(i)) x.list.cells.set(i, cell({ rec: x.list.rec, index: i }));
      return x.list.cells.get(i);
    };
    const as = (t, x) => (k(t) === 'float' ? { f: float(x) } : x);
    const math = (op, a, b, e) => {
      if (k(e.ty) === 'float') { if (e.dyndiv || e.idiv || !F[op]) throw NO; return { f: node(op, float(a), float(b)) }; }
      const x = whole(a), y = whole(b);
      switch (op) { case '+': return int(x + y); case '-': return int(x - y); case '*': return int(x * y); }
      if (x < 0 || y <= 0 || !(op === '%' || (op === '/' && e.idiv))) throw NO;
      return int(op === '%' ? x % y : Math.floor(x / y));
    };
    const ev = (e) => {
      if (++steps > MOST.steps) throw NO;
      switch (e.kind) {
        case 'Num': return k(e.ty) === 'float' ? num(Number(e.value)) : int(Number(e.value));
        case 'Bool': return { bool: !!e.value };
        case 'Ident': if (e.constPI) return num(Math.PI); if (!e.rec) throw NO; return env.has(e.rec) ? env.get(e.rec) : outside(e.rec);
        case 'Unary': { const x = ev(e.e); if (e.op === '!' || e.op === 'not') return { bool: !yes(x) }; if (e.op !== '-') throw NO; return x.int !== undefined ? int(-x.int || 0) : { f: node('neg', float(x)) }; }
        case 'Bin': {
          if (e.op === '&&' || e.op === 'and') return { bool: yes(ev(e.l)) && yes(ev(e.r)) };
          if (e.op === '||' || e.op === 'or') return { bool: yes(ev(e.l)) || yes(ev(e.r)) };
          const a = ev(e.l), b = ev(e.r);
          if (['==', '!=', '<', '<=', '>', '>='].includes(e.op)) { const x = whole(a), y = whole(b); return { bool: { '==': x === y, '!=': x !== y, '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y }[e.op] }; }
          return math(e.op, a, b, e);
        }
        case 'Index': return { f: place(e).last };
        case 'If': { if (e.bind || !e.else) throw NO; const c = yes(ev(e.cond)); return value(c ? e.then : e.else); }
        case 'Block': return value(e);
        case 'Or': return ev(e.l);      // (it can't fail)
        case 'Call': {
          if (!e.callee.builtin) return calling(e);
          const x = e.args.length === 1 && ev(e.args[0]);
          switch (x && e.callee.name) {
            case 'float': return { f: float(x) };
            case 'sqrt': return { f: node('sqrt', float(x)) };
            case 'abs': if (k(e.ty) !== 'float') return int(Math.abs(whole(x))); return { f: node('abs', float(x)) };
            case 'len': { if (!x.list) throw NO; const n = size.get(x.list.rec); if (n === undefined || n < x.list.least) throw NO; x.list.exact = n; return int(n); }
          }
        }
      }
      throw NO;
    };
    const value = (b) => {        // of a block, or of the `if` after an `else`
      if (b.kind !== 'Block') return ev(b);
      const last = b.stmts[b.stmts.length - 1]; if (!last) throw NO;
      b.stmts.slice(0, -1).forEach(run); if (last.kind === 'ExprStmt') return ev(last.expr); run(last); throw NO;
    };
    const going = new Set();
    const calling = (e) => {
      const g = e.callee.kind === 'Ident' && e.callee.rec && e.callee.rec.kind === 'fn' && e.callee.rec.fn, ret = g && g.sig && g.sig.ret;
      if (!g || !g.body || going.has(g) || live(g.requires).length || live(g.ensures).length || g.params.length !== e.args.length || g.params.some((p) => p.inout || !p.rec || p.rec.byRef)) throw NO;
      const args = e.args.map(ev); going.add(g); g.params.forEach((p, i) => env.set(p.rec, as(p.rec.type, args[i])));
      let x = {}; try { if (k(ret) === 'void') block(g.body); else x = value(g.body); } catch (y) { if (!y.back) throw y; x = y.back; }
      going.delete(g); return as(ret, x);
    };
    const block = (b) => { b.stmts.forEach(run); };
    const round = (b) => { try { block(b); } catch (x) { if (x === BREAK) return false; if (x !== CONTINUE) throw x; } return true; };
    const run = (n) => {
      if (++steps > MOST.steps) throw NO;
      switch (n.kind) {
        case 'Let': if (!n.rec || n.rec.global || n.rec.byRef || !['float', 'int', 'bool'].includes(k(n.rec.type))) throw NO; env.set(n.rec, as(n.rec.type, ev(n.value))); return;
        case 'Assign': {
          const g = n.target, op = n.op === '=' ? null : n.op[0], next = (old) => { const x = ev(n.value); return op ? math(op, old, x, { ty: g.ty, idiv: k(g.ty) === 'int' }) : x; };
          if (g.kind === 'Index') { const c = place(g); c.last = float(next({ f: c.last })); return; }
          if (g.kind !== 'Ident' || !g.rec) throw NO;
          if (env.has(g.rec)) { env.set(g.rec, as(g.rec.type, next(env.get(g.rec)))); return; }
          const x = float(next(outside(g.rec))), c = cellOf.get(g.rec); if (!c) throw NO; c.last = x; return;
        }
        case 'ExprStmt': {
          const e = n.expr; if (e.kind === 'Block') { block(e); return; }
          if (e.kind === 'Call' && !e.callee.builtin) { calling(e); return; }
          if (e.kind !== 'If' || e.bind) throw NO;
          const half = yes(ev(e.cond)) ? e.then : e.else; if (half) { if (half.kind === 'If') run({ kind: 'ExprStmt', expr: half }); else block(half); } return;
        }
        case 'Return': if (!going.size) throw NO; throw { back: n.value ? ev(n.value) : {} };
        case 'Break': throw BREAK;
        case 'Continue': throw CONTINUE;
        case 'While': if (live(n.invariants).length || live(n.decreases).length) throw NO; while (yes(ev(n.cond)) && round(n.body)); return;
        case 'For': {
          if (n.byRef || live(n.invariants).length || n.iter.kind !== 'Range') throw NO;
          const lo = whole(ev(n.iter.lo)), hi = whole(ev(n.iter.hi));
          for (let i = lo; i < hi; i++) { env.set(n.rec, int(i)); if (!round(n.body)) break; }
          return;
        }
      }
      throw NO;
    };
    try { if (!round(s.body)) return null; } catch (x) { if (x !== NO) throw x; return null; }
    return { nodes, cells, inputs, lists: [...lists.values()], ints, needs: [...needs] };
  }

  // ---- two at a time ----
  // Which pairs of operations go into one vector? A pair must be the same operation twice, neither needing the other. What
  // it works on should be a pair already, or the same thing twice; otherwise the halves have to be brought together first.
  // Starts from things that look alike (the same place in two lists, neighbours in a list, two square roots), follows them
  // to what they're made from and what's made from them, and keeps what makes the whole cheaper.
  // Returns the round as steps on registers of two floats:
  //   before  [{ r, a, b }]: registers filled before the loop, from nodes that never change
  //   state   [{ r, cells: [c0, c1 or -1], next }]: registers that hold cells; at the end of a round `next` becomes `r`
  //   steps   [{ r, op, a, b, one }]: `one`: only the first half counts (sqrt and / then fill both halves). { r, op: 'mix', a, b, i, j }: half i of a, half j of b
  //   ends    [{ c, r, half }]: where each cell that changes is when the loop is done
  //   steady  which nodes never change: Uint8Array;  pairs: how many pairs there are (none: single floats will do)
  const HEAVY = { sqrt: 12, '/': 10 };
  function pairUp({ nodes, cells }) {
    const N = nodes.length, steady = new Uint8Array(N), used = new Uint8Array(N), ins = nodes.map((n) => (n.b >= 0 ? [n.a, n.b] : n.a >= 0 ? [n.a] : []));
    const roots = cells.filter((c) => c.last !== c.node), W = (N + 31) >> 5, below = new Uint32Array(N * W), outs = nodes.map(() => []);
    nodes.forEach((n, i) => { steady[i] = +(n.op === 'const' || n.op === 'input' || (n.op === 'cell' ? cells[n.v].last === i : n.op !== 'count' && ins[i].every((a) => steady[a]))); });
    const mark = (i) => { if (used[i]) return; used[i] = 1; ins[i].forEach(mark); }; roots.forEach((c) => mark(c.last));
    for (let i = 0; i < N; i++) for (const a of ins[i]) { below[i * W + (a >> 5)] |= 1 << (a & 31); for (let w = 0; w < W; w++) below[i * W + w] |= below[a * W + w]; if (used[i] && !outs[a].includes(i)) outs[a].push(i); }
    const needs = (i, a) => (below[i * W + (a >> 5)] >>> (a & 31)) & 1, moves = (i) => used[i] && !steady[i];

    // Write a round out, with these pairs (mate[n]: the other half; side[n]: which half it is)
    const write = (mate, side) => {
      const at = new Map(), before = [], state = [], steps = [], done = new Uint8Array(N), doing = new Uint8Array(N), where = new Array(N); let regs = 0, cost = 0;
      // at: a * N + b -> the register with a in its first half and b in its second; where[n]: [register, half]
      const put = (r, a, b) => { at.set(a * N + b, r); where[a] = [r, 0]; where[b] = [r, 1]; };
      const held = (a, b) => { const key = a * N + b; if (!at.has(key)) { before.push({ r: regs, a, b }); at.set(key, regs++); } return at.get(key); };
      const find = (n) => (steady[n] ? [held(n, n), 0] : where[n]);
      const two = (a, b) => {
        if (steady[a] && steady[b]) return held(a, b);
        const key = a * N + b; if (at.has(key)) return at.get(key);
        const [p, i] = find(a), [q, j] = find(b), r = regs++; steps.push({ r, op: 'mix', a: p, b: q, i, j }); cost++; at.set(key, r); return r;
      };
      const low = (n) => { const [r, i] = find(n); return i ? two(n, n) : r; }, both = (n, r) => at.get(n * N + n) === r;
      for (const c of roots) {      // what a round starts with
        const n = c.node, m = mate[n]; if (done[n] || (!used[n] && nodes[c.last].op !== 'cell')) continue;     // (what another cell held is gone after the last round)
        const r = regs++, [a, b] = m < 0 ? [n, -1] : side[n] ? [m, n] : [n, m]; if (m < 0) where[n] = [r, 0]; else put(r, a, b);
        state.push({ r, cells: [nodes[a].v, m < 0 ? -1 : nodes[b].v] }); done[n] = 1; if (m >= 0) done[m] = 1; cost++;
      }
      const need = (n) => {
        if (steady[n] || done[n]) return true;
        if (doing[n]) return false;        // two pairs that need each other
        const m = mate[n], one = m < 0, { op } = nodes[n]; doing[n] = 1; if (!one) doing[m] = 1;
        for (const x of ins[n]) if (!need(x)) return false;
        if (!one) for (const x of ins[m]) if (!need(x)) return false;
        const [x, y] = !one && side[n] ? [m, n] : [n, m], [a, b] = ins[x].map((p, i) => (one ? low(p) : two(p, ins[y][i]))), r = regs++;
        steps.push({ r, op, a, b, one }); cost += HEAVY[op] || 1;
        if (!one) put(r, x, y); else { where[n] = [r, 0]; if (HEAVY[op] || !ins[n].length || (both(ins[n][0], a) && (b === undefined || both(ins[n][1], b)))) at.set(n * N + n, r); }
        done[n] = 1; if (!one) done[m] = 1; return true;
      };
      for (const c of roots) if (!need(c.last)) return null;
      for (const x of state) { const [a, b] = x.cells; x.next = b < 0 ? low(cells[a].last) : two(cells[a].last, cells[b].last); }
      const kept = new Map(); for (const { r, cells: [a, b] } of state) { kept.set(a, [r, 0]); if (b >= 0) kept.set(b, [r, 1]); }
      const ends = roots.map((c) => { const [r, half] = kept.get(nodes[c.node].v) || find(c.last); return { c, r, half }; });      // where each cell is after the loop
      return { before, state, steps, ends, regs, cost };
    };

    // Join a and b, and then what they're made from and what's made from them
    const join = (mate, side, a, b) => {
      let any = false; const todo = [[a, b]];
      while (todo.length) {
        const [x, y] = todo.pop();
        if (x === y || !moves(x) || !moves(y) || mate[x] >= 0 || mate[y] >= 0 || nodes[x].op !== nodes[y].op || nodes[x].op === 'count' || needs(x, y) || needs(y, x)) continue;
        mate[x] = y; mate[y] = x; side[x] = 0; side[y] = 1; any = true;
        const p = ins[x], q = ins[y], used2 = new Set();
        for (const u of outs[x]) { const v = outs[y].find((w) => !used2.has(w) && nodes[w].op === nodes[u].op && ins[w].indexOf(y) === ins[u].indexOf(x)); if (v !== undefined) { used2.add(v); todo.push([u, v]); } }
        p.forEach((m, i) => todo.push([m, q[i]]));
      }
      return any;
    };
    const search = (order) => {
      let mate = new Int32Array(N).fill(-1), side = new Uint8Array(N), best = write(mate, side);
      const attempt = (pairs) => {
        const m = mate.slice(), s = side.slice(); let any = false; for (const [a, b] of pairs) any = join(m, s, a, b) || any;
        const w = any && write(m, s); if (w && w.cost < best.cost) { mate = m; side = s; best = w; return true; } return false;
      };
      const columns = new Map(); for (const c of roots) if (c.index !== undefined) { if (!columns.has(c.rec)) columns.set(c.rec, []); columns.get(c.rec).push(c); }
      const cols = [...columns.values()]; cols.forEach((c) => c.sort((a, b) => a.index - b.index));
      const free = (n) => mate[n] < 0, kinds = {
        alike: () => cols.forEach((p, i) => { for (const q of cols.slice(i + 1)) if (free(p[0].last) && free(q[0].last) && attempt(p.flatMap((c) => q.filter((d) => d.index === c.index).map((d) => [c.last, d.last])))) break; }),
        next: () => cols.forEach((p) => { for (const from of [0, 1]) { const ps = []; for (let i = from; i + 1 < p.length; i += 2) ps.push([p[i].last, p[i + 1].last]); if (ps.length && attempt(ps)) break; } }),
        heavy: () => ['/', 'sqrt'].forEach((op) => { const hs = nodes.map((n, i) => i).filter((i) => moves(i) && nodes[i].op === op && free(i)), ps = []; for (let i = 0; i + 1 < hs.length; i += 2) ps.push([hs[i], hs[i + 1]]); if (ps.length && !attempt(ps)) ps.forEach((p) => attempt([p])); }),
        rest: () => {
          let tries = 80;
          for (let i = 0; i < N && tries; i++) {
            if (!moves(i) || !free(i) || !ins[i].length) continue;
            for (let j = i + 1; j < N && tries; j++) {
              if (!moves(j) || !free(j) || nodes[j].op !== nodes[i].op || needs(j, i)) continue;
              if (!ins[i].some((a, x) => { const b = ins[j][x]; return (a === b && !steady[a]) || (mate[a] === b && b >= 0); })) continue;
              tries--; if (attempt([[i, j]])) break;
            }
          }
        },
      };
      for (const o of order) kinds[o]();
      return { ...best, pairs: mate.reduce((n, m, i) => n + (m > i), 0) };
    };
    const found = [['alike', 'heavy', 'next', 'rest'], ['heavy', 'alike', 'next', 'rest'], ['next', 'heavy', 'alike', 'rest']].map(search).sort((a, b) => a.cost - b.cost)[0];
    return { ...found, steady, used, roots };
  }
  const known = new WeakMap();       // program -> its sizes, and the plans made so far
  V.planSmall = (prog, s) => {
    if (!known.has(prog)) known.set(prog, { size: V.likelySizes(prog), plans: new Map() });
    const { size, plans } = known.get(prog); if (plans.has(s)) return plans.get(s);
    const p = playRound(s, size), q = p && p.lists.length ? pairUp(p) : null, plan = q && q.roots.length ? { ...p, ...q } : null;
    plans.set(s, plan); return plan;
  };
})(globalThis.Sprout = globalThis.Sprout || {});
