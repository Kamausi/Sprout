// Text, and maps with text for keys, in WebAssembly memory: the functions compiled code calls to work on
// them. wasm.js says which functions keep their text here; the others hold JavaScript strings.
//
//   text   { length, hash, letters }: two bytes a letter (the units JavaScript counts in), at an address that
//          is a multiple of 8. The hash is 0 until someone needs it. Text never changes, so it can be shared.
//          The hash takes in one letter after another, h = (h + letter) * MUL, so that of a text and a bit more goes
//          on from that of the text.
//   long   from JOIN letters on, joining makes a note of the two halves: { length, -1, left, right }. Reading it
//          writes the letters out once, into a block, and turns it into { length, -2, block, hash }. A long part
//          of a text is { length, -3, 8 before its first letter, hash }.
//   block  { MAGIC, letters in use, room, letters }: `block` is the address of the second one, so the letters are 8
//          after it, as in a text. When the left half of a note ends where the letters in use do, the right half
//          goes right behind it, if there's room: a text that grows is never copied to look at it, and the shorter
//          ones it grew from keep theirs. No text in a block may be longer than what's in use there: a failure only
//          sets that back if every text past it was made since the `try` began, so `full` in wasm.js, which can record
//          a whole stretch of memory, leaves one with a block in it alone (MAGIC is how it knows).
//   map    { live, used, room, walks, table, entries }: entries { key, hash, value } in the order they were
//          added, and a table of 2 * room entry numbers (from 1) to find them by hash. A removed entry has key 0
//          and stays until the entries move. walks: `for k in m` loops going on; entries don't close up under one.
//
// Memory is only ever taken from the end. A round of a loop gives back what it took if no address was stored
// in anything older meanwhile: G_KEEP is the oldest place that got one (see `giveBack` in wasm.js).
(function (V) {
  const F64 = 0x7c, I32 = 0x7f, I64 = 0x7e, EMPTY = 0x40;
  const JOIN = 256, LONGEST = 2 ** 29 - 24, SPARE = 2 ** 24;   // (JavaScript allows no longer text.) SPARE: the most room a block gets for letters to come
  const MAGIC = [0x6B1D5C3A, 0x5EED7E47];
  const SEED = 0x2F0B4C47, MUL = 0x5BD1E995 | 0, POW = [MUL]; for (let i = 0; i < 3; i++) POW.unshift(Math.imul(POW[0], MUL));   // MUL^4, MUL^3, MUL^2, MUL
  const SHORT = 16;   // up to so many letters are copied and compared without a loop: what guessing its end wrong costs is more than the rest
  const TYPES = {
    tnew: [[I32], [I32]], tflat: [[I32], [I32]], tfill: [[I32, I32], []], tput: [[I32, I32], [I32]], tint: [[I32, I64], [I32]], tend: [[I32, I32], [I32]],
    tcat: [[I32, I32], [I32]], tcati: [[I32, I64], [I32]], tfromi: [[I64], [I32]], teq: [[I32, I32], [I32]], tcmp: [[I32, I32], [I32]],
    tunit: [[I32, I64], [I32]], tone: [[I32], [I32]], tslice: [[I32, I64, I64], [I32]], tat: [[I32, I32, I32], [I32]], tstarts: [[I32, I32], [I32]], tends: [[I32, I32], [I32]],
    tfind: [[I32, I32], [I64]], tcode: [[I32], [I64]], tchar: [[I64], [I32]], tnext: [[I32, I32, I32], [I32]], thash: [[I32], [I32]], thashon: [[I32, I32, I32], [I32]], ttrim: [[I32], [I32]], tspace: [[I32], [I32]],
    note: [[I32], []], mnew: [[], [I32]], mfind: [[I32, I32], [I32]], madd: [[I32, I32], [I32]], mroom: [[I32], []], mdel: [[I32, I32], []], mlist: [[I32, I32], [I32]],
  };
  // The longer functions, in the small language of low.js. Letters are looked at four at a time, as one number of 64 bits: what
  // `(x - 0x1000100010001) & ~x & 0x8000800080008000` leaves says which of the four is 0, right up to the first one that is.
  const NONE = -(2n ** 63n), ASK = NONE + 1n;      // what ttoint gives for a text that isn't a whole number, and for one that JavaScript has to look at
  const LONGER = String.raw`
// Where the letters of \`by\` (8 before the first of them; there are \`few\`) come next, from \`at\` on: or the end
fn tseek(at, end, by, few) -> i32 {
  let one = wide(u16[by, 8]) * 0x1000100010001
  while at < end {
    let x = i64[at] ^ one, z = (x - 0x1000100010001) & ~x & 0x8000800080008000
    if z == 0 { at += 8; continue }
    at += low(ctz(z) >> 3) & 6
    if at + 2 * few > end { return end }
    if few == 1 || tat(at, by, 2 * few) { return at }
    at += 2
  }
  return end
}
// How often they come
fn tcount(at, end, by, few) -> i32 {
  let n = 0
  if few != 1 { while 1 { at = tseek(at, end, by, few); if at == end { return n }; n += 1; at += 2 * few } }
  let one = wide(u16[by, 8]) * 0x1000100010001
  while at < end {
    let x = i64[at] ^ one, z = ~((x & 0x7fff7fff7fff7fff) + 0x7fff7fff7fff7fff | x) & 0x8000800080008000      // (this one is right for all four)
    if end - at < 8 { z = z & (1 << wide(8 * (end - at))) - 1 }
    n += low(ones(z)); at += 8
  }
  return n
}
// Copies n bytes, and up to 7 more. Where they end
fn tcopy(to, from, n) -> i32 {
  let end = to + n
  if n > 256 { copy(to, from, n); return end }
  while to < end { i64[to] = i64[from]; to += 8; from += 8 }
  return end
}
// Writes the letters of a text, and up to 32 bytes more. Where they end
fn tadd(to, t) -> i32 {
  let n = 2 * u32[t]
  if u32[t, 4] <s 0 { tfill(t, to); return to + n }
  i64[to] = i64[t, 8]; i64[to, 8] = i64[t, 16]; i64[to, 16] = i64[t, 24]; i64[to, 24] = i64[t, 32]
  if n > 32 { return tcopy(to + 32, t + 40, n - 32) }
  return to + n
}
fn tsplit(t, sep) -> i32 {
  let few = u32[sep], n = u32[t], at = tflat(t) + 8, end = at + 2 * n
  if n > 0x4000000 { bail(); trap }
  if few == 0 {               // every letter on its own
    let list = newarr(n, 8), to = u32[list, 8], p = alloc(16 * n)
    while at < end { f64[to] = float(p); i64[p] = 1; i64[p, 8] = wide(u16[at]); to += 8; p += 16; at += 2 }
    return list
  }
  let by = tflat(sep), parts = tcount(at, end, by, few) + 1, list = newarr(parts, 8), to = u32[list, 8]
  let p = alloc(16 * parts + 2 * n + 40)               // enough, wherever it's cut
  while 1 {
    let stop = tseek(at, end, by, few), m = stop - at >> 1
    f64[to] = float(p); to += 8
    if m >= JOIN { u32[p] = m; u32[p, 4] = -3; u32[p, 8] = at - 8; u32[p, 12] = 0; p += 16 } else {
      i64[p] = wide(m); i64[p, 8] = i64[at]; i64[p, 16] = i64[at, 8]; i64[p, 24] = i64[at, 16]; i64[p, 32] = i64[at, 24]
      if m > SHORT { tcopy(p + 40, at + 32, 2 * m - 32) }
      p += 2 * m + 15 & -8
    }
    if stop == end { break }
    at = stop + 2 * few
  }
  HEAP = p
  return list
}
fn tjoin(list, sep) -> i32 {
  let n = u32[list], p = u32[list, 8], end = p + 8 * n, few = u32[sep], by = tflat(sep)
  if n == 0 { return tnew(0) }
  let all = wide(few) * wide(n - 1), q = p
  while q < end { all += wide(u32[addr(f64[q])]); q += 8 }
  if all > LONGEST { bail(); trap }
  let t = alloc(2 * low(all) + 48), to = t + 8
  while 1 {
    to = tadd(to, addr(f64[p])); p += 8
    if p == end { break }
    if few == 1 { u16[to] = u16[by, 8]; to += 2 } else { to = tadd(to, sep) }
  }
  return tend(t, to)
}
// Every \`a\` in it becomes a \`b\`. (0 if a is empty: that's for JavaScript.)
fn treplace(t, a, b) -> i32 {
  let few = u32[a], n = u32[t], m = u32[b]
  if few == 0 { return 0 }
  let at = tflat(t) + 8, end = at + 2 * n, by = tflat(a), put = tflat(b) + 8, times = tcount(at, end, by, few)
  if times == 0 { return t }
  let all = wide(n) + wide(times) * wide(m) - wide(times) * wide(few)
  if all > LONGEST { bail(); trap }
  let r = alloc(2 * low(all) + 24), to = r + 8
  while 1 {
    let stop = tseek(at, end, by, few)
    to = tcopy(to, at, stop - at)
    if stop == end { break }
    to = tcopy(to, put, 2 * m); at = stop + 2 * few
  }
  return tend(r, to)
}
fn trepeat(t, n: i64) -> i32 {
  let had = 2 * u32[t]
  if n <=s 0 || had == 0 { return tnew(0) }
  if n == 1 { return t }
  if n > LONGEST || n * wide(had >> 1) > LONGEST { bail(); trap }
  let from = tflat(t) + 8, all = low(n) * had, r = alloc(all + 24), to = r + 8, end = to + all
  if had == 2 { let x = wide(u16[from]) * 0x1000100010001; while to < end { i64[to] = x; to += 8 } } else {
    to = tcopy(to, from, had)
    while to < end { let k = end - to < had ? end - to : had; copy(to, r + 8, k); to += k; had += k }      // twice as much each time
  }
  return tend(r, end)
}
// Capitals become small (a: 65), or small letters capitals (97). 0 if there's a letter in it that isn't in ASCII: JavaScript knows about those
fn tcase(t, a) -> i32 {
  let n = u32[t], at = tflat(t) + 8, end = at + 2 * n, r = alloc(2 * n + 16), to = r + 8, first = wide(128 - a) * 0x1000100010001, past = wide(102 - a) * 0x1000100010001
  while at < end {
    let x = i64[at]
    if end - at < 8 { x = x & (1 << wide(8 * (end - at))) - 1 }
    if (x & 0xff80ff80ff80ff80) != 0 { HEAP = r; return 0 }
    i64[to] = x ^ (x + first & ~(x + past) & 0x80008000800080) >> 2
    at += 8; to += 8
  }
  return tend(r, r + 8 + 2 * n)
}
// A whole number that's written out
fn ttoint(t) -> i64 {
  let n = u32[t]
  if n == 0 { return NONE }
  let at = tflat(t) + 8, end = at + 2 * n, c = u16[at], minus = c == 45, v: i64 = 0
  if minus | c == 43 { at += 2; if at == end { return NONE } }
  let far = at + 30
  while at < end {
    c = u16[at]
    if c - 48 > 9 { return c <= 32 | c > 126 | c == 95 | c == 120 | c == 98 | c == 111 ? ASK : NONE }      // white space at an end, 1_000, and 0x, 0b, 0o
    if at == far { return ASK }                                                                          // more than 15 digits
    v = v * 10 + wide(c - 48); at += 2
  }
  return minus ? 0 - v : v
}
// A number with up to 15 digits and maybe a dot in it: both it and the power of ten to divide it by are exact, so that's rounded once. NaN: JavaScript has to look
fn ttofloat(t) -> f64 {
  let n = u32[t], at = tflat(t) + 8, end = at + 2 * n, dot = 0, digits = 0, minus = 0, v: i64 = 0, by: f64 = 1
  if n != 0 { let c = u16[at]; minus = c == 45; if minus | c == 43 { at += 2 } }
  while at < end {
    let c = u16[at]; at += 2
    if c == 46 && dot == 0 { dot = at; continue }
    digits += 1
    if c - 48 > 9 || digits > 15 { return unbits(0x7ff8000000000000) }
    v = v * 10 + wide(c - 48); if dot { by = by * 10 }
  }
  if digits == 0 { return unbits(0x7ff8000000000000) }
  return floats(v) / (minus ? 0 - by : by)
}

// ---- sorting texts ----
// By eight letters at a time, as one number: or by four, if there's one among them that needs both of its bytes. An entry has 16 bytes: that number,
// the text, and where its letters are. Entries with the same number go on with the letters after that.
fn tkeys(a, end, at) -> i32 {      // writes those numbers, for the letters from \`at\` on. How many letters each stands for: 0 if none of the texts goes on this far
  let p = a, more = 0, any: i64 = 0
  while p < end {
    let n = u32[u32[p, 8]], x: i64 = 0, y: i64 = 0
    if n > at {
      let q = u32[p, 12] + 2 * at
      n -= at; more = 1; x = i64[q]
      if n > 4 { y = i64[q, 8]; if n < 8 { y = y & (1 << wide(16 * n - 64)) - 1 } } else { if n < 4 { x = x & (1 << wide(16 * n)) - 1 } }
      any = any | x | y
      x = (x << 8 | x >> 16) & 0xffff0000ffff; y = (y << 8 | y >> 16) & 0xffff0000ffff
      x = (x << 16 | x >> 32) << 32 | (y << 16 | y >> 32) & 0xffffffff
    }
    i64[p] = x; p += 16
  }
  if more == 0 { return 0 }
  if (any & 0xff00ff00ff00ff00) == 0 { return 8 }
  p = a
  while p < end {
    let n = u32[u32[p, 8]], x: i64 = 0
    if n > at { n -= at; x = i64[u32[p, 12] + 2 * at]; if n < 4 { x = x & (1 << wide(16 * n)) - 1 }; x = rotl((x & 0xffff0000ffff) << 16 | x >> 16 & 0xffff0000ffff, 32) }
    i64[p] = x; p += 16
  }
  return 4
}
// Does the text of entry p come after that of q? Up to letter \`at\` they're the same
fn tafter(p, q, at) -> i32 {
  let n = u32[u32[p, 8]], m = u32[u32[q, 8]], least = n < m ? n : m
  p = u32[p, 12]; q = u32[q, 12]
  while at < least {
    let x = i64[p + 2 * at], y = i64[q + 2 * at], d = x ^ y, few = least - at
    if few < 4 { d = d & (1 << wide(16 * few)) - 1 }
    if d != 0 { let k = ctz(d) & 48; return low(x >> k & 65535) > low(y >> k & 65535) }
    at += 4
  }
  return n > m
}
// Sorts these entries by their numbers alone. far: how far on there's room for as many. counts: room for 64 KB
fn tdeal(a, end, far, counts) {
  let p = a + 16
  if end - a <= 384 {
    while p < end {
      let k = i64[p], x = i64[p, 8], q = p
      while q > a && i64[q - 16] > k { i64[q] = i64[q - 16]; i64[q, 8] = i64[q - 8]; q -= 16 }
      i64[q] = k; i64[q, 8] = x; p += 16
    }
    return
  }
  // of each byte only as many bits as differ anywhere, next to each other
  let first = i64[a], vary: i64 = 0
  while p < end { vary = vary | i64[p] ^ first; p += 16 }
  if vary == 0 { return }
  vary = vary | vary >> 32; vary = vary | vary >> 16; vary = vary | vary >> 8
  let w = 32 - clz(low(vary) & 255)
  if w < 8 {
    let s = wide(8 - w), bits = ((1 << wide(w)) - 1) * 0x101010101010101
    p = a
    while p < end {
      let x = i64[p] & bits
      x = x & 0xff00ff00ff00ff | (x & 0xff00ff00ff00ff00) >> s
      x = x & 0xffff0000ffff | (x & 0xffff0000ffff0000) >> 2 * s
      i64[p] = x & 0xffffffff | (x & 0xffffffff00000000) >> 4 * s; p += 16
    }
  }
  // then by so many bits at a time, from the lowest up
  let n = end - a >> 4, d = n < 4096 ? 8 : 11, times = (8 * w + d - 1) / d, size = 4 << d, mask = (1 << d) - 1, k = times, c = counts
  fill(counts, 0, times * size); p = a
  while p < end {
    let x = i64[p]
    c = counts; k = times
    while k { let q = c + 4 * (low(x) & mask); u32[q] += 1; x >>= wide(d); c += size; k -= 1 }
    p += 16
  }
  let from = a, to = a + far, shift: i64 = 0
  c = counts; k = times
  while k {
    if u32[c + 4 * (low(i64[from] >> shift) & mask)] != n {      // (all the same here: nothing to do)
      let q = c, sum = to
      while q < c + size { let had = u32[q]; u32[q] = sum; sum += 16 * had; q += 4 }
      p = from; end = from + 16 * n
      while p < end { let x = i64[p], place = c + 4 * (low(x >> shift) & mask), r = u32[place]; i64[r] = x; i64[r, 8] = i64[p, 8]; u32[place] = r + 16; p += 16 }
      q = from; from = to; to = q
    }
    c += size; shift += wide(d); k -= 1
  }
  if from != a { copy(a, from, 16 * n) }
}
// Sorts the texts of these entries, which have the same letters up to \`at\`
fn tsortfrom(a, end, at, far, counts) {
  while end - a > 16 {
    let p = a + 16
    if end - a <= 192 {
      while p < end {
        let x = i64[p, 8], q = p
        i64[end + far - 16, 8] = x            // (the one that's looking for its place, in the room behind)
        while q > a && tafter(q - 16, end + far - 16, at) { i64[q, 8] = i64[q - 8]; q -= 16 }
        i64[q, 8] = x; p += 16
      }
      return
    }
    let few = tkeys(a, end, at)
    if few == 0 { p = a; while p < end { i64[p] = wide(u32[u32[p, 8]]); p += 16 } }      // all at their end: only letters 0 can tell them apart, so the shortest first
    tdeal(a, end, far, counts)
    if few == 0 { return }
    // the most that still are the same go on here, the others by a call: so that can't go deep
    let big = a, most = a
    at += few; p = a
    while p < end {
      let k = i64[p], q = p + 16
      while q < end && i64[q] == k { q += 16 }
      if q - p > 16 { if q - p > most - big { tsortfrom(big, most, at, far, counts); big = p; most = q } else { tsortfrom(p, q, at, far, counts) } }
      p = q
    }
    a = big; end = most
  }
}
fn tsort(d, n) {
  let end = d + 8 * n, p = d
  while p < end { tflat(addr(f64[p])); p += 8 }          // from here on, no letters move
  p = d + 8
  while p < end && tcmp(addr(f64[p - 8]), addr(f64[p])) <=s 0 { p += 8 }
  if p >= end { return }                                // in order already
  if n > 0x2000000 { bail(); trap }
  let had = HEAP, size = 16 * n, a = alloc(2 * size + 65536), q = a
  p = d
  while p < end { let t = addr(f64[p]); u32[q, 8] = t; u32[q, 12] = (u32[t, 4] <s 0 ? u32[t, 8] : t) + 8; q += 16; p += 8 }
  tsortfrom(a, a + size, 0, size, a + 2 * size)
  p = d; q = a
  while p < end { f64[p] = float(u32[q, 8]); q += 16; p += 8 }
  HEAP = had
}
// Bytes: { length, whose they are, where they begin, NOTED } (see wasm.js), and room for n of them: each 0 if clear is 1.
// Memory that had to be added for them holds zeros already
fn bnew(n, clear) -> i32 {
  let had = pages() << 16, p = alloc(n + 16), at = p + 16, end = at + n
  u32[p] = n; u32[p, 4] = p; u32[p, 8] = at; u32[p, 12] = 0
  if clear == 0 { return p }
  if had != 0 && had < end { end = had }
  if end <= at { return p }
  if end - at > 128 { fill(at, 0, end - at); return p }
  while at < end { i64[at] = 0; at += 8 }
  return p
}
fn bcat(a, b) -> i32 {
  let n = u32[a], m = u32[b]
  if n + m > 0x40000000 { bail(); trap }
  let p = bnew(n + m, 0)
  tcopy(tcopy(p + 16, u32[a, 8], n), u32[b, 8], m)
  return p
}
// From a list of ints: the lowest 8 bits of each
fn bfrom(l) -> i32 {
  let n = u32[l], from = u32[l, 8], p = bnew(n, 0), to = p + 16, end = to + n
  while to < end { u8[to] = low(i64[from]); to += 1; from += 8 }
  return p
}
// The bytes of a text, as UTF-8. Half of a pair, without the other half, counts as U+FFFD
fn bof(t) -> i32 {
  let size = u32[t], from = tflat(t) + 8, end = from + 2 * size, at = from
  while at < end {
    if (i64[at] & 0xff80ff80ff80ff80) == 0 { at += 8; continue }      // four letters of one byte each
    let c = u16[at]; at += 2
    if c > 127 { size += c > 2047 ? 2 : 1 }
    if (c & 0xfc00) == 0xd800 && at < end && (u16[at] & 0xfc00) == 0xdc00 { at += 2 }
  }
  if size > 0x40000000 { bail(); trap }
  let p = bnew(size, 0), to = p + 16
  at = from
  while at < end {
    let x = i64[at]
    if end - at >= 8 && (x & 0xff80ff80ff80ff80) == 0 { x = (x | x >> 8) & 0xffff0000ffff; u32[to] = low(x | x >> 16); to += 4; at += 8; continue }
    let c = low(x) & 0xffff; at += 2
    if c < 128 { u8[to] = c; to += 1; continue }
    if c < 2048 { u8[to] = c >> 6 | 0xc0; u8[to, 1] = c & 63 | 0x80; to += 2; continue }
    if (c & 0xf800) == 0xd800 {
      let d = at < end ? u16[at] : 0
      if c < 0xdc00 && (d & 0xfc00) == 0xdc00 {
        c = (c << 10) + d - 0x35fdc00; at += 2
        u8[to] = c >> 18 | 0xf0; u8[to, 1] = c >> 12 & 63 | 0x80; u8[to, 2] = c >> 6 & 63 | 0x80; u8[to, 3] = c & 63 | 0x80; to += 4; continue
      }
      c = 0xfffd
    }
    u8[to] = c >> 12 | 0xe0; u8[to, 1] = c >> 6 & 63 | 0x80; u8[to, 2] = c & 63 | 0x80; to += 3
  }
  return p
}
// The text these bytes are, if each is a letter by itself (below 128). Else 0: JavaScript reads those
fn btext(b) -> i32 {
  let n = u32[b], from = u32[b, 8], end = from + n, at = from, seen: i64 = 0
  while at < end {
    let x = i64[at]
    if end - at < 8 { x = x << wide(64 - 8 * (end - at)) }
    seen = seen | x; at += 8
  }
  if (seen & 0x8080808080808080) != 0 || n > LONGEST { return 0 }
  let t = tnew(n), to = t + 8
  at = from
  while at < end { let x = wide(u32[at]); x = (x | x << 16) & 0xffff0000ffff; i64[to] = (x | x << 8) & 0xff00ff00ff00ff; to += 8; at += 4 }
  return t
}
`.replace(/\\`/g, '`');
  const KNOWN = { ...TYPES, alloc: [[I32], [I32]], newarr: [[I32, I32], [I32]], bail: [[], []] }, longer = V.low(LONGER, KNOWN, { JOIN, SHORT, LONGEST, NONE, ASK });
  for (const n of longer.names) TYPES[n] = KNOWN[n];
  // k: what wasm.js gives to write with. Returns the types of the locals that follow the parameters.
  function helper(name, k) {
    const l = longer(name, k); if (l) return l;
    const { op, get, set, tee, i32, call, H, IMP, gget, gset, G_HEAP, G_NEW, G_KEEP, sleb64, uleb } = k;
    let depth = 0;
    const block = (fn) => { op(0x02, EMPTY); const at = ++depth; fn(at); depth--; op(0x0b); };
    const loop = (fn) => { op(0x03, EMPTY); const at = ++depth; fn(at); depth--; op(0x0b); };
    const br = (at) => op(0x0c, ...uleb(depth - at)), brIf = (at) => op(0x0d, ...uleb(depth - at));
    const iff = (yes, no) => { op(0x04, EMPTY); depth++; yes(); if (no) { op(0x05); no(); } depth--; op(0x0b); };
    const ret = () => op(0x0f), i64 = (v) => op(0x42, ...sleb64(v));
    const ld = (p, off) => { get(p); op(0x28, 2, ...uleb(off)); };                              // a 4-byte number at p + off
    const st = (p, off, v) => { get(p); v(); op(0x36, 2, ...uleb(off)); };
    const ld8 = (p, off = 0) => { get(p); op(0x29, 0, ...uleb(off)); };                         // 8 bytes
    const up = (p, n) => { get(p); i32(n); op(0x6a); set(p); };
    const flat = (p) => { get(p); call(H.tflat); set(p); };                                     // from now on p only says where the letters are: 8 before them
    const letters = (p, l) => { get(p); i32(8); op(0x6a); get(l); i32(1); op(0x74, 0x6a); };    // the address of letter l
    const mark = (p) => { get(p); gget(G_KEEP); op(0x49); iff(() => { get(p); gset(G_KEEP); }); };
    // copy bytes: `from` and `to` move along. 8 at a time, so up to 7 more than asked for land after `to` (see `alloc`)
    const copy = (to, from, end) => block((out) => { loop((again) => { get(to); get(end); op(0x4f); brIf(out); get(to); ld8(from); op(0x37, 0, 0); up(to, 8); up(from, 8); br(again); }); });
    // are n bytes at a and b the same? If not, `no`; n, a and b are used up, and s is one to work with
    const same = (a, b, n, s, no) => {
      const pair = () => { ld8(a); ld8(b); op(0x85); }, twice = () => { get(s); op(0xad, 0x86); };
      block((out) => { loop((again) => { get(n); i32(2 * SHORT); op(0x4c); brIf(out); pair(); op(0x50, 0x45); iff(no); up(a, 8); up(b, 8); up(n, -8); br(again); }); });
      get(n); i32(8); op(0x4a);
      // 9 to 32 bytes: 8 from the start, 8 up to the end, and with more than 16 the 8 next to each. They overlap, but nothing is left out
      iff(() => {
        const next = (sign) => [a, b].forEach((p) => { get(p); get(s); op(sign, 0x29, 0, 0); });
        get(n); i32(1); op(0x6b); i32(1); op(0x76); i32(8); op(0x71); set(s);
        pair(); next(0x6a); op(0x85, 0x84); [a, b].forEach((p) => { get(p); get(n); op(0x6a); i32(8); op(0x6b); set(p); }); pair(); op(0x84); next(0x6b); op(0x85, 0x84, 0x50, 0x45); iff(no);
      }, () => { i32(32); get(n); i32(2); op(0x74, 0x6b); set(s); pair(); twice(); twice(); op(0x50, 0x45); iff(no); });   // (in two steps: 64 at once would shift nothing)
    };
    // a text's hash, worked out if nobody has yet. t: the text (its letters are in one place then), h: where it goes
    const hashOf = (t, h) => { ld(t, 4); tee(h); i32(1); op(0x48); iff(() => { get(t); call(H.thash); set(h); }); };
    const first = (t) => { ld(t, 8); get(t); ld(t, 4); i32(0); op(0x48, 0x1b); i32(8); op(0x6a); };   // where its first letter is, if they are in one place
    // copy n bytes (2 or more), and not one more
    const exact = (to, from, n) => {
      const both = (size, load, store) => { get(to); get(from); op(load, 0, 0); get(to); get(n); op(0x6a); i32(size); op(0x6b); get(from); get(n); op(0x6a); i32(size); op(0x6b, load, 0, 0, store, 0, 0, store, 0, 0); };
      get(n); i32(16); op(0x4b); iff(() => { get(to); get(from); get(n); op(0xfc, 10, 0, 0); }, () => {
        get(n); i32(8); op(0x4f); iff(() => both(8, 0x29, 0x37), () => { get(n); i32(4); op(0x4f); iff(() => both(4, 0x28, 0x36), () => { get(to); get(from); op(0x2f, 0, 0, 0x3b, 0, 0); }); }); });
    };
    const start = (h) => { get(h); get(h); i32(15); op(0x76, 0x73); };          // where in a map's table to look first (its lowest bits)
    const add = (h, letter) => { get(h); letter(); op(0x6a); i32(MUL); op(0x6c); set(h); };
    const short32 = (to, at, from) => [0, 8, 16, 24].forEach((k) => { get(to); ld8(from, 8 + k); op(0x37, 0, at + k); });   // SHORT letters, needed or not
    const fits = (r, n) => { gget(G_HEAP); tee(r); i32(n); op(0x6a, 0x3f, 0); i32(16); op(0x74, 0x4d); };                  // r: the end of memory. Are there n bytes after it?
    // a number below 10,000 (n) as four digits, each in 16 bits of d, the first one lowest; then how many bits its leading zeros take
    const four = (n, d) => {
      get(n); i32(5243); op(0x6c); i32(19); op(0x76, 0xad); tee(d); get(n); op(0xad); get(d); i64(100); op(0x7e, 0x7d); i64(32); op(0x86, 0x84); tee(d); i64(16); op(0x86);
      get(d); i64(103); op(0x7e); i64(10); op(0x88); i64(0xF0000000Fn); op(0x83); i64(655359); op(0x7e, 0x7d); set(d);
    };
    const skip = (d) => { get(d); i64(1n << 48n); op(0x84, 0x7a); i64(48); op(0x83); }, zeros = () => i64(0x30003000300030n);
    switch (name) {
      case 'tnew':       // (letters) -> text of that length, to be filled in
        get(0); i32(1); op(0x74); i32(8); op(0x6a); call(H.alloc); tee(1); get(0); op(0xad, 0x37, 0, 0); get(1); return [I32];
      case 'tend':       // (text at the end of memory, where its letters end) -> the text, no longer than that
        get(0); get(1); get(0); op(0x6b); i32(8); op(0x6b); i32(1); op(0x76, 0xad, 0x37, 0, 0);
        get(1); i32(7); op(0x6a); i32(-8); op(0x71); gset(G_HEAP); get(0); return [];
      case 'tfill':      // (text, where): write its letters there. The shorter half by a call, so it can't go deep
        loop((again) => {
          ld(0, 4); tee(2); i32(-1); op(0x47);
          iff(() => { ld(0, 0); i32(1); op(0x74); set(3); get(2); i32(0); op(0x48); iff(() => { ld(0, 8); set(0); }); up(0, 8); exact(1, 0, 3); ret(); });
          ld(0, 8); set(2); ld(0, 12); set(3); get(1); ld(2, 0); i32(1); op(0x74, 0x6a); set(4);
          ld(2, 0); ld(3, 0); op(0x49);
          iff(() => { get(2); get(1); call(H.tfill); get(4); set(1); get(3); set(0); }, () => { get(3); get(4); call(H.tfill); get(2); set(0); });
          br(again);
        });
        return [I32, I32, I32];
      case 'tflat':      // (text) -> where its letters are: 8 before the first one. A text's length is only in the text itself
        ld(0, 4); tee(1); i32(0); op(0x4e); iff(() => { get(0); ret(); });
        get(1); i32(-1); op(0x47); iff(() => { ld(0, 8); ret(); });
        // a note: go left to what it starts with (2). The last note on the way is 3
        get(0); set(2); loop((again) => { get(2); set(3); ld(2, 8); tee(2); op(0x28, 2, 4); i32(-1); op(0x46); brIf(again); });
        ld(0, 0); set(4); ld(2, 0); set(5); ld(2, 4); i32(-2); op(0x46); tee(6);
        iff(() => { ld(2, 8); tee(1); op(0x28, 2, 0); get(5); op(0x46); set(6); });                    // 6: does it end where the letters in use of its block (1) do?
        get(6); iff(() => { get(4); ld(1, 4); op(0x4d); set(7); });                                     // 7: and is there room for the rest?
        get(7);
        iff(() => { get(3); gget(G_NEW); op(0x4f); iff(() => { get(1); call(H.note); }); }, () => {      // (a failure makes that room free again, if it drops all of these notes)
          get(6); get(4); get(5); i32(1); op(0x74, 0x4d, 0x71);                                        // if it grows bit by bit, room for as much again
          iff(() => { get(4); get(4); i32(SPARE); get(4); i32(SPARE); op(0x49, 0x1b, 0x6a); set(6); }, () => { get(4); set(6); });
          get(6); i32(1); op(0x74); i32(16); op(0x6a); call(H.alloc); tee(1); i32(MAGIC[0]); op(0x36, 2, 0); st(1, 4, () => i32(MAGIC[1])); up(1, 8); st(1, 4, () => get(6));
          get(2); get(1); i32(8); op(0x6a); call(H.tfill);
        });
        st(1, 0, () => get(4)); get(0); set(3);
        loop((again) => {   // from the last one back, each note becomes a text of its own, in the same block
          ld(3, 8); set(6); ld(3, 12); get(1); i32(8); op(0x6a); ld(6, 0); i32(1); op(0x74, 0x6a); call(H.tfill);
          st(3, 4, () => i32(-2)); st(3, 8, () => get(1)); st(3, 12, () => i32(0)); mark(3); get(6); tee(3); get(2); op(0x47); brIf(again);
        });
        // its hash goes on from that of what it starts with, if that's known
        ld(2, 12); ld(2, 4); tee(6); get(6); i32(0); op(0x48, 0x1b); tee(6); i32(0); op(0x4a);
        iff(() => { st(0, 12, () => { get(6); letters(1, 5); letters(1, 4); call(H.thashon); }); });
        get(1); return [I32, I32, I32, I32, I32, I32, I32];
      case 'tput':       // (where, short text) -> where it ends
        get(0); ld(1, 0); tee(2); i32(1); op(0x74, 0x6a); set(3);
        get(2); i32(SHORT); op(0x4d); iff(() => { short32(0, 0, 1); get(3); ret(); });
        up(1, 8); copy(0, 1, 3); get(3); return [I32, I32];
      case 'tcat':       // (text, text) -> both together
        ld(1, 0); op(0x45); iff(() => { get(0); ret(); }); ld(0, 0); op(0x45); iff(() => { get(1); ret(); });
        ld(0, 0); ld(1, 0); op(0x72); i32(SHORT); op(0x49); fits(3, 88); op(0x71);
        iff(() => {
          short32(3, 8, 0); get(3); ld(0, 0); i32(1); op(0x74, 0x6a); tee(2); short32(2, 8, 1); get(3); ld(0, 0); ld(1, 0); op(0x6a, 0xad, 0x37, 0, 0);
          ld(1, 0); i32(1); op(0x74, 0x6a); i32(15); op(0x6a); i32(-8); op(0x71); gset(G_HEAP); get(3); ret();
        });
        ld(0, 0); ld(1, 0); op(0x6a); tee(2); i32(JOIN); op(0x4f);
        iff(() => {
          get(2); i32(LONGEST); op(0x4b); iff(() => { call(IMP.bail); op(0x00); });
          i32(16); call(H.alloc); set(3); st(3, 0, () => get(2)); st(3, 4, () => i32(-1)); st(3, 8, () => get(0)); st(3, 12, () => get(1)); get(3); ret();
        });
        get(2); i32(1); op(0x74); i32(24); op(0x6a); call(H.alloc); tee(3); get(3); i32(8); op(0x6a); get(0); call(H.tput); get(1); call(H.tput); call(H.tend); return [I32, I32];
      case 'tint':       // (where, int) -> writes it in digits; where it ends
        get(1); i64(10000); op(0x5a);
        iff(() => {      // more than four digits: first those before the last four, or a minus and the rest
          get(1); i64(0); op(0x53); iff(() => { get(0); i32(45); op(0x3b, 0, 0); get(0); i32(2); op(0x6a); i64(0); get(1); op(0x7d); call(H.tint); ret(); });
          get(0); get(1); i64(10000); op(0x80); tee(3); call(H.tint); set(0);
          get(1); get(3); i64(10000); op(0x7e, 0x7d, 0xa7); set(2); four(2, 3); get(0); get(3); zeros(); op(0x7c, 0x37, 0, 0); get(0); i32(8); op(0x6a); ret();
        });
        get(1); op(0xa7); set(2); four(2, 3); skip(3); set(4);
        get(0); get(3); zeros(); op(0x7c); get(4); op(0x88, 0x37, 0, 0); get(0); i32(8); op(0x6a); get(4); op(0xa7); i32(3); op(0x76, 0x6b); return [I32, I64, I64];
      case 'tfromi':     // (int) -> text
        i32(48); call(H.alloc); tee(1); get(1); i32(8); op(0x6a); get(0); call(H.tint); call(H.tend); return [I32];
      case 'tcati':      // (text, int) -> both together. With a short text and at most two digits, the hash too: such text is often a key
        ld(0, 0); tee(2); i32(SHORT); op(0x4d); get(1); i64(100); op(0x54, 0x71); fits(3, 64); op(0x71);
        iff(() => {
          const digit = (v) => { get(7); v(); i32(48); op(0x6a); tee(8); op(0x3b, 0, 8); up(7, 2); add(4, () => get(8)); };
          ld(0, 4); tee(4); op(0x45); iff(() => { get(0); call(H.thash); set(4); });
          short32(3, 8, 0); get(3); get(2); i32(1); op(0x74, 0x6a); set(7);
          get(1); op(0xa7); tee(5); i32(103); op(0x6c); i32(10); op(0x76); tee(6); iff(() => digit(() => get(6))); digit(() => { get(5); get(6); i32(10); op(0x6c, 0x6b); });
          st(3, 0, () => { get(7); get(3); op(0x6b); i32(1); op(0x76); }); st(3, 4, () => { get(4); i32(0x7fffffff); op(0x71); });
          get(7); i32(15); op(0x6a); i32(-8); op(0x71); gset(G_HEAP); get(3); ret();
        });
        ld(0, 0); i32(JOIN - 24); op(0x4f); iff(() => { get(0); get(1); call(H.tfromi); call(H.tcat); ret(); });
        ld(0, 0); i32(1); op(0x74); i32(56); op(0x6a); call(H.alloc); tee(2); get(2); i32(8); op(0x6a); get(0); call(H.tput); get(1); call(H.tint); call(H.tend); return [I32, I32, I32, I32, I32, I32, I32];
      case 'teq':
        get(0); get(1); op(0x46); iff(() => { i32(1); ret(); }); ld(0, 0); ld(1, 0); op(0x47); iff(() => { i32(0); ret(); });
        ld(0, 0); i32(1); op(0x74); set(2); flat(0); flat(1); get(0); get(1); op(0x46); iff(() => { i32(1); ret(); });
        up(0, 8); up(1, 8); same(0, 1, 2, 3, () => { i32(0); ret(); }); i32(1); return [I32, I32];
      case 'tat':        // (letters at, 8 before others, how many bytes) -> are they the same?
        up(1, 8); same(0, 1, 2, 3, () => { i32(0); ret(); }); i32(1); return [I32];
      case 'tcmp':       // (text, text) -> -1, 0 or 1, by the first letter that differs
        ld(0, 0); set(2); ld(1, 0); set(3); flat(0); flat(1);
        get(0); get(2); get(3); get(2); get(3); op(0x49, 0x1b); i32(1); op(0x74, 0x6a); set(4);
        block((out) => { loop((again) => {
          get(0); get(4); op(0x4f); brIf(out);
          get(0); op(0x2f, 0, 8); tee(5); get(1); op(0x2f, 0, 8); tee(6); op(0x47); iff(() => { i32(-1); i32(1); get(5); get(6); op(0x49, 0x1b); ret(); });
          up(0, 2); up(1, 2); br(again);
        }); });
        get(2); get(3); op(0x4b); get(2); get(3); op(0x49, 0x6b); return [I32, I32, I32, I32, I32];
      case 'tunit':      // (text, i) -> letter i, or -1 if there's none
        get(1); ld(0, 0); op(0xad, 0x5a); iff(() => { i32(-1); ret(); });
        flat(0); get(1); op(0xa7); set(2); letters(0, 2); op(0x2f, 0, 0); return [I32];
      case 'tone':       // (letter) -> text of that one letter; for -1: 0, which stands for a failure
        get(0); i32(0); op(0x48); iff(() => { i32(0); ret(); });
        i32(1); call(H.tnew); tee(1); get(0); op(0x3b, 0, 8); get(1); return [I32];
      case 'tslice':     // (text, a, b) -> letters a..b, or 0 if they aren't all there. A long part isn't copied
        get(1); get(2); op(0x56); get(2); ld(0, 0); op(0xad, 0x56, 0x72); iff(() => { i32(0); ret(); });
        get(2); get(1); op(0x7d, 0xa7); tee(3); ld(0, 0); op(0x46); iff(() => { get(0); ret(); });
        flat(0); get(1); op(0xa7); set(4);
        get(3); i32(JOIN); op(0x4f); iff(() => { i32(16); call(H.alloc); set(5); st(5, 0, () => get(3)); st(5, 4, () => i32(-3)); st(5, 8, () => { get(0); get(4); i32(1); op(0x74, 0x6a); }); st(5, 12, () => i32(0)); get(5); ret(); });
        get(3); call(H.tnew); tee(5); i32(8); op(0x6a); letters(0, 4); get(3); i32(1); op(0x74, 0xfc, 10, 0, 0); get(5); return [I32, I32, I32];
      case 'tstarts': case 'tends':
        ld(1, 0); tee(3); ld(0, 0); op(0x4b); iff(() => { i32(0); ret(); });
        if (name === 'tends') { ld(0, 0); get(3); op(0x6b); set(2); }
        flat(0); flat(1); letters(0, 2); get(1); get(3); i32(1); op(0x74); call(H.tat); return [I32, I32];
      case 'tfind':      // (text, part) -> where the part first is, or -1
        ld(1, 0); op(0x45); iff(() => { i64(0); ret(); }); ld(1, 0); ld(0, 0); op(0x4b); iff(() => { i64(-1); ret(); });
        ld(1, 0); i32(1); op(0x74); set(5); ld(0, 0); i32(1); op(0x74); get(5); op(0x6b); set(4);
        flat(0); flat(1); get(1); op(0x2f, 0, 8); set(3); get(0); i32(8); op(0x6a); tee(2); get(4); op(0x6a); set(4);
        block((out) => { loop((again) => {
          get(2); get(4); op(0x4b); brIf(out);
          get(2); op(0x2f, 0, 0); get(3); op(0x46); iff(() => { get(2); get(1); get(5); call(H.tat); iff(() => { get(2); get(0); op(0x6b); i32(8); op(0x6b); i32(1); op(0x76, 0xad); ret(); }); });
          up(2, 2); br(again);
        }); });
        i64(-1); return [I32, I32, I32, I32];
      case 'tnext':      // (8 before the letters, i, how many there are) -> the character at letter i: one letter, or two that belong together
        letters(0, 1); tee(3); op(0x2f, 0, 0); set(4);
        get(4); i32(0xfc00); op(0x71); i32(0xd800); op(0x46); get(1); i32(1); op(0x6a); get(2); op(0x49, 0x71);
        iff(() => { get(3); op(0x2f, 0, 2); i32(0xfc00); op(0x71); i32(0xdc00); op(0x46); iff(() => { i32(2); call(H.tnew); tee(4); get(3); op(0x28, 0, 0, 0x36, 0, 8); get(4); ret(); }); });
        get(4); call(H.tone); return [I32, I32];
      case 'tcode':      // (text) -> the number of its first character, or -1 if it's empty
        ld(0, 0); tee(3); op(0x45); iff(() => { i64(-1); ret(); }); flat(0); get(0); op(0x2f, 0, 8); set(1);
        get(1); i32(0xfc00); op(0x71); i32(0xd800); op(0x46); get(3); i32(1); op(0x4b, 0x71);
        iff(() => { get(0); op(0x2f, 0, 10); tee(2); i32(0xfc00); op(0x71); i32(0xdc00); op(0x46);
          iff(() => { get(1); i32(0x3ff); op(0x71); i32(10); op(0x74); get(2); i32(0x3ff); op(0x71, 0x72); i32(0x10000); op(0x6a, 0xad); ret(); }); });
        get(1); op(0xad); return [I32, I32, I32];
      case 'tspace':     // (letter) -> is it white space, as JavaScript's trim() sees it?
        get(0); i32(0x3000); op(0x46); get(0); i32(0x1680); op(0x46); [0xa0, 0x2028, 0x2029, 0x202f, 0x205f, 0xfeff, 32].forEach((c) => { get(0); i32(c); op(0x46, 0x72); });
        op(0x72); [[9, 5], [0x2000, 11]].forEach(([c, n]) => { get(0); i32(c); op(0x6b); i32(n); op(0x49, 0x72); }); return [];
      case 'ttrim': {    // (text) -> without the white space at both ends
        const space = (p, off) => { get(p); op(0x2f, 0, off); tee(5); i32(32); op(0x4d); get(5); i32(128); op(0x4b, 0x72); op(0x04, I32); depth++; get(5); call(H.tspace); op(0x05); i32(0); op(0x0b); depth--; };
        ld(0, 0); i32(1); op(0x74); set(3); get(0); call(H.tflat); i32(8); op(0x6a); tee(1); tee(2); get(3); op(0x6a); set(3);       // 1: the first letter, 2: from here, 3: up to here
        block((out) => { loop((again) => { get(2); get(3); op(0x4f); brIf(out); space(2, 0); op(0x45); brIf(out); up(2, 2); br(again); }); });
        block((out) => { loop((again) => { get(2); get(3); op(0x4f); brIf(out); get(3); i32(2); op(0x6b); set(4); space(4, 0); op(0x45); brIf(out); get(4); set(3); br(again); }); });
        get(0); [2, 3].forEach((p) => { get(p); get(1); op(0x6b); i32(1); op(0x76, 0xad); }); call(H.tslice); return [I32, I32, I32, I32, I32];
      }
      case 'tchar':      // (number) -> that character
        get(0); i64(0xd800); op(0x54); iff(() => { get(0); op(0xa7); call(H.tone); ret(); }); get(0); op(0xb9); call(IMP.x_char); return [];
      case 'thash':      // (text) -> its hash: 0 or more. Its letters are in one place afterwards
        ld(0, 4); tee(1); i32(0); op(0x4a); iff(() => { get(1); ret(); });
        ld(0, 0); set(3); get(1); op(0x45);   // (2: where its letters are. The hash of a text with those elsewhere is 8 further on)
        iff(() => { get(0); set(2); }, () => { get(0); call(H.tflat); set(2); ld(0, 12); tee(1); iff(() => { get(1); ret(); }); up(0, 8); });
        i32(SEED); get(2); i32(8); op(0x6a); letters(2, 3); call(H.thashon); set(1); st(0, 4, () => get(1)); get(1); return [I32, I32, I32];
      case 'thashon': {  // (hash, from, to) -> the hash of a text and these letters after it
        const letter = (k) => { get(1); op(0x2f, 0, 2 * k); };
        block((out) => { loop((again) => {   // four letters a round
          get(2); get(1); op(0x6b); i32(8); op(0x48); brIf(out);
          get(0); letter(0); op(0x6a); i32(POW[0]); op(0x6c); [1, 2, 3].forEach((k) => { letter(k); i32(POW[k]); op(0x6c, 0x6a); }); set(0); up(1, 8); br(again);
        }); });
        block((out) => { loop((again) => { get(1); get(2); op(0x4f); brIf(out); add(0, () => letter(0)); up(1, 2); br(again); }); });
        get(0); i32(0x7fffffff); op(0x71); return [];
      }

      case 'note':       // (address): remember the 8 bytes around it before they change, if a failure could want them back
        get(0); gget(G_NEW); op(0x49); iff(() => { get(0); i32(-8); op(0x71); call(H.log64); }); return [];
      case 'mnew': i32(24); call(H.alloc); tee(0); i64(0); op(0x37, 0, 0); get(0); i64(0); op(0x37, 0, 8); get(0); i64(0); op(0x37, 0, 16); get(0); return [I32];
      case 'mfind':      // (map, key) -> its entry, or 0
        ld(0, 4); op(0x45); iff(() => { i32(0); ret(); });
        hashOf(1, 2); start(2); set(3); ld(0, 8); i32(1); op(0x74); i32(1); op(0x6b); set(4);
        loop((again) => {
          ld(0, 16); get(3); get(4); op(0x71); i32(2); op(0x74, 0x6a, 0x28, 2, 0); tee(5); op(0x45); iff(() => { i32(0); ret(); });
          up(3, 1); ld(0, 20); get(5); i32(4); op(0x74, 0x6a); i32(16); op(0x6b); tee(5); op(0x28, 2, 4); get(2); op(0x47); brIf(again);
          block((differs) => {
            ld(5, 0); tee(6); op(0x28, 2, 0); ld(1, 0); op(0x47); brIf(differs);
            ld(1, 0); i32(1); op(0x74); set(7); first(6); set(6); first(1); set(8); same(6, 8, 7, 9, () => br(differs)); get(5); ret();
          });
          br(again);
        });
        op(0x00); return [I32, I32, I32, I32, I32, I32, I32, I32];
      case 'mroom':      // (map): entries and a table with more room, without the removed ones unless a loop walks over them
        ld(0, 8); set(1);
        ld(0, 12); op(0x45); ld(0, 0); i32(1); op(0x74); get(1); op(0x4d, 0x71); get(1); op(0x45, 0x45, 0x71);
        iff(() => {}, () => { get(1); i32(1); op(0x74); i32(4); get(1); op(0x1b); set(1); });
        get(1); i32(2 ** 26); op(0x4b); iff(() => { call(IMP.bail); op(0x00); });
        get(1); i32(3); op(0x74); tee(2); call(H.alloc); tee(3); i32(0); get(2); op(0xfc, 11, 0); get(1); i32(4); op(0x74); call(H.alloc); set(4);
        ld(0, 20); set(5); get(5); ld(0, 4); i32(4); op(0x74, 0x6a); set(6); get(4); set(7); get(1); i32(1); op(0x74); i32(1); op(0x6b); set(8);
        block((out) => { loop((again) => {
          get(5); get(6); op(0x4f); brIf(out);
          ld(5, 0); ld(0, 12); op(0x72);
          iff(() => {
            get(7); ld8(5); op(0x37, 0, 0); get(7); ld8(5, 8); op(0x37, 0, 8); up(7, 16);
            ld(5, 0); iff(() => {
              ld(5, 4); set(9); start(9); set(9); loop((next) => { get(3); get(9); get(8); op(0x71); i32(2); op(0x74, 0x6a); tee(10); op(0x28, 2, 0); up(9, 1); brIf(next); });
              st(10, 0, () => { get(7); get(4); op(0x6b); i32(4); op(0x76); });
            });
          });
          up(5, 16); br(again);
        }); });
        get(0); call(H.note); get(0); i32(8); op(0x6a); call(H.note); get(0); i32(16); op(0x6a); call(H.note);
        st(0, 4, () => { get(7); get(4); op(0x6b); i32(4); op(0x76); }); st(0, 8, () => get(1)); st(0, 16, () => get(3)); st(0, 20, () => get(4));
        return [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32];
      case 'madd':       // (map, a key that isn't in it) -> a new entry, its value still to be stored
        hashOf(1, 2); mark(0);
        ld(0, 4); ld(0, 8); op(0x46); iff(() => { get(0); call(H.mroom); });
        get(0); call(H.note); st(0, 0, () => { ld(0, 0); i32(1); op(0x6a); }); ld(0, 4); i32(1); op(0x6a); set(3); st(0, 4, () => get(3));
        ld(0, 8); i32(1); op(0x74); i32(1); op(0x6b); set(4); start(2); set(5);
        loop((next) => { ld(0, 16); get(5); get(4); op(0x71); i32(2); op(0x74, 0x6a); tee(6); op(0x28, 2, 0); up(5, 1); brIf(next); });
        get(6); call(H.note); st(6, 0, () => get(3));
        ld(0, 20); get(3); i32(4); op(0x74, 0x6a); i32(16); op(0x6b); set(3); st(3, 0, () => get(1)); st(3, 4, () => get(2)); get(3); return [I32, I32, I32, I32, I32];
      case 'mdel':       // (map, key): remove it if it's there
        get(0); get(1); call(H.mfind); tee(2);
        iff(() => { get(0); call(H.note); st(0, 0, () => { ld(0, 0); i32(1); op(0x6b); }); get(2); call(H.note); get(2); i64(0); op(0x37, 0, 0); }); return [I32];
      case 'mlist':      // (map, 0 for its keys, 8 for its values) -> a list of them
        ld(0, 0); i32(8); call(H.newarr); set(2); ld(2, 8); set(3); ld(0, 20); set(4); get(4); ld(0, 4); i32(4); op(0x74, 0x6a); set(5);
        block((out) => { loop((again) => {
          get(4); get(5); op(0x4f); brIf(out);
          ld(4, 0); iff(() => { get(3); get(1); op(0x04, F64); ld8(4, 8); op(0xbf, 0x05); ld(4, 0); op(0xb8, 0x0b, 0x39, 0, 0); up(3, 8); });
          up(4, 16); br(again);
        }); });
        get(2); return [I32, I32, I32, I32];
    }
    return null;
  }
  // Text the program has in it, as it lies in memory from the start.
  function constant(s) {
    const out = [s.length & 255, s.length >> 8 & 255, s.length >> 16 & 255, s.length >> 24 & 255, 0, 0, 0, 0];
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out.push(c & 255, c >> 8); }
    while (out.length % 8) out.push(0);
    return out;
  }
  V.wasmText = { TYPES, helper, constant, JOIN, MAGIC, NONE, ASK };
})(globalThis.Sprout = globalThis.Sprout || {});
