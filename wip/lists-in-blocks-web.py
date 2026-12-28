# src/longer.js in WebAssembly (run once, in nf/f4)
D=__import__('sys').argv[1].rstrip('/') + '/'
def sub(f, pairs):
    s=open(D+f).read()
    for a,b in pairs:
        assert s.count(a)==1,(f,s.count(a),a[:90])
        s=s.replace(a,b)
    open(D+f,'w').write(s)
sub('src/llvm.js',[("`apart` is -1 if the\n   block adds","apart is -1 if the\n   block adds")])
sub('src/longer.js',[
 ("  const known = new WeakMap(); let made = 0;\n","  const known = new WeakMap(); let made = 0; V.apart = 0;\n"),
 ("    if (V.noLonger) return f(); const undo = [], seen = new Set();\n","    if (V.noLonger) return f(); const undo = [], seen = new Set(), was = V.apart; let apart = 0;\n"),
 ("      if (to.some(Array.isArray)) { undo.push([n, at, n[at]]); n[at] = to.flat(); }\n","      if (to.some(Array.isArray)) { undo.push([n, at, n[at]]); n[at] = to.flat(); for (const x of to) if (Array.isArray(x)) apart = Math.max(apart, x.apart); }\n"),
 ("    try { return f(); } finally { for (const [n, at, was] of undo) n[at] = was; }\n","    V.apart = apart;      // how many places apart the blocks need\n    try { return f(); } finally { V.apart = was; for (const [n, at, list] of undo) n[at] = list; }\n"),
 ("    return [...(a ? [put(a, range.lo)] : []), ...(b ? [put(b, range ? range.hi : call('len', [ident(s.iter.rec)], INT))] : []),\n","    const out = [...(a ? [put(a, range.lo)] : []), ...(b ? [put(b, range ? range.hi : call('len', [ident(s.iter.rec)], INT))] : []),\n"),
 ("then: block(quick), else: block([slow]), condFails: false, ty: VOID })] : quick)];\n","then: block(quick), else: block([slow]), condFails: false, ty: VOID })] : quick)];\n    out.apart = steady ? 0 : lists.length; return out;\n"),
])
sub('src/wasm.js',[
 ("    const lost = () => { if (env.anyText) { i32(0); gset(G_KEEP); } };   // the undo log moved to the end of memory: nothing there can go\n","    const lost = () => { if (env.anyText) { i32(0); gset(G_KEEP); } };   // the undo log moved to the end of memory: nothing there can go\n    // in `ahead` and `added`: note what's in so many places (n) from the one after the last (4) on. A pop may have left it there, for a failure to bring back\n    const old = (n) => { get(3); get(0); op(0x28, 2, 8); gget(G_NEW); op(0x49, 0x71, 0x04, EMPTY); get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); tee(6); get(n); i32(3); op(0x74, 0x6a); set(5); each(6, 5, 8, () => { get(6); call(H.log64); }); op(0x0b); };\n"),
 ("  // Memory: [0, LOG0) unused, [LOG0, LOG_END) the undo log (16 bytes an entry), then the text in the program, then the heap.\n  const LOG0 = 64, LOG_END = LOG0 + 16 * 65536, HEAP0 = LOG_END;\n",
  "  // Memory: [0, LOG0) mostly unused, [LOG0, LOG_END) the undo log (16 bytes an entry), then the places apart that longer.js speaks of, if the program needs any, the text in the program, and the heap.\n  // VIEWS: the headers of the lists that `$room` gives. There are never two such loops under way at once.\n  const VIEWS = 64, LOG0 = VIEWS + 16 * V.AHEAD.lists, LOG_END = LOG0 + 16 * 65536, HEAP0 = LOG_END;\n"),
 ("'tidydone', 'grow', 'newarr',","'tidydone', 'grow', 'widen', 'ahead', 'added', 'newarr',"),
 ("    const texts = new Map(); let textEnd = HEAP0;   // the text in the program -> where it lies\n","    const TEXT0 = HEAP0 + 8 * V.AHEAD.few * V.apart, texts = new Map(); let textEnd = TEXT0;   // the text in the program -> where it lies\n"),
 ("tidydone: [[], []], grow: [[I32, I32], [I32]], ","tidydone: [[], []], grow: [[I32, I32], [I32]], widen: [[I32, I32], []], ahead: [[I32, I32, I32, I32], [I32]], added: [[I32, I32, I32, I32], []], "),
 ("section(11, vec([[0x00, 0x41, ...sleb(HEAP0), 0x0b,","section(11, vec([[0x00, 0x41, ...sleb(TEXT0), 0x0b,"),
 ("            if (c.name === 'push' || c.name === 'pop') {\n              if (!T.isArr(a[0].ty)) throw","            if (c.name === '$room' || c.name === '$longer' || c.name === '$same') { if (!T.isArr(a[0].ty)) throw new Skip('a list of another kind', e); if (c.name !== '$same') changes(a[0]); a.forEach(ex); return; }\n            if (c.name === 'push' || c.name === 'pop') {\n              if (!T.isArr(a[0].ty)) throw"),
 ("['len', 'has', 'code', 'starts_with', 'ends_with', 'find', 'push', 'pop', 'sort', 'remove', ...V.FROM_BYTES.keys()","['len', 'has', 'code', 'starts_with', 'ends_with', 'find', 'push', 'pop', 'sort', 'remove', '$room', '$longer', '$same', ...V.FROM_BYTES.keys()"),
 ("        if (n === 'sort') {   // ints here,","""        // A loop that makes a list longer, a block of its rounds at a time (longer.js). `$room`: a list whose place number `from` is where the first of the block's numbers goes. (Where that's before the
        // list's own first place, its address goes round past 0, and back when the place is looked up)
        if (n === '$same') { expr(args[0]); expr(args[1]); op(0x46); return; }
        if (n === '$room' || n === '$longer') {
          const last = args[args.length - 1].value, noted = args[0].kind === 'Ident' && quiet(args[0].rec) ? 0 : 1, word = (e) => { as(e, I64); op(0xa7); };
          if (n === '$longer') {
            const a = newLocal(I32); expr(args[0]); set(a);
            if (last) { get(a); expr(args[1]); op(0x28, 2, 8); word(args[2]); op(0x41, 3, 0x74, 0x6a); word(args[3]); op(0x41, noted); call(H.added); return; }
            if (noted) { get(a); gget(G_NEW); op(0x49, 0x04, EMPTY); labels.push(null); get(a); call(H.log32); end(); }
            get(a); get(a); op(0x28, 2, 0); word(args[3]); op(0x6a, 0x36, 2, 0); return;
          }
          const j = Number(args[3].value), h = VIEWS + 16 * j, from = newLocal(I32), p = newLocal(I32), put = (off, f) => { op(0x41, ...sleb(h)); f(); op(0x36, 2, off); };
          word(args[1]); set(from); expr(args[0]); word(args[2]); tee(p); op(0x41, ...sleb(last ? HEAP0 + 8 * V.AHEAD.few * j : 0), 0x41, noted); const many = newLocal(I32); get(p); set(many); call(H.ahead); set(p);
          for (const off of [0, 4]) put(off, () => { get(from); get(many); op(0x6a); }); put(8, () => { get(p); get(from); op(0x41, 3, 0x74, 0x6b); }); put(NOTED, () => op(0x41, 0)); op(0x41, ...sleb(h)); return;
        }
        if (n === 'sort') {   // ints here,"""),
 ("      if (s.edge || (nest && nest.second) ||","      if (s.edge || s.blocks || (nest && nest.second) ||"),
 ("          else if (ctx.v !== undefined) { get(ctx.h); get(ctx.v); op(0x7d, 0x42,","          else if (ctx.v !== undefined) { if (s.left) as(s.left, I64); else get(ctx.h); get(ctx.v); op(0x7d, 0x42,"),
 ("      case 'note64': case 'note8':      // (header, address, stride):","""      case 'widen':     // (header, how many): room for that many numbers in all, or more
        locals = [I32, I32];        // 2: twice the room there was, 3: new data
        get(0); op(0x28, 2, 4); i32(1); op(0x74); tee(2); i32(4); get(2); i32(4); op(0x4f, 0x1b); tee(2); get(1); get(2); get(1); op(0x4f, 0x1b); set(1);
        if (env.anyText) { get(0); gget(G_KEEP); op(0x49, 0x04, EMPTY); get(0); gset(G_KEEP); op(0x0b); }
        get(1); i32(3); op(0x74); call(H.alloc); tee(3); get(0); op(0x28, 2, 8); get(0); op(0x28, 2, 0); i32(3); op(0x74, 0xfc, 10, 0, 0);
        get(0); gget(G_NEW); op(0x49, 0x04, EMPTY); get(0); i32(4); op(0x6a); call(H.log32); get(0); i32(8); op(0x6a); call(H.log32); op(0x0b);
        get(0); get(1); op(0x36, 2, 4); get(0); get(3); op(0x36, 2, 8); break;
      case 'ahead':     // (header, n, a place apart or 0, does a failure have to put something back?) -> where the next n numbers of this list go (see longer.js)
        locals = [I32, I32, I32];   // 4: its length, 5: is there room?, 6: here
        get(0); op(0x28, 2, 0); set(4); get(0); op(0x28, 2, 4); get(4); op(0x6b); get(1); op(0x4f); set(5); get(3); get(0); gget(G_NEW); op(0x49, 0x71); set(3);
        get(2); op(0x04, EMPTY); get(3); get(5); op(0x45, 0x72, 0x04, EMPTY); get(2); op(0x0f, 0x0b, 0x0b);
        get(5); op(0x45, 0x04, EMPTY); get(0); get(4); get(1); op(0x6a); call(H.widen);
        op(0x05); old(1); op(0x0b); get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); break;
      case 'added': {   // (header, where they are, n, does a failure have to put something back?): the list has these now
        locals = [I32, I32, I32];   // as in `ahead`
        get(2); op(0x45, 0x04, EMPTY, 0x0f, 0x0b); get(0); op(0x28, 2, 0); set(4); get(3); get(0); gget(G_NEW); op(0x49, 0x71); set(3);
        const next = () => { get(0); op(0x28, 2, 8); get(4); i32(3); op(0x74, 0x6a); }; get(1); next(); op(0x47, 0x04, EMPTY);
        get(0); op(0x28, 2, 4); get(4); op(0x6b); get(2); op(0x49, 0x04, EMPTY); get(0); get(4); get(2); op(0x6a); call(H.widen); op(0x05); old(2); op(0x0b);
        next(); get(1); get(2); i32(3); op(0x74, 0xfc, 10, 0, 0, 0x0b);
        get(3); op(0x04, EMPTY); get(0); call(H.log32); op(0x0b); get(0); get(4); get(2); op(0x6a, 0x36, 2, 0); break;
      }
      case 'note64': case 'note8':      // (header, address, stride):"""),
])
