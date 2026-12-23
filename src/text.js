// Text, and maps with text for keys, in WebAssembly memory: the functions compiled code calls to work on
// them. wasm.js says which functions keep their text here; the others hold JavaScript strings.
//
//   text   { length, hash, letters }: two bytes a letter (the units JavaScript counts in), at an address that
//          is a multiple of 8. The hash is 0 until someone needs it. Text never changes, so it can be shared.
//   long   from JOIN letters on, joining makes a note of the two halves: { length, -1, left, right }. Reading it
//          writes the letters out once and turns it into { length, -2, where they are }. So adding to the end
//          of a long text again and again doesn't copy it each time.
//   map    { live, used, room, walks, table, entries }: entries { key, hash, value } in the order they were
//          added, and a table of 2 * room entry numbers (from 1) to find them by hash. A removed entry has key 0
//          and stays until the entries move. walks: `for k in m` loops going on; entries don't close up under one.
//
// Memory is only ever taken from the end. A round of a loop gives back what it took if no address was stored
// in anything older meanwhile: G_KEEP is the oldest place that got one (see `giveBack` in wasm.js).
(function (V) {
  const F64 = 0x7c, I32 = 0x7f, I64 = 0x7e, EMPTY = 0x40;
  const JOIN = 256, LONGEST = 2 ** 29 - 24;   // (JavaScript allows no longer text)
  const MIX = '-7046029254386353131';         // 0x9E3779B97F4A7C15
  const TYPES = {
    tnew: [[I32], [I32]], tflat: [[I32], [I32]], tfill: [[I32, I32], []], tput: [[I32, I32], [I32]], tint: [[I32, I64], [I32]], tend: [[I32, I32], [I32]],
    tcat: [[I32, I32], [I32]], tcati: [[I32, I64], [I32]], tfromi: [[I64], [I32]], teq: [[I32, I32], [I32]], tcmp: [[I32, I32], [I32]],
    tunit: [[I32, I64], [I32]], tone: [[I32], [I32]], tslice: [[I32, I64, I64], [I32]], tat: [[I32, I32, I32], [I32]], tstarts: [[I32, I32], [I32]], tends: [[I32, I32], [I32]],
    tfind: [[I32, I32], [I64]], tcode: [[I32], [I64]], tchar: [[I64], [I32]], tnext: [[I32, I32], [I32]], thash: [[I32], [I32]],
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
    const flat = (p) => { get(p); call(H.tflat); set(p); };
    const letters = (p, l) => { get(p); i32(8); op(0x6a); get(l); i32(1); op(0x74, 0x6a); };    // the address of letter l
    const mark = (p) => { get(p); gget(G_KEEP); op(0x49); iff(() => { get(p); gset(G_KEEP); }); };
    // copy bytes: `from` and `to` move along. 8 at a time, so up to 7 more than asked for land after `to` (see `alloc`)
    const copy = (to, from, end) => block((out) => { loop((again) => { get(to); get(end); op(0x4f); brIf(out); get(to); ld8(from); op(0x37, 0, 0); up(to, 8); up(from, 8); br(again); }); });
    // are n bytes at a and b the same? If not, `no`; n, a and b are used up
    const same = (a, b, n, no) => {
      block((out) => { loop((again) => { get(n); i32(8); op(0x4c); brIf(out); ld8(a); ld8(b); op(0x52); iff(no); up(a, 8); up(b, 8); up(n, -8); br(again); }); });
      get(n); i32(0); op(0x4a); iff(() => { ld8(a); ld8(b); op(0x85); i32(64); get(n); i32(3); op(0x74, 0x6b, 0xad, 0x86, 0x50, 0x45); iff(no); });
    };
    switch (name) {
      case 'tnew':       // (letters) -> text of that length, to be filled in
        get(0); i32(1); op(0x74); i32(8); op(0x6a); call(H.alloc); tee(1); get(0); op(0xad, 0x37, 0, 0); get(1); return [I32];
      case 'tend':       // (text at the end of memory, where its letters end) -> the text, no longer than that
        get(0); get(1); get(0); op(0x6b); i32(8); op(0x6b); i32(1); op(0x76, 0xad, 0x37, 0, 0);
        get(1); i32(7); op(0x6a); i32(-8); op(0x71); gset(G_HEAP); get(0); return [];
      case 'tfill':      // (text, where): write its letters there. The shorter half by a call, so it can't go deep
        loop((again) => {
          ld(0, 4); tee(2); i32(-1); op(0x47);
          iff(() => { get(2); i32(-2); op(0x46); iff(() => { ld(0, 8); set(0); }); get(1); get(0); i32(8); op(0x6a); ld(0, 0); i32(1); op(0x74, 0xfc, 10, 0, 0); ret(); });
          ld(0, 8); set(2); ld(0, 12); set(3); get(1); ld(2, 0); i32(1); op(0x74, 0x6a); set(4);
          ld(2, 0); ld(3, 0); op(0x49);
          iff(() => { get(2); get(1); call(H.tfill); get(4); set(1); get(3); set(0); }, () => { get(3); get(4); call(H.tfill); get(2); set(0); });
          br(again);
        });
        return [I32, I32, I32];
      case 'tflat':      // (text) -> the same with its letters in one place
        ld(0, 4); tee(1); i32(0); op(0x4e); iff(() => { get(0); ret(); });
        get(1); i32(-2); op(0x46); iff(() => { ld(0, 8); ret(); });
        ld(0, 0); call(H.tnew); set(1); get(0); get(1); i32(8); op(0x6a); call(H.tfill);
        st(0, 4, () => i32(-2)); st(0, 8, () => get(1)); mark(0); get(1); return [I32];
      case 'tput':       // (where, short text) -> where it ends
        get(1); i32(8); op(0x6a); set(2); get(0); ld(1, 0); i32(1); op(0x74, 0x6a); set(3); copy(0, 2, 3); get(3); return [I32, I32];
      case 'tcat':       // (text, text) -> both together
        ld(1, 0); op(0x45); iff(() => { get(0); ret(); }); ld(0, 0); op(0x45); iff(() => { get(1); ret(); });
        ld(0, 0); ld(1, 0); op(0x6a); tee(2); i32(JOIN); op(0x4f);
        iff(() => {
          get(2); i32(LONGEST); op(0x4b); iff(() => { call(IMP.bail); op(0x00); });
          i32(16); call(H.alloc); set(3); st(3, 0, () => get(2)); st(3, 4, () => i32(-1)); st(3, 8, () => get(0)); st(3, 12, () => get(1)); get(3); ret();
        });
        get(2); call(H.tnew); tee(3); i32(8); op(0x6a); get(0); call(H.tput); get(1); call(H.tput); op(0x1a); get(3); return [I32, I32];
      case 'tint': {     // (where, int) -> writes it in digits; where it ends
        const digit = (v) => { v(); i32(48); op(0x6a); };
        get(1); i64(100); op(0x54);
        iff(() => {
          get(1); op(0xa7); tee(2); i32(10); op(0x49); iff(() => { get(0); digit(() => get(2)); op(0x3b, 0, 0); get(0); i32(2); op(0x6a); ret(); });
          get(0); get(2); i32(103); op(0x6c); i32(10); op(0x76); tee(3); i32(48); op(0x6a); get(2); get(3); i32(10); op(0x6c, 0x6b); i32(48); op(0x6a); i32(16); op(0x74, 0x72, 0x36, 0, 0);
          get(0); i32(4); op(0x6a); ret();
        });
        get(1); i64(0); op(0x53); iff(() => { get(0); i32(45); op(0x3b, 0, 0); up(0, 2); i64(0); get(1); op(0x7d); set(1); });
        get(1); set(4); loop((again) => { up(0, 2); get(4); i64(10); op(0x80); tee(4); op(0x50, 0x45); brIf(again); });   // how many digits
        get(0); set(3);
        loop((again) => { up(3, -2); get(3); get(1); get(1); i64(10); op(0x80); tee(4); i64(10); op(0x7e, 0x7d, 0xa7); i32(48); op(0x6a, 0x3b, 0, 0); get(4); tee(1); op(0x50, 0x45); brIf(again); });
        get(0); return [I32, I32, I64];
      }
      case 'tfromi':     // (int) -> text
        i32(48); call(H.alloc); tee(1); get(1); i32(8); op(0x6a); get(0); call(H.tint); call(H.tend); return [I32];
      case 'tcati':      // (text, int) -> both together
        ld(0, 0); i32(JOIN - 24); op(0x4f); iff(() => { get(0); get(1); call(H.tfromi); call(H.tcat); ret(); });
        ld(0, 0); i32(1); op(0x74); i32(56); op(0x6a); call(H.alloc); tee(2); get(2); i32(8); op(0x6a); get(0); call(H.tput); get(1); call(H.tint); call(H.tend); return [I32];
      case 'teq':
        get(0); get(1); op(0x46); iff(() => { i32(1); ret(); }); ld(0, 0); ld(1, 0); op(0x47); iff(() => { i32(0); ret(); });
        flat(0); flat(1); ld(0, 0); i32(1); op(0x74); set(2); up(0, 8); up(1, 8); same(0, 1, 2, () => { i32(0); ret(); }); i32(1); return [I32];
      case 'tat':        // (letters at, text, bytes of it) -> are they the same?
        up(1, 8); same(0, 1, 2, () => { i32(0); ret(); }); i32(1); return [];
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
      case 'tslice':     // (text, a, b) -> letters a..b, or 0 if they aren't all there
        get(1); get(2); op(0x56); get(2); ld(0, 0); op(0xad, 0x56, 0x72); iff(() => { i32(0); ret(); });
        get(2); get(1); op(0x7d, 0xa7); tee(3); ld(0, 0); op(0x46); iff(() => { get(0); ret(); });
        flat(0); get(1); op(0xa7); set(4); get(3); call(H.tnew); tee(5); i32(8); op(0x6a); letters(0, 4); get(3); i32(1); op(0x74, 0xfc, 10, 0, 0); get(5); return [I32, I32, I32];
      case 'tstarts': case 'tends':
        ld(1, 0); ld(0, 0); op(0x4b); iff(() => { i32(0); ret(); }); flat(0); flat(1);
        if (name === 'tends') { ld(0, 0); ld(1, 0); op(0x6b); } else i32(0);
        set(2); letters(0, 2); get(1); ld(1, 0); i32(1); op(0x74); call(H.tat); return [I32];
      case 'tfind':      // (text, part) -> where the part first is, or -1
        ld(1, 0); op(0x45); iff(() => { i64(0); ret(); }); ld(1, 0); ld(0, 0); op(0x4b); iff(() => { i64(-1); ret(); });
        flat(0); flat(1); get(1); op(0x2f, 0, 8); set(3); get(0); i32(8); op(0x6a); tee(2); ld(0, 0); ld(1, 0); op(0x6b); i32(1); op(0x74, 0x6a); set(4);
        block((out) => { loop((again) => {
          get(2); get(4); op(0x4b); brIf(out);
          get(2); op(0x2f, 0, 0); get(3); op(0x46); iff(() => { get(2); get(1); ld(1, 0); i32(1); op(0x74); call(H.tat); iff(() => { get(2); get(0); op(0x6b); i32(8); op(0x6b); i32(1); op(0x76, 0xad); ret(); }); });
          up(2, 2); br(again);
        }); });
        i64(-1); return [I32, I32, I32];
      case 'tnext':      // (text in one place, i) -> the character at letter i: one letter, or two that belong together
        letters(0, 1); tee(2); op(0x2f, 0, 0); set(3);
        get(3); i32(0xfc00); op(0x71); i32(0xd800); op(0x46); get(1); i32(1); op(0x6a); ld(0, 0); op(0x49, 0x71);
        iff(() => { get(2); op(0x2f, 0, 2); i32(0xfc00); op(0x71); i32(0xdc00); op(0x46); iff(() => { i32(2); call(H.tnew); tee(3); get(2); op(0x28, 0, 0, 0x36, 0, 8); get(3); ret(); }); });
        get(3); call(H.tone); return [I32, I32];
      case 'tcode':      // (text) -> the number of its first character, or -1 if it's empty
        ld(0, 0); op(0x45); iff(() => { i64(-1); ret(); }); flat(0); get(0); op(0x2f, 0, 8); set(1);
        get(1); i32(0xfc00); op(0x71); i32(0xd800); op(0x46); ld(0, 0); i32(1); op(0x4b, 0x71);
        iff(() => { get(0); op(0x2f, 0, 10); tee(2); i32(0xfc00); op(0x71); i32(0xdc00); op(0x46);
          iff(() => { get(1); i32(0x3ff); op(0x71); i32(10); op(0x74); get(2); i32(0x3ff); op(0x71, 0x72); i32(0x10000); op(0x6a, 0xad); ret(); }); });
        get(1); op(0xad); return [I32, I32];
      case 'tchar':      // (number) -> that character
        get(0); i64(0xd800); op(0x54); iff(() => { get(0); op(0xa7); call(H.tone); ret(); }); get(0); op(0xb9); call(IMP.x_char); return [];
      case 'thash':      // (text in one place) -> its hash: above 0
        ld(0, 4); tee(1); iff(() => { get(1); ret(); });
        ld(0, 0); i32(1); op(0x74); tee(2); op(0xad); set(4); get(0); i32(8); op(0x6a); set(1);
        const stir = (x) => { get(4); x(); op(0x85); i64(MIX); op(0x7e); tee(4); get(4); i64(32); op(0x88, 0x85); set(4); };
        block((out) => { loop((again) => { get(2); i32(8); op(0x4c); brIf(out); stir(() => ld8(1)); up(1, 8); up(2, -8); br(again); }); });
        get(2); iff(() => stir(() => { ld8(1); i32(64); get(2); i32(3); op(0x74, 0x6b, 0xad, 0x86); }));
        get(4); op(0xa7); i32(0x7fffffff); op(0x71); i32(1); op(0x72); set(1); st(0, 4, () => get(1)); get(1); return [I32, I32, I32, I64];

      case 'note':       // (address): remember the 8 bytes around it before they change, if a failure could want them back
        get(0); gget(G_NEW); op(0x49); iff(() => { get(0); i32(-8); op(0x71); call(H.log64); }); return [];
      case 'mnew': i32(24); call(H.alloc); tee(0); i64(0); op(0x37, 0, 0); get(0); i64(0); op(0x37, 0, 8); get(0); i64(0); op(0x37, 0, 16); get(0); return [I32];
      case 'mfind':      // (map, key) -> its entry, or 0
        ld(0, 4); op(0x45); iff(() => { i32(0); ret(); });
        flat(1); get(1); call(H.thash); tee(2); set(3); ld(0, 8); i32(1); op(0x74); i32(1); op(0x6b); set(4);
        loop((again) => {
          ld(0, 16); get(3); get(4); op(0x71); i32(2); op(0x74, 0x6a, 0x28, 2, 0); tee(5); op(0x45); iff(() => { i32(0); ret(); });
          up(3, 1); ld(0, 20); get(5); i32(4); op(0x74, 0x6a); i32(16); op(0x6b); tee(5); op(0x28, 2, 4); get(2); op(0x47); brIf(again);
          block((differs) => {
            ld(5, 0); tee(6); op(0x28, 2, 0); ld(1, 0); op(0x47); brIf(differs);
            ld(1, 0); i32(1); op(0x74); set(7); up(6, 8); get(1); i32(8); op(0x6a); set(8); same(6, 8, 7, () => br(differs)); get(5); ret();
          });
          br(again);
        });
        op(0x00); return [I32, I32, I32, I32, I32, I32, I32];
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
              ld(5, 4); set(9); loop((next) => { get(3); get(9); get(8); op(0x71); i32(2); op(0x74, 0x6a); tee(10); op(0x28, 2, 0); up(9, 1); brIf(next); });
              st(10, 0, () => { get(7); get(4); op(0x6b); i32(4); op(0x76); });
            });
          });
          up(5, 16); br(again);
        }); });
        get(0); call(H.note); get(0); i32(8); op(0x6a); call(H.note); get(0); i32(16); op(0x6a); call(H.note);
        st(0, 4, () => { get(7); get(4); op(0x6b); i32(4); op(0x76); }); st(0, 8, () => get(1)); st(0, 16, () => get(3)); st(0, 20, () => get(4));
        return [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32];
      case 'madd':       // (map, a key that isn't in it) -> a new entry, its value still to be stored
        flat(1); get(1); call(H.thash); set(2); mark(0);
        ld(0, 4); ld(0, 8); op(0x46); iff(() => { get(0); call(H.mroom); });
        get(0); call(H.note); st(0, 0, () => { ld(0, 0); i32(1); op(0x6a); }); ld(0, 4); i32(1); op(0x6a); set(3); st(0, 4, () => get(3));
        ld(0, 8); i32(1); op(0x74); i32(1); op(0x6b); set(4); get(2); set(5);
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
  V.wasmText = { TYPES, helper, constant, JOIN };
})(globalThis.Sprout = globalThis.Sprout || {});
