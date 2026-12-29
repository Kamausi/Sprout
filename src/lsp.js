// `sprout lsp`: the Language Server Protocol over stdin and stdout, for any editor that speaks it.
// Everything about Sprout itself is in editor.js; this file only talks, and knows which files are open.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { fileURLToPath, pathToFileURL } = require('url');
const { cacheDir } = require('./native.js'), packages = require('./packages.js');

const COLOURS = ['namespace', 'type', 'struct', 'enum', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'function', 'keyword', 'comment', 'string', 'number'];
const SYNC = 2;                                   // the editor sends only what changed

function serve(S, input, output, exit, delay = 120) {
  const open = new Map();                         // path -> { uri, text, version }
  let root = process.cwd(), stopping = false, timer = null, ask = 0;
  const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); output.write(`Content-Length: ${b.length}\r\n\r\n`); output.write(b); };
  const toPath = (uri) => { try { return uri.startsWith('file:') ? fileURLToPath(uri) : uri; } catch { return uri; } };
  const onDisk = (p) => path.isAbsolute(p);
  const toUri = (p) => (open.has(p) ? open.get(p).uri : onDisk(p) ? pathToFileURL(p).href : p);

  const E = require('./editor.js')(S, {
    // the .spr files beside this one, as they are in the editor if they're open there, and those of the libraries that its project uses (lib: true)
    files(p) {
      const out = new Map(); if (!onDisk(p)) return out;
      const dir = path.dirname(p); let names = []; try { names = fs.readdirSync(dir); } catch { /* not saved yet */ }
      for (const q of new Set([...names.map((n) => path.join(dir, n)), ...[...open.keys()].filter((o) => path.dirname(o) === dir)])) {
        if (!q.endsWith('.spr') || q === p) continue;
        try { out.set(path.basename(q, '.spr'), { path: q, text: open.has(q) ? open.get(q).text : fs.readFileSync(q, 'utf8') }); } catch { /* a folder, or gone */ }
      }
      try { const m = packages.modules(p); for (const [n, q] of Object.entries(m.paths)) if (!out.has(n)) out.set(n, { path: q, text: open.has(q) ? open.get(q).text : m.texts[n], lib: true }); } catch { /* somebody is writing sprout.json just now */ }
      return out;
    },
    // library modules live inside the compiler: a copy is written out, so that "go to definition" has a file to open
    library(name, text) {
      const dir = path.join(cacheDir(), 'library', crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)), p = path.join(dir, name + '.spr');
      try { if (!fs.existsSync(p)) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const t = `${p}.${process.pid}`; fs.writeFileSync(t, text, { mode: 0o444 }); fs.renameSync(t, p); } return p; } catch { return null; }
    },
    readFile: (f) => { for (const d of [root, ...new Set([...open.keys()].filter(onDisk).map((p) => path.dirname(p)))]) { try { return new Uint8Array(fs.readFileSync(path.resolve(d, f))); } catch { /* next */ } } return null; },
  });

  const report = () => { timer = null; for (const [p, d] of open) { let diagnostics = []; try { diagnostics = E.problems(p, d.text); } catch (e) { log(e); } send({ method: 'textDocument/publishDiagnostics', params: { uri: d.uri, version: d.version, diagnostics } }); } };
  const changed = () => { E.forget(); clearTimeout(timer); timer = setTimeout(report, delay); };
  const log = (e) => process.stderr.write(`sprout lsp: ${(e && e.stack) || e}\n`);
  const at = (text, p) => { let o = 0; for (let l = 0; l < p.line; l++) { const n = text.indexOf('\n', o); if (n < 0) return text.length; o = n + 1; } const e = text.indexOf('\n', o); return Math.min(o + p.character, e < 0 ? text.length : e); };
  const where = (x) => ({ uri: toUri(x.path), range: x.range });
  const EMPTY = { start: { line: 0, character: 0 } };

  const notes = {
    initialized() { if (notes.watch) send({ id: `watch${ask++}`, method: 'client/registerCapability', params: { registrations: [{ id: 'sprout-files', method: 'workspace/didChangeWatchedFiles', registerOptions: { watchers: [{ globPattern: '**/*.spr' }] } }] } }); },
    exit() { exit(stopping ? 0 : 1); },
    'textDocument/didOpen'({ textDocument: d }) { open.set(toPath(d.uri), { uri: d.uri, text: d.text, version: d.version }); changed(); },
    'textDocument/didChange'({ textDocument: d, contentChanges }) {
      const doc = open.get(toPath(d.uri)); if (!doc) return;
      for (const c of contentChanges) doc.text = c.range ? doc.text.slice(0, at(doc.text, c.range.start)) + c.text + doc.text.slice(at(doc.text, c.range.end)) : c.text;
      doc.version = d.version; changed();
    },
    'textDocument/didClose'({ textDocument: d }) { open.delete(toPath(d.uri)); send({ method: 'textDocument/publishDiagnostics', params: { uri: d.uri, diagnostics: [] } }); changed(); },
    'textDocument/didSave'() { changed(); },
    'workspace/didChangeWatchedFiles'() { changed(); },
  };
  // each gets the file's path and text first
  const answers = {
    hover: (p, t, a) => E.hover(p, t, a.position),
    definition: (p, t, a) => { const d = E.definition(p, t, a.position); return d && where(d); },
    references: (p, t, a) => { const r = E.references(p, t, a.position); return r && r.list.filter((x) => a.context.includeDeclaration || !x.decl).map(where); },
    documentHighlight: (p, t, a) => { const r = E.references(p, t, a.position, true); return r && r.list.map((x) => ({ range: x.range, kind: 1 })); },
    prepareRename: (p, t, a) => { const r = E.canRename(p, t, a.position); return r && { range: r.range, placeholder: r.placeholder }; },
    rename: (p, t, a) => ({ changes: Object.fromEntries([...E.rename(p, t, a.position, a.newName)].map(([q, edits]) => [toUri(q), edits])) }),
    completion: (p, t, a) => E.complete(p, t, a.position),
    signatureHelp: (p, t, a) => E.signature(p, t, a.position),
    documentSymbol: (p, t) => E.symbols(p, t),
    inlayHint: (p, t, a) => E.hints(p, t, a.range),
    codeAction: (p, t, a) => E.fixes(p, t, a.range).map(({ edit, ...f }) => ({ ...f, edit: { changes: { [toUri(p)]: [edit] } } })),
    formatting: (p, t) => { const f = E.format(t); return f === null || f === t ? [] : [{ range: { ...EMPTY, end: { line: t.split('\n').length, character: 0 } }, newText: f }]; },
    'semanticTokens/full': (p, t) => { let l = 0, c = 0; return { data: E.colours(p, t).flatMap(([line, col, len, kind, decl]) => { const o = [line - l, line === l ? col - c : col, len, COLOURS.indexOf(kind), decl ? 1 : 0]; l = line; c = col; return o; }) }; },
  };
  const requests = {
    initialize(a) {
      const f = a.rootUri || (a.workspaceFolders && a.workspaceFolders[0] && a.workspaceFolders[0].uri); if (f && onDisk(toPath(f))) root = toPath(f);
      const w = a.capabilities && a.capabilities.workspace; notes.watch = !!(w && w.didChangeWatchedFiles && w.didChangeWatchedFiles.dynamicRegistration);
      return { serverInfo: { name: 'sprout', version: S.version }, capabilities: {
        textDocumentSync: { openClose: true, change: SYNC, save: true }, hoverProvider: true, definitionProvider: true, referencesProvider: true, documentHighlightProvider: true, documentSymbolProvider: true,
        renameProvider: { prepareProvider: true }, completionProvider: { triggerCharacters: ['.'] }, signatureHelpProvider: { triggerCharacters: ['(', ','] }, inlayHintProvider: true,
        codeActionProvider: { codeActionKinds: ['quickfix'] }, documentFormattingProvider: true, semanticTokensProvider: { legend: { tokenTypes: COLOURS, tokenModifiers: ['declaration'] }, full: true } } };
    },
    shutdown() { stopping = true; return null; },
  };
  function handle(m) {
    if (m.method === undefined) return;            // the answer to something we asked
    if (m.id === undefined) { const f = notes[m.method]; if (typeof f === 'function') f(m.params || {}); return; }
    const reply = (code, message) => send({ id: m.id, error: { code, message } });
    try {
      if (Object.hasOwn(requests, m.method)) { send({ id: m.id, result: requests[m.method](m.params || {}) }); return; }
      const name = m.method.replace(/^textDocument\//, '');
      if (name === m.method || !Object.hasOwn(answers, name)) { reply(-32601, `sprout doesn't know ${m.method}`); return; }
      const p = toPath(m.params.textDocument.uri), d = open.get(p);
      send({ id: m.id, result: d ? answers[name](p, d.text, m.params) : null });
    } catch (e) { if (!e.plain) log(e); reply(e.plain ? -32803 : -32603, e.message); }
  }

  let buf = Buffer.alloc(0);
  input.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n'); if (h < 0) return;
      const n = /content-length: *(\d+)/i.exec(buf.toString('latin1', 0, h)); if (!n) { buf = buf.subarray(h + 4); continue; }
      const end = h + 4 + Number(n[1]); if (buf.length < end) return;
      const body = buf.toString('utf8', h + 4, end); buf = buf.subarray(end);
      try { handle(JSON.parse(body)); } catch (e) { log(e); }
    }
  });
  input.on('end', () => exit(stopping ? 0 : 1));
}
module.exports = { serve, COLOURS };
