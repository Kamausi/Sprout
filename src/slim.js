// Makes a finished WebAssembly function shorter, and it still does the same. `wasm.js` writes a variable for everything it works out, and moves values in and
// out of them that nobody looks at again. V8 sees through that, but it all has to be sent and read. So here
//   - what's put into a variable and taken out at once stays where it is, if nobody needs it later;
//   - what nobody needs isn't worked out: when a program reads one number of a struct in a list, the others needn't be looked up;
//   - variables that are never needed at the same time share one place, and so do two that hold the same (`let b = a`, as long as neither changes);
//   - `if x { leave }` becomes one instruction, and a block that nothing leaves isn't one.
//
// slim(code, params): `code` is a function's own part of a module: its variables, then its instructions. A call may stand there as a number below 0, and the type
// of a block is always one number: from 2^20 on where it hands on more than one value (see `callTo` in wasm.js). `params`: the types of its parameters. What it doesn't understand comes back as it was.
(function (V) {
  'use strict';
  const BLOCK = 0x02, LOOP = 0x03, IF = 0x04, ELSE = 0x05, END = 0x0b, BR = 0x0c, BR_IF = 0x0d, BR_TABLE = 0x0e, RETURN = 0x0f, CALL = 0x10, DROP = 0x1a, GET = 0x20, SET = 0x21, TEE = 0x22, MOST = 6000;
  const uleb = (out, n) => { while (n > 127) { out.push((n & 127) | 128); n >>>= 7; } out.push(n); };

  // What an instruction takes from the stack and puts there: 4 * how many it takes + how many it puts, and 16 more if it does nothing else, so that it can be left out if nobody
  // needs what comes out. -1: this doesn't know. (An address that's looked at was found to be there before, and so was an int that's divided by. Numbers that a program divides
  // or cuts off can still stop it, except for the address of a text: that's kept as a float in a list.)
  const ONLY = 16, UNARY = 4 + 1 + ONLY, BINARY = 8 + 1 + ONLY, does = new Int8Array(256).fill(-1);
  does[1] = 0; does[DROP] = 4; does[0x1b] = does[0x1c] = 12 + 1 + ONLY; does[0x23] = 1 + ONLY; does[0x24] = 4; for (let o = 0x28; o <= 0x35; o++) does[o] = UNARY; for (let o = 0x36; o <= 0x3e; o++) does[o] = 8; does[0x3f] = 1 + ONLY; does[0x40] = 4 + 1; for (let o = 0x41; o <= 0x44; o++) does[o] = 1 + ONLY;
  for (let o = 0x45; o <= 0xc4; o++) does[o] = o === 0x45 || o === 0x50 || (o >= 0x67 && o <= 0x69) || (o >= 0x79 && o <= 0x7b) || (o >= 0x8b && o <= 0x91) || (o >= 0x99 && o <= 0x9f) || o >= 0xa7 ? UNARY : BINARY;
  for (const o of [0x6d, 0x6e, 0x6f, 0x70, 0x7f, 0x80, 0x81, 0x82]) does[o] = 8 + 1; for (const o of [0xa8, 0xa9, 0xaa, 0xab, 0xae, 0xaf, 0xb0, 0xb1]) does[o] = 4 + 1; does[0xd0] = 1 + ONLY; does[0xd1] = UNARY;
  const wide = (k) => (k <= 10 || k === 92 || k === 93 || (k >= 15 && k <= 20) ? UNARY : k === 11 ? 8 : k === 12 ? 1 + ONLY : k === 13 || k === 14 ? BINARY : k >= 21 && k <= 34 ? (k === 23 || k === 26 || (k >= 28 && !(k & 1)) ? BINARY : UNARY) : -1);

  // The instructions: where each one starts, which one it is, and its number (a variable, or how many blocks a branch leaves). null: there's one in there that this doesn't know
  function read(code) {
    let p = 0; const num = () => { let r = 0, m = 1, b; do { b = code[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; }, skip = () => { while (code[p++] & 128); };
    const locals = []; for (let g = num(); g > 0; g--) { const many = num(), type = code[p++]; for (let k = 0; k < many; k++) locals.push(type); }
    const at = [], op = [], arg = [], effect = [], tables = new Map();
    while (p < code.length) {
      at.push(p); const o = code[p++]; let a = 0; if (o < 0) { op.push(CALL); arg.push(0); effect.push(-1); continue; } let e = does[o];
      if (o >= GET && o <= TEE) a = num();
      else if (o === BLOCK || o === LOOP || o === IF) p++;
      else if (o === BR || o === BR_IF) a = num();
      else if (o === 0x41 || o === 0x42 || o === 0x23 || o === 0x24 || o === CALL) skip();
      else if (o === 0x44) p += 8; else if (o === 0x43) p += 4;
      else if (o >= 0x28 && o <= 0x3e) { skip(); skip(); } else if (o === 0x3f || o === 0x40 || o === 0xd0) p++;
      else if (o === BR_TABLE) { const l = []; for (let n = num() + 1; n > 0; n--) l.push(num()); tables.set(at.length - 1, l); }
      else if (o === 0x1c) { const n = num(); p += n; }
      else if (o === 0xfc) { const k = num(); if (k === 10) p += 2; else if (k === 11) p += 1; else if (k > 7) return null; e = k > 7 ? 12 : UNARY; }
      else if (o === 0xfd) { const k = num(); e = wide(k); if (k <= 11 || k === 92 || k === 93) { skip(); skip(); } else if (k === 12 || k === 13) p += 16; else if (k >= 21 && k <= 34) p++; else if (k >= 84 && k <= 91) { skip(); skip(); p++; } }
      else if (!(o <= 1 || o === ELSE || o === END || o === RETURN || o === DROP || o === 0x1b || (o >= 0x45 && o <= 0xc4) || o === 0xd1)) return null;
      if (o === 0xab && op[op.length - 1] === 0x2b) e = UNARY; op.push(o); arg.push(a); effect.push(e);
    }
    at.push(p); return { locals, at, op, arg, effect, tables };
  }

  function slim(code, params) {
    const r = read(code); if (!r) return code; const { locals, at, op, arg, effect, tables } = r, types = [...params, ...locals], P = params.length, L = types.length, n = op.length; if (L > MOST) return code;
    // Where branches go. `last` instructions are no ordinary ones: a stretch of code ends there. to[i]: the block (its first instruction) that a branch at i leaves, -1 for the whole function
    const end = new Int32Array(n).fill(-1), other = new Int32Array(n).fill(-1), opens = new Int32Array(n).fill(-1), to = new Int32Array(n).fill(-1), aims = new Map(), open = [], label = (d) => (d < open.length ? open[open.length - 1 - d] : -1);
    for (let i = 0; i < n; i++) {
      const o = op[i]; if (o === BLOCK || o === LOOP || o === IF) open.push(i); else if (o === ELSE) { other[open[open.length - 1]] = i; opens[i] = open[open.length - 1]; } else if (o === END) { const b = open.length ? open.pop() : -1; opens[i] = b; if (b >= 0) end[b] = i; }
      else if (o === BR || o === BR_IF) to[i] = label(arg[i]); else if (o === BR_TABLE) aims.set(i, tables.get(i).map(label));
    }
    // The stretches, and what each needs from before it
    const starts = [0], of = new Int32Array(n + 1); for (let i = 0; i < n; i++) { of[i] = starts.length - 1; const o = op[i]; if ((o <= 0x0f && o !== 1) && i + 1 < n) starts.push(i + 1); } const B = starts.length, W = (L + 31) >> 5; starts.push(n);
    const goes = (b) => (b < 0 ? -1 : op[b] === LOOP ? of[b + 1] : end[b] + 1 < n ? of[end[b] + 1] : -1), next = [];
    for (let b = 0; b < B; b++) {
      const i = starts[b + 1] - 1, o = op[i], then = b + 1 < B ? b + 1 : -1;
      next.push(o === BR ? [goes(to[i])] : o === BR_IF ? [goes(to[i]), then] : o === BR_TABLE ? aims.get(i).map(goes) : o === 0 || o === RETURN ? [] : o === IF ? [then, other[i] >= 0 ? of[other[i] + 1] : goes(i)] : o === ELSE ? [goes(opens[i])] : [then]);
    }
    const need = new Uint32Array(B * W), makes = new Uint32Array(B * W), live = new Uint32Array(B * W), now = new Uint32Array(W);
    for (let b = 0; b < B; b++) for (let i = starts[b]; i < starts[b + 1]; i++) { const o = op[i]; if (o < GET || o > TEE) continue; const w = b * W + (arg[i] >> 5), m = 1 << (arg[i] & 31); if (o === GET) { if (!(makes[w] & m)) need[w] |= m; } else makes[w] |= m; }
    for (let more = true; more;) {
      more = false;
      for (let b = B - 1; b >= 0; b--) {
        now.fill(0); for (const s of next[b]) if (s >= 0) for (let w = 0; w < W; w++) now[w] |= live[s * W + w];
        for (let w = 0; w < W; w++) { const v = (need[b * W + w] | (now[w] & ~makes[b * W + w])) >>> 0; if (v !== live[b * W + w]) { live[b * W + w] = v; more = true; } }
      }
    }
    // Which are needed while another gets a value: those can't share a place. Backwards, and on the way: what nobody needs. gone[i]: 1 leave it out, or what it becomes;
    // drops[i]: how many values it only takes away then. stack: for what's there right now, from the top (the last one) down: 0, or 1 + who takes it away without looking at it.
    // What's further down than that is needed. follow[i]: which instruction comes next, of those that stay
    const apart = new Uint32Array(L * W), gone = new Uint8Array(n), drops = new Uint8Array(n), again = new Uint8Array(n), follow = new Int32Array(n), stack = [], same = [], uses = new Uint32Array(L), has = (x) => (now[x >> 5] >>> (x & 31)) & 1, put = (x) => { now[x >> 5] |= 1 << (x & 31); }, take = (x) => { now[x >> 5] &= ~(1 << (x & 31)); };
    const without = (x, y) => { for (let w = 0; w < W; w++) apart[x * W + w] |= now[w]; if (y >= 0 && !((was >>> 0) & 1)) apart[x * W + (y >> 5)] &= ~(1 << (y & 31)); }; let was = 0;
    for (let b = B - 1; b >= 0; b--) {
      now.fill(0); for (const s of next[b]) if (s >= 0) for (let w = 0; w < W; w++) now[w] |= live[s * W + w]; stack.length = 0; let then = -1;
      for (let i = starts[b + 1] - 1; i >= starts[b]; i--) {
        while (then >= 0 && gone[then] === 1 && !drops[then]) then = follow[then]; follow[i] = then;
        const o = op[i], x = arg[i];
        if (o < GET || o > TEE) {
          const e = effect[i], whose = e & 3 && stack.length ? stack.pop() : 0;
          if (o === DROP) { gone[i] = drops[i] = 1; stack.push(i + 1); } else if (e < 0) stack.length = 0;
          else if (whose && e & ONLY) { gone[i] = 1; drops[whose - 1]--; drops[i] = (e >> 2) & 3; for (let k = drops[i]; k > 0; k--) stack.push(i + 1); }
          else for (let k = (e >> 2) & 3; k > 0; k--) stack.push(0);
          then = i; continue;
        }
        const whose = o !== SET && stack.length ? stack.pop() : 0;
        if (o === GET) { then = i; if (whose) { gone[i] = 1; drops[whose - 1]--; } else { again[i] = has(x); put(x); } continue; }
        if (!has(x)) { gone[i] = 1; if (o === TEE) stack.push(whose); else { drops[i] = 1; stack.push(i + 1); } then = i; continue; }
        const kind = whose ? SET : o; if (whose) { gone[i] = SET; drops[whose - 1]--; while (then >= 0 && gone[then] === 1 && !drops[then]) then = follow[then]; } stack.push(0);
        const before = op[i - 1] === GET ? arg[i - 1] : -1, after = then >= 0 && op[then] === GET && arg[then] === x;      // (a stretch neither ends with a GET nor with a SET, except the last one)
        if (kind === SET && after && !again[then]) { gone[i] = gone[then] = 1; take(x); continue; }
        take(x); was = before >= 0 ? (apart[x * W + (before >> 5)] >>> (before & 31)) & 1 : 0; without(x, before); if (before >= 0 && before !== x) same.push([x, before]);
        if (kind === SET && after) { gone[i] = TEE; gone[then] = 1; } then = i;
      }
    }
    for (let x = 0; x < L; x++) for (let w = 0; w < W; w++) for (let m = apart[x * W + w]; m; m &= m - 1) { const y = w * 32 + 31 - Math.clz32(m & -m); if (y !== x) apart[y * W + (x >> 5)] |= 1 << (x & 31); }
    for (let i = 0; i < n; i++) if (op[i] >= GET && op[i] <= TEE && gone[i] !== 1) uses[arg[i]]++;
    // A place for each: one that a variable has that it's a copy of, or else the first one that's free. A parameter has its own. What's looked at before anything was put
    // into it is 0, so it can't be in the place of a parameter
    const place = new Int32Array(L).fill(-1), kinds = [...params], used = params.map((_, x) => uses[x]), order = [], met = new Uint8Array(L), pals = new Map();
    for (let x = 0; x < P; x++) place[x] = x; for (const [x, y] of same) if (types[x] === types[y]) for (const [a, b] of [[x, y], [y, x]]) { if (!pals.has(a)) pals.set(a, []); pals.get(a).push(b); }
    for (let i = 0; i < n; i++) if (op[i] >= GET && op[i] <= TEE) { const x = arg[i]; if (x >= P && uses[x] && !met[x]) { met[x] = 1; order.push(x); } }
    let taken = new Int32Array(64).fill(-1); const free = (c, x) => kinds[c] === types[x] && taken[c] !== x;
    for (const x of order) {
      if (kinds.length >= taken.length) { const t = new Int32Array(2 * kinds.length + 1).fill(-1); t.set(taken); taken = t; }
      for (let w = 0; w < W; w++) for (let m = apart[x * W + w]; m; m &= m - 1) { const c = place[w * 32 + 31 - Math.clz32(m & -m)]; if (c >= 0) taken[c] = x; }
      if ((live[x >> 5] >>> (x & 31)) & 1) for (let c = 0; c < P; c++) taken[c] = x;
      let c = -1; for (const y of pals.get(x) || []) if (place[y] >= 0 && free(place[y], x)) { c = place[y]; break; } for (let k = 0; c < 0 && k < kinds.length; k++) if (free(k, x)) c = k;
      if (c < 0) { c = kinds.length; kinds.push(types[x]); used.push(0); } place[x] = c; used[c] += uses[x];
    }
    // The places that are used most come first, those of a type together
    const kept = kinds.map((t, c) => c).slice(P), total = new Map(); for (const c of kept) total.set(kinds[c], (total.get(kinds[c]) || 0) + used[c]);
    kept.sort((a, b) => (kinds[a] !== kinds[b] ? total.get(kinds[b]) - total.get(kinds[a]) || kinds[a] - kinds[b] : used[b] - used[a] || a - b)); const number = new Int32Array(kinds.length); for (let c = 0; c < P; c++) number[c] = c; kept.forEach((c, k) => { number[c] = P + k; });
    // Which blocks does anything leave? And `if x { leave }`
    const left = new Uint8Array(n), short = new Uint8Array(n); for (let i = 0; i < n; i++) if (to[i] >= 0) left[to[i]] = 1; for (const l of aims.values()) for (const b of l) if (b >= 0) left[b] = 1;
    for (let i = 0; i + 2 < n; i++) if (op[i] === IF && op[i + 1] === BR && op[i + 2] === END && to[i + 1] !== i) short[i] = 1;
    const out = [], groups = []; for (const c of kept) { const g = groups[groups.length - 1]; if (g && g[1] === kinds[c]) g[0]++; else groups.push([1, kinds[c]]); } uleb(out, groups.length); for (const [k, t] of groups) { uleb(out, k); out.push(t); }
    const around = []; let last = 0, from = 0, whose = -1;      // last, whose: what was written just now, if that's GET or SET, and of which place; from: where that starts
    const depth = (b) => { if (b < 0) return around.length; for (let k = around.length - 1; k >= 0; k--) if (around[k] === b) return around.length - 1 - k; throw new Error('internal: a branch to nowhere'); };
    const write = (o, x) => { from = out.length; out.push(o); uleb(out, x); last = o; whose = x; };
    for (let i = 0; i < n; i++) {
      const o = op[i]; if (gone[i] === 1) { for (let k = drops[i]; k > 0; k--) { out.push(DROP); last = 0; } continue; }
      if (o >= GET && o <= TEE) {
        const x = number[place[arg[i]]], w = gone[i] || o;
        if (w === GET && last === SET && whose === x) { if (again[i]) { out[from] = TEE; last = TEE; } else { out.length = from; last = 0; } } else if (w === SET && last === GET && whose === x) { out.length = from; last = 0; } else if (w === TEE && last === GET && whose === x) continue; else write(w, x);
        continue;
      }
      last = 0;
      if (short[i]) { out.push(BR_IF); uleb(out, depth(to[i + 1])); i += 2; continue; }
      if (o === BLOCK || o === LOOP) { if (!left[i]) continue; around.push(i); } else if (o === IF) around.push(i); else if (o === END && opens[i] >= 0) { if (op[opens[i]] !== IF && !left[opens[i]]) continue; around.pop(); }
      if (o === BR || o === BR_IF) { out.push(o); uleb(out, depth(to[i])); } else if (o === BR_TABLE) { const l = aims.get(i); out.push(o); uleb(out, l.length - 1); for (const b of l) uleb(out, depth(b)); }
      else for (let p = at[i]; p < at[i + 1]; p++) out.push(code[p]);
    }
    return out;
  }
  V.slim = slim;
})(globalThis.Sprout = globalThis.Sprout || {});
