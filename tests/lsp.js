// The language server: a conversation with `sprout lsp`, then random questions about real programs.
//   node tests/lsp.js [count] [seed]
// Renaming is the strongest check: whatever is renamed, the program must print exactly the same,
// or the rename must be refused. Damaged programs must never crash it or lose what's before the damage.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const { pathToFileURL } = require('url');
const S = require('../src/load.js');
const COUNT = Number(process.argv[2] || 150); let seed = Number(process.argv[3] || 1);
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return Math.floor((seed / 0x80000000) * n); };
let wrong = 0, checks = 0;
const ok = (what, cond, more) => { checks++; if (!cond) { wrong++; console.log(`WRONG ${what}${more === undefined ? '' : `\n  ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); } };
const root = path.join(__dirname, '..'), ex = path.join(root, 'examples');

// ---- a conversation ----
async function talk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout lsp é-')), file = (n) => path.join(dir, n), uri = (n) => pathToFileURL(file(n)).href;
  const SHAPES = '# Shapes on a page.\nstruct Box { w: int, h: int }\n# How much a box covers.\nfn area(b: Box) -> int { b.w * b.h }\nenum Kind { Big, Small(size: int) }\n';
  const MAIN = 'import shapes\n\nfn total(xs: [shapes.Box]) -> int {\n  var sum = 0\n  for x in xs { sum += shapes.area(x) }\n  sum\n}\nlet one = shapes.Box { w: 2, h: 3 }\nlet boxes = [one]\nprint("é", total(boxes), one.w)\n';
  fs.writeFileSync(file('shapes.spr'), SHAPES); fs.writeFileSync(file('main.spr'), MAIN);
  const p = cp.spawn(process.execPath, [path.join(root, 'bin', 'sprout'), 'lsp'], { env: { ...process.env, SPROUT_CACHE: path.join(dir, 'cache') } });
  let buf = Buffer.alloc(0), id = 0, errText = ''; const waiting = new Map(), notes = [], wants = [];
  p.stderr.on('data', (d) => { errText += d; });
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n'); if (h < 0) return;
      const n = Number(/Content-Length: (\d+)/.exec(buf.toString('latin1', 0, h))[1]); if (buf.length < h + 4 + n) return;
      const m = JSON.parse(buf.toString('utf8', h + 4, h + 4 + n)); buf = buf.subarray(h + 4 + n);
      if (m.id !== undefined && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else { notes.push(m); for (const w of [...wants]) if (w.test(m)) { wants.splice(wants.indexOf(w), 1); w.ok(m); } }
    }
  });
  const put = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })), all = Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b]), cut = all.length >> 1; p.stdin.write(all.subarray(0, cut)); p.stdin.write(all.subarray(cut)); };
  const limit = (pr, what) => Promise.race([pr, new Promise((_, no) => setTimeout(() => no(new Error(`no answer: ${what}\n${errText}`)), 20000).unref())]);
  const raw = (method, params) => limit(new Promise((r) => { waiting.set(++id, r); put({ id, method, params }); }), method);
  const req = async (method, params) => { const m = await raw(method, params); if (m.error) throw new Error(`${method}: ${m.error.message}`); return m.result; };
  const note = (method, params) => put({ method, params });
  const problems = (n, act) => { const w = limit(new Promise((r) => wants.push({ ok: r, test: (m) => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri(n) })), 'diagnostics'); act(); return w.then((m) => m.params.diagnostics); };
  let text = MAIN, version = 1;
  const P = (needle, plus = 0, t = text) => { const o = t.indexOf(needle) + plus, b = t.slice(0, o).split('\n'); if (o < plus) throw new Error('no ' + needle); return { line: b.length - 1, character: b[b.length - 1].length }; };
  const D = (n, extra) => ({ textDocument: { uri: uri(n) }, ...extra });
  const change = (contentChanges) => problems('main.spr', () => note('textDocument/didChange', { textDocument: { uri: uri('main.spr'), version: ++version }, contentChanges }));
  const labels = (l) => l.map((x) => x.label);

  const init = await req('initialize', { rootUri: pathToFileURL(dir).href, capabilities: {} });
  ok('it says what it can do', ['hoverProvider', 'definitionProvider', 'renameProvider', 'completionProvider', 'inlayHintProvider'].every((k) => init.capabilities[k]));
  note('initialized', {});
  ok('a program without mistakes', (await problems('main.spr', () => note('textDocument/didOpen', { textDocument: { uri: uri('main.spr'), languageId: 'sprout', version: 1, text } }))).length === 0);
  const hover = async (pos) => ((await req('textDocument/hover', D('main.spr', { position: pos }))) || { contents: { value: '' } }).contents.value;
  ok('hover: a function from another file, with its comment', /fn shapes\.area\(b: Box\) -> int[^]*How much a box covers\./.test(await hover(P('area(x)'))), await hover(P('area(x)')));
  ok('hover: a type worked out by the compiler', /let boxes: \[shapes\.Box\]|let boxes: \[Box\]/.test(await hover(P('boxes))'.slice(0, 5), 0))), await hover(P('boxes')));
  ok('hover: a loop variable', /for x: /.test(await hover(P('x in xs'))));
  ok('hover: a field, after a letter with an accent', /Box\.w: int/.test(await hover(P('one.w', 4))), await hover(P('one.w', 4)));
  ok('hover: a built-in', /print\(/.test(await hover(P('print'))));
  const def = (pos) => req('textDocument/definition', D('main.spr', { position: pos }));
  let d = await def(P('area(x)')); ok('definition in another file', d.uri === uri('shapes.spr') && d.range.start.line === 3 && d.range.start.character === 3, d);
  d = await def(P('sum\n')); ok('definition of a variable', d.uri === uri('main.spr') && d.range.start.line === 3, d);
  d = await def(P('shapes.area')); ok('definition of a module', d.uri === uri('shapes.spr') && d.range.start.line === 0, d);
  const refs = await req('textDocument/references', D('main.spr', { position: P('Box {'), context: { includeDeclaration: true } }));
  ok('references across files', refs.length === 4 && refs.filter((r) => r.uri === uri('shapes.spr')).length === 2, refs);
  ok('highlights stay in the file', (await req('textDocument/documentHighlight', D('main.spr', { position: P('sum') }))).length === 3);
  const ren = await req('textDocument/rename', D('main.spr', { position: P('area(x)'), newName: 'size' }));
  ok('rename across files', ren.changes[uri('main.spr')].length === 1 && ren.changes[uri('shapes.spr')].length === 1, ren);
  for (const [to, why] of [['xs', /already used/], ['if', /can't be a name/], ['2x', /can't be a name/], ['int', /type's name/]]) { const r = await raw('textDocument/rename', D('main.spr', { position: P('sum'), newName: to })); ok(`rename to ${to} is refused`, r.error && why.test(r.error.message), r); }
  ok('built-ins keep their names', !!(await raw('textDocument/prepareRename', D('main.spr', { position: P('print') }))).error);
  const hints = await req('textDocument/inlayHint', D('main.spr', { range: { start: { line: 0, character: 0 }, end: { line: 99, character: 0 } } }));
  ok('hints: the type of boxes', hints.length === 1 && /Box\]/.test(hints[0].label), hints);
  const sym = await req('textDocument/documentSymbol', D('main.spr')); ok('outline', sym.map((s) => s.name).join() === 'total,one,boxes', sym);
  ok('colours', (await req('textDocument/semanticTokens/full', D('main.spr'))).data.length > 50);
  ok('nothing to format', (await req('textDocument/formatting', D('main.spr', { options: {} }))).length === 0);

  // typing: only what changed is sent, and the code can't be read half of the time
  const type = (at, s) => { const r = { start: at, end: at }, b = text.split('\n'); b[at.line] = b[at.line].slice(0, at.character) + s + b[at.line].slice(at.character); text = b.join('\n'); return change([{ range: r, text: s }]); };
  const end = { line: 10, character: 0 };
  let ds = await type(end, 'let q = shapes.'); ok('half a line is a mistake', ds.length === 1 && ds[0].range.start.line === 10, ds);
  const comp = async (pos) => labels(await req('textDocument/completion', D('main.spr', { position: pos })));
  ok('completion: what a module has', (await comp(P('q = shapes.', 11))).sort().join() === 'Box,Kind,area', await comp(P('q = shapes.', 11)));
  await type(P('q = shapes.', 11), 'Kind.'); ok('completion: the cases of an enum', (await comp(P('shapes.Kind.', 12))).join() === 'Big,Small');
  text = MAIN; await change([{ text }]);
  await type(P('{ sum += ', 2), 'if x. '); ok('completion: fields, inside a loop', (await comp(P('if x.', 5))).join() === 'w,h', await comp(P('if x.', 5)));
  text = MAIN; await change([{ text }]);
  await type(P('  sum\n'), '  su'); { const c = await comp(P('  su  sum', 4)); ok('completion: names in scope', ['sum', 'xs', 'total', 'boxes', 'print', 'while'].every((n) => n === 'boxes' || c.includes(n)) && !c.includes('x'), c.slice(0, 20)); }
  text = MAIN; await change([{ text }]);
  await type(end, 'total('); { const s = await req('textDocument/signatureHelp', D('main.spr', { position: P('\ntotal(', 7) })); ok('signature', s && /^fn total\(xs: \[shapes\.Box\]\) -> int/.test(s.signatures[0].label) && s.activeParameter === 0, s); }
  text = MAIN; await change([{ text }]);
  ds = await type(end, 'print(bxes)'); ok('a mistake, with a suggestion', ds.length === 1 && /did you mean `boxes`/.test(ds[0].message), ds);
  const fix = await req('textDocument/codeAction', D('main.spr', { range: ds[0].range, context: { diagnostics: ds } })); ok('the fix for it', fix.length === 1 && fix[0].edit.changes[uri('main.spr')][0].newText === 'boxes', fix);
  ds = await change([{ text: MAIN + 'fn broken( {\n}\nfn fine() { nope() }\nlet s = "abc\n' }]); ok('each broken part is reported', ds.length === 2, ds);

  // a file that's open counts, not the one on disk
  text = MAIN; await change([{ text }]);
  ds = await problems('main.spr', () => note('textDocument/didOpen', { textDocument: { uri: uri('shapes.spr'), languageId: 'sprout', version: 1, text: SHAPES.replace('area', 'surface') } })); ok('changes in an open module count at once', ds.length === 1 && /no function 'area'/.test(ds[0].message), ds);
  ds = await problems('main.spr', () => note('textDocument/didClose', { textDocument: { uri: uri('shapes.spr') } })); ok('and stop counting when it closes', ds.length === 0, ds);
  text = 'import math\nprint(math.gcd(4, 6))\n'; await change([{ text }]); d = await def(P('gcd')); ok('definition in the library opens a real file', d && fs.readFileSync(new URL(d.uri), 'utf8').split('\n')[d.range.start.line].includes('gcd'), d);
  ok("the library can't be renamed", !!(await raw('textDocument/rename', D('main.spr', { position: P('gcd'), newName: 'zz' }))).error);
  // a library that the project uses: known like a file of one's own, but not anybody's to change
  const lib = path.join(dir, 'libs', 'greet'); fs.mkdirSync(lib, { recursive: true }); const GREET = '# Says hello.\nfn hello(name: str) -> str { "Hello, " + name }\n';
  fs.writeFileSync(path.join(lib, 'greet.spr'), GREET); fs.writeFileSync(path.join(lib, 'sprout.json'), '{ "name": "greet", "main": "greet.spr" }\n'); fs.writeFileSync(file('sprout.json'), '{ "main": "main.spr", "uses": { "greet": { "from": "./libs/greet" } } }\n');
  const LIB = 'import greet\nlet hello = greet.hello("you")\nprint(hello)\n', inLib = pathToFileURL(path.join(lib, 'greet.spr')).href; text = LIB; ds = await change([{ text }]);
  ok('a library is found', ds.length === 0, ds); ok('hover: what a library has', /fn greet\.hello\(name: str\) -> str[^]*Says hello\./.test(await hover(P('hello("you'))), await hover(P('hello("you')));
  d = await def(P('hello("you')); ok('definition in a library', d && d.uri === inLib && d.range.start.line === 1, d);
  { const r = await raw('textDocument/rename', D('main.spr', { position: P('hello("you'), newName: 'hi' })); ok("a library's names stay", r.error && /belongs to the library/.test(r.error.message), r); }
  { const r = await req('textDocument/rename', D('main.spr', { position: P('hello ='), newName: 'words' })); ok('names of my own do not', Object.keys(r.changes).join() === uri('main.spr') && r.changes[uri('main.spr')].length === 2, r); }
  { const l = await req('textDocument/references', D('main.spr', { position: P('hello("you'), context: { includeDeclaration: true } })); ok('references: in my own files', l.every((x) => x.uri === uri('main.spr') || x.uri === inLib) && l.filter((x) => x.uri === uri('main.spr')).length === 1, l); }
  fs.writeFileSync(file('sprout.json'), '{ "main": '); ds = await change([{ text: LIB + '\n' }]); ok('somebody is writing sprout.json just now', ds.length > 0 && /no module|greet/.test(ds[0].message), ds); fs.writeFileSync(file('sprout.json'), '{ "main": "main.spr" }\n');
  ds = await change([{ text: LIB }]); ok('a library that is gone', ds.length > 0 && /sprout add greet/.test(ds[0].message), ds);
  ok('an unknown request gets an error, not silence', (await raw('textDocument/nonsense', D('main.spr'))).error.code === -32601);
  ok('an unknown file gets nothing', (await req('textDocument/hover', D('gone.spr', { position: end }))) === null);
  await req('shutdown'); note('exit'); const code = await limit(new Promise((r) => p.on('exit', r)), 'exit');
  ok('it stops when told to', code === 0); ok('it had nothing to complain about', errText === '', errText);
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- random questions ----
const host = { files: () => new Map(), library: () => null, readFile: () => null };
const E = require('../src/editor.js')(S, host);
const files = [ex, path.join(root, 'std'), path.join(root, 'std', 'checked')].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.spr')).map((f) => path.join(d, f)));
const LANG = new Set(['int', 'float', 'bool', 'str', 'bytes', 'any', 'map', 'void', 'file', 'ptr']);
async function output(src) {
  const lines = [];
  try { const r = await S.run(src, { official: true, wasm: false, fs: S.memoryFS(Object.fromEntries(Object.entries(S.SAMPLE_FILES || {}).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, 'base64'))]))), out: (s) => lines.push(s) }); if (r.errors.length) lines.push(...r.errors.map((e) => e.message)); } catch (e) { lines.push(String(e.message || e)); }
  return lines.join('\n').replace(/\d+(\.\d+)? ms/g, 'N ms');
}
const offsetOf = (text, t) => t.pos, posOf = (t) => ({ line: t.line - 1, character: t.col - 1 });
const apply = (text, edits) => { const L = text.split('\n'); for (const e of [...edits].sort((a, b) => b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character)) { const { start, end } = e.range; L[start.line] = L[start.line].slice(0, start.character) + e.newText + L[start.line].slice(end.character); } return L.join('\n'); };

async function questions() {
  let renamed = 0, refused = 0, completed = 0, damaged = 0; const missed = [], slowest = [0, ''], before = new Map();
  const programs = files.filter((f) => path.dirname(f) === ex);
  for (let k = 0; k < COUNT; k++) {
    const f = programs[rnd(programs.length)], text = fs.readFileSync(f, 'utf8'), name = path.basename(f); E.forget();
    const L = E.look(f, text), refs = [...L.refs()].filter(([, d]) => d.path === f); if (!refs.length) continue;
    // rename: to a new name, or to one that's in use somewhere
    const [i, d] = refs[rnd(refs.length)], t = L.ix.toks[i], others = [...new Set(L.ix.decls.map((x) => x.name))], fresh = rnd(3) > 0, to = fresh ? (d.kind === 'struct' ? 'Qq_' : 'qq_') + k : others[rnd(others.length)];
    try {
      const edits = E.rename(f, text, posOf(t), to);
      if (edits.size) {
        const after = apply(text, edits.get(f)); renamed++;
        if (!before.has(f)) before.set(f, await output(text));
        const a = before.get(f), b = await output(after), un = (s) => s.replace(new RegExp(`\\b(${to}|${d.name})\\b`, 'g'), '*');   // printed structs and broken contracts show names
        if (!/now\(|random\(|type_name|fields\(/.test(text)) ok(`${name}: rename ${d.kind} ${d.name} (line ${t.line}) to ${to}`, un(a) === un(b), `${a.slice(0, 200)}\n  -- after\n  ${b.slice(0, 200)}`);
      }
    } catch (e) { if (!e.plain) { ok(`${name}: rename ${d.name} to ${to}`, false, e.stack); continue; } refused++; if (fresh && d.kind !== 'result' && !/type isn't known|syntax|rename the file|outside Sprout/.test(e.message)) ok(`${name}: a new name for ${d.kind} ${d.name} (line ${t.line}) is fine`, false, e.message); }
    // completion: take a name out, or leave only the start of it, and it must be offered
    const [ui, ud] = refs[rnd(refs.length)], u = L.ix.toks[ui], prev = (L.ix.toks[ui - 1] || {}).type, keep = rnd(2);
    if (!(ud.line === u.line - 1 && ud.col === u.col - 1) && !['struct', 'fn', 'let'].includes(prev)) {
      const o = offsetOf(text, u), cut = text.slice(0, o + keep) + (rnd(2) ? text.slice(u.end) : text.slice(text.indexOf('\n', u.end) < 0 ? text.length : text.indexOf('\n', u.end)));
      const next = L.ix.toks[ui + 1].type;
      E.forget(); const t0 = performance.now(), got = E.complete(f, cut, { line: u.line - 1, character: u.col - 1 + keep }); const ms = performance.now() - t0; if (ms > slowest[0]) { slowest[0] = ms; slowest[1] = name; }
      completed++; if (!got.some((x) => x.label === u.value) && !(next === ':' && ud.kind === 'field')) missed.push(`${name}:${u.line}: ${ud.kind} ${u.value}${keep ? ' (one letter typed)' : ''}`);
    }
    // damage: drop, double or cut something, and ask everything
    const toks = L.ix.toks, x = toks[rnd(toks.length - 1)], how = rnd(4), hurt = how === 0 ? text.slice(0, x.pos) + text.slice(x.end) : how === 1 ? text.slice(0, x.end) + text.slice(x.pos) : how === 2 ? text.slice(0, x.pos) : text.slice(0, x.pos) + '"{(['[rnd(4)] + text.slice(x.pos);
    try {
      E.forget(); damaged++;
      const at = { line: x.line - 1, character: x.col - 1 }, X = E.look(f, hurt), lines = hurt.split('\n');
      for (const p of E.problems(f, hurt)) ok(`${name}: a mistake is shown somewhere real`, p.range.start.line >= 0 && p.range.end.line < lines.length && p.range.end.character <= lines[p.range.end.line].length + 1 && p.range.start.character <= p.range.end.character, p);
      E.hover(f, hurt, at); E.definition(f, hurt, at); E.references(f, hurt, at); E.complete(f, hurt, at); E.signature(f, hurt, at); E.symbols(f, hurt); E.hints(f, hurt, { start: at, end: { line: 1e9, character: 0 } }); E.fixes(f, hurt, { start: { line: 0 }, end: { line: 1e9 } });
      for (const [l, c, n] of E.colours(f, hurt)) if (!(c >= 0 && n > 0 && c + n <= lines[l].length)) { ok(`${name}: colours stay on their line`, false, [l, c, n]); break; }
      ok(`${name}: what's kept hasn't moved`, X.ix.toks.every((q) => q.type !== 'ident' || q.pos >= hurt.length || hurt.slice(q.pos, q.end) === q.value));
    } catch (e) { ok(`${name}: damaged at line ${x.line} (${how})`, false, e.stack); }
  }
  ok(`completion offers what was there (${completed - missed.length} of ${completed})`, missed.length <= completed * 0.03, missed.slice(0, 15).join('\n  '));
  return `${renamed} renames kept the program the same, ${refused} refused, ${completed - missed.length} of ${completed} completions had the name that was there (slowest ${Math.round(slowest[0])} ms), ${damaged} damaged programs`;
}

// what a rename must refuse, and what it must not touch
function refusals() {
  const no = (what, src, needle, to, why) => { E.forget(); const o = src.indexOf(needle), b = src.slice(0, o).split('\n'); let m = 'it was done'; try { E.rename('/x/a.spr', src, { line: b.length - 1, character: b[b.length - 1].length }, to); } catch (e) { m = e.message; } ok(`refused: ${what}`, why.test(m), m); };
  no('a field used on a value of unknown type', 'struct P { x: int }\nfn f(p) { p.x }\nprint(f(P { x: 1 }))\n', 'x: int', 'y', /type isn't known/);
  no('a function from C', 'extern fn puts(s: str) -> int\nunsafe { puts("hi") }\n', 'puts', 'say', /outside Sprout/);
  no('a name that would be hidden further in', 'let a = 1\nfn f() -> int { let b = 2\n a + b }\nprint(f())\n', 'a = 1', 'b', /already used/);
  no('a name that would hide another', 'let a = 1\nfn f() -> int { let b = 2\n a + b }\nprint(f())\n', 'b = 2', 'a', /already used/);
  no('a built-in the file uses', 'fn f(n: int) -> int { n }\nprint(f(1), len([1]))\n', 'f(n', 'len', /already used/);
  no('a program with a mistake in it', 'let a = 1\nprint(a)\nfn g( {\n', 'a = 1', 'b', /syntax errors/);
}

// inside a match, the cases of what's matched, however little of it is there
function cases() {
  const H = 'enum Shape { Dot, Circle(r: float), Box(w: float, h: float) }\nfn area(s: Shape) -> float {\n';
  for (const [t, want] of [['  match s {\n    D| => 0.0\n    _ => 1.0\n  }\n}\n', 1], ['  match s {\n    |\n  }\n}\n', 1], ['  match s {\n    Dot => 0.0\n    C|\n  }\n}\n', 1], ['  match s { Dot => 0.0, C|\n}\n', 1], ['  match s {\n    Shape.|\n  }\n}\n', 1], ['  match s {\n    Shape.C|\n  }\n}\n', 1],
    ['  match s {\n    Circle(rad) => 2.0 * r|\n  }\n}\n', 0], ['  match s { Dot => 0.0, Circle(rad) => r|\n}\n', 0], ['  let rad = 1\n  D|\n  0.0\n}\n', 0]]) {
    E.forget(); const s = H + t, o = s.indexOf('|'), b = s.slice(0, o).split('\n'), l = E.complete('/x/a.spr', s.replace('|', ''), { line: b.length - 1, character: b[b.length - 1].length }).map((x) => x.label);
    ok(`cases offered in ${JSON.stringify(t)}`, want ? ['Dot', 'Circle', 'Box'].every((c) => l.includes(c)) && !l.includes('s') : l.includes('rad') && !l.includes('Circle'), l.slice(0, 12));
  }
}

(async () => {
  await talk(); refusals(); cases();
  // every name in every program and library module means something
  let names = 0; for (const f of files) {
    const L = E.look(f, fs.readFileSync(f, 'utf8')), refs = L.refs(); ok(`${path.basename(f)} is read without mistakes`, !L.ix.errors.length);
    L.ix.toks.forEach((t, i) => { if (t.type === 'ident' && L.ix.fields.has(i) && !refs.has(i) && L.unknown.every((u) => u.i !== i)) ok(`${path.basename(f)}:${t.line}: .${t.value} is known`, false); if (refs.has(i)) { names++; if (refs.get(i).name !== t.value) ok(`${path.basename(f)}:${t.line}: ${t.value}`, false, refs.get(i).name); } });
  }
  const s = await questions();
  console.log(`lsp: ${checks} checks, ${names} names known, ${s}, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
})().catch((e) => { console.log(e.stack || e); process.exit(1); });
