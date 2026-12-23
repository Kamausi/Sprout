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
  // k: what wasm.js gives to write with. Returns the types of the locals that follow the parameters.
  function helper(name, k) {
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
  V.wasmText = { TYPES, helper, constant, JOIN, MAGIC };
})(globalThis.Sprout = globalThis.Sprout || {});
