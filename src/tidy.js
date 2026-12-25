// Cleaning up while a loop goes on in WebAssembly. Memory there is only ever taken from the end (see text.js). A round that puts no
// address anywhere gives back what it took (`roundBack` in wasm.js), but `tree = insert(tree, x)` or `row = next(row)` leaves what the
// variable stood for before behind, round after round. So when such a loop has taken enough, everything its variables still lead to is
// copied to the end of memory, piece by piece, and then all of it moves back to where the loop's memory begins: BASE. What was there
// before the loop stays where it is, and isn't looked at. That's right as long as nothing from before the loop got an address meanwhile
// (KEEP knows: see `roundBack`). If something did, all there is now stays, and BASE moves up to what comes from now on.
//
// Pieces can lead to each other in any way, in circles too, so each says where it went once it has moved:
//   text   { where, MOVED }          its letters go along, unless they lie in a block or in another text
//   block  { 0, where }              only the letters in use: a text that grows on gets a new block when it needs the room
//   list   { length, -1, where }     with its elements right behind it, and no room to spare
//   bytes  { length, -1, where }     a slice, too: those it belongs to move first
//   box    { where + 1 }             an enum that can hold itself. The first thing in one is never such a number (see `boxCase` in wasm.js)
// What has moved but still leads to where things were is in a chain, one for each sort of piece, that goes through the places they left.
(function (V) {
  'use strict';
  const letters = (n) => (n < 26 ? '' : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + n % 26), CHAIN = (i) => 'CHAIN' + letters(i);
  const FIRST = (chains) => `
fn tidycopy(to, from, size) {
  if size > 128 { copy(to, from, size); return }
  let i = 0; while i < size { i64[to + i] = i64[from + i]; i += 8 }
}
// Is there room for \`size\` bytes after what's there, and for all of the loop's memory once more?
fn tidyroom(size) -> i32 {
  let end = HEAP + size + DELTA + 64, have = pages() << 16
  if end < HEAP || have == 0 { return 0 }
  if end > have && more((end - have >> 16) + 1) == NOWHERE { return 0 }
  return 1
}
// Can everything from \`base\` on that's still needed move? If not, all of it stays, and what comes next begins here
fn tidyfrom(base) -> i32 {
  DELTA = HEAP - base
  if KEEP < base || tidyroom(0) == 0 { return HEAP }
  BASE = base; ${chains.map((c) => `${c} = 0`).join('; ')}
  return base
}
// How far memory may grow before the next time: as far as what there is now has taken, so that it costs no more than making it did
fn tidynext(base) -> i32 {
  let n = HEAP - base, l = HEAP + (n > LEAST ? n : LEAST)
  if LEAST == 0 { return HEAP }
  return l < HEAP ? NOWHERE : l
}
`;
  // A stretch of another text leads to its letters, somewhere in the middle of what that text or its block was. Many of them can lead to
  // the same letters. So what moves is every 256 bytes that one of them has letters in, once.
  const TEXT = (i) => `
fn move${i}(p) -> i32 {
  if p < BASE { return p }
  let n = u32[p], h = u32[p, 4], q = HEAP
  if h == MOVED { return n }
  if h >=s 0 {
    let size = 2 * n + 15 & -8
    tidycopy(q, p, size); HEAP = q + size
  } else {
    i64[q] = i64[p]; i64[q, 8] = i64[p, 8]; HEAP = q + 16
    if h == NOTE { u32[p, 8] = ${CHAIN(i)}; ${CHAIN(i)} = p }
    if h == READ { u32[q, 8] = moveblock(u32[p, 8]) }
    if h == PART && u32[p, 8] >= BASE { u32[p, 12] = PARTS; PARTS = p }
  }
  u32[p] = q - DELTA; u32[p, 4] = MOVED
  return q - DELTA
}
fn moveblock(b) -> i32 {
  if b < BASE { return b }
  if u32[b - 8] != MAGIC { return u32[b - 4] }
  let q = HEAP, size = 2 * u32[b] + 23 & -8
  tidycopy(q, b - 8, size); u32[q, 12] = size - 16 >> 1; HEAP = q + size
  u32[b - 8] = 0; u32[b - 4] = q + 8 - DELTA
  return q + 8 - DELTA
}
fn moveparts() {
  let n = (DELTA >> 6) + 8, to = HEAP, table = to + DELTA + 512
  if tidyroom(n + 512) == 0 { bail(); trap }
  fill(table, 0, n)                     // for each 256 bytes: how many begin there, less those that ended before
  let p = PARTS
  while p != 0 {
    let at = u32[p, 8] - BASE, first = table + (at >> 8) * 4, last = table + (at + 2 * u32[u32[p] + DELTA] + 7 >> 8) * 4
    u32[first] = u32[first] + 1; u32[last, 4] = u32[last, 4] - 1; p = u32[p, 12]
  }
  let from = BASE, some = 0, k = table
  while k < table + n {                 // and then: where they are now
    some += u32[k]
    if some != 0 { copy(to, from, 256); u32[k] = to; to += 256 }
    from += 256; k += 4
  }
  HEAP = to; p = PARTS
  while p != 0 { let at = u32[p, 8] - BASE; u32[u32[p] + DELTA, 8] = u32[table + (at >> 8) * 4] + (at & 255) - DELTA; p = u32[p, 12] }
}
`;
  const LIST = (i, s) => `
fn move${i}(p) -> i32 {
  if p < BASE { return p }
  if u32[p, 4] == NOWHERE { return u32[p, 8] }
  let q = HEAP, n = u32[p], size = n * ${s.stride} + 7 & -8
  u32[q] = n; u32[q, 4] = n; u32[q, 8] = q + 16 - DELTA; u32[q, 12] = 0
  tidycopy(q + 16, u32[p, 8], size); HEAP = q + 16 + size
  u32[p, 4] = NOWHERE; u32[p, 8] = q - DELTA${s.parts.length ? `; u32[p, 12] = ${CHAIN(i)}; ${CHAIN(i)} = p` : ''}
  return q - DELTA
}
`;
  const BYTES = (i) => `
fn move${i}(p) -> i32 {
  if p < BASE { return p }
  let of = u32[p, 4], q = 0
  if of == NOWHERE { return u32[p, 8] }
  if of == p {
    let size = u32[p] + 23 & -8
    q = HEAP; tidycopy(q, p, size); HEAP = q + size
    u32[q, 4] = q - DELTA; u32[q, 8] = q + 16 - DELTA
  } else {
    let to = move${i}(of)
    q = HEAP; HEAP = q + 16
    u32[q] = u32[p]; u32[q, 4] = to; u32[q, 8] = u32[p, 8] - of + to
  }
  u32[q, 12] = 0; u32[p, 4] = NOWHERE; u32[p, 8] = q - DELTA
  return q - DELTA
}
`;
  const BOX = (i, s) => {
    const full = s.cases.map((c, k) => ({ ...c, k })).filter((c) => c.size), deep = full.filter((c) => c.parts.length), chain = `u32[p, 4] = ${CHAIN(i)}; ${CHAIN(i)} = p`;
    const size = full.slice(1).reduce((e, c) => `f == ${c.k} ? ${c.size} : (${e})`, String(full[0].size));
    return `
fn move${i}(p) -> i32 {
  if p < BASE { return p }
  let f = u32[p], q = HEAP
  if (f & 1) != 0 && f > 65535 { return f - 1 }
  let size = ${size}
  tidycopy(q, p, size); HEAP = q + size
  ${deep.length === full.length ? chain : deep.length ? `if ${deep.map((c) => `f == ${c.k}`).join(' || ')} { ${chain} }` : ''}
  u32[p] = q - DELTA + 1
  return q - DELTA
}
`;
  };
  const deep = (s) => s.k === 'str' || (s.k !== 'bytes' && (s.k === 'arr' ? s.parts : s.cases.flatMap((c) => c.parts)).length > 0);
  // Puts right what the pieces in this chain lead to
  const FOLLOW = (i, s) => {
    const c = CHAIN(i), part = ({ off, sort }) => `u32[q, ${off}] = move${sort}(u32[q, ${off}])`;
    if (s.k === 'str') return `    while ${c} != 0 { let p = ${c}, q = u32[p] + DELTA; ${c} = u32[p, 8]; ${[8, 12].map((off) => part({ off, sort: i })).join('; ')} }`;
    if (s.k === 'arr') return `    while ${c} != 0 {
      let p = ${c}, q = u32[p, 8] + DELTA + 16, end = q + u32[q - 16] * ${s.stride}; ${c} = u32[p, 12]
      while q < end { ${s.parts.map(({ off, sort }) => `f64[q, ${off}] = float(move${sort}(addr(f64[q, ${off}])))`).join('; ')}; q += ${s.stride} }
    }`;
    const cases = s.cases.map((x, k) => ({ ...x, k })).filter((x) => x.parts.length);
    return `    while ${c} != 0 {
      let p = ${c}, q = u32[p] - 1 + DELTA, f = u32[q]; ${c} = u32[p, 4]
      ${cases.map((x) => (s.several ? `if f == ${x.k} { ${x.parts.map(part).join('; ')} }` : x.parts.map(part).join('; '))).join('\n      ')}
    }`;
  };
  // sorts: what the addresses can lead to. { k: 'str' }, { k: 'arr', stride, parts }, { k: 'bytes' } or { k: 'box', cases: [{ size, parts }], several };
  // parts: where there are addresses in a piece, and to which sort. root: a variable can lead to one.
  // Returns the functions' source, and the names of the variables they share.
  V.tidySource = (sorts) => {
    const chained = sorts.map((s, i) => ({ s, i })).filter(({ s }) => deep(s)), chains = chained.map(({ i }) => CHAIN(i)), texts = sorts.some((s) => s.k === 'str'), shared = [...chains, ...(texts ? ['PARTS'] : [])];
    const source = FIRST(shared) + sorts.map((s, i) => (s.k === 'str' ? TEXT(i) : s.k === 'arr' ? LIST(i, s) : s.k === 'bytes' ? BYTES(i) : BOX(i, s))).join('') + `
fn tidymove(p, sort) -> i32 {
${sorts.flatMap((s, i) => (s.root ? [`  if sort == ${i} { return move${i}(p) }`] : [])).join('\n')}
  return p
}
// When all variables have been moved: what these lead to, and what that leads to, and then back to the beginning with it
fn tidydone() {
${chains.length ? `  while (${chains.join(' | ')}) != 0 {\n${chained.map(({ s, i }) => FOLLOW(i, s)).join('\n')}\n  }` : ''}
${texts ? '  if PARTS != 0 { moveparts() }' : ''}
  let from = BASE + DELTA, n = HEAP - from
  copy(BASE, from, n); HEAP = BASE + n
}
`;
    return { source, shared: ['BASE', 'DELTA', ...shared] };
  };
  // Names for numbers in it. The first ones are what stands in a text's second place: see text.js
  V.tidyNumbers = (least) => ({ NOTE: -1, READ: -2, PART: -3, MOVED: -4, NOWHERE: -1, MAGIC: V.wasmText.MAGIC[0], LEAST: least });
  V.TIDY_LEAST = 2 ** 24;      // a loop takes at least so many bytes before it's worth it. 0: after every round that takes some (for testing)
})(globalThis.Sprout = globalThis.Sprout || {});
