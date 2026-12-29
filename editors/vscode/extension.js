// Sprout in VS Code. The language server (`sprout lsp`) does the work; this file starts it and passes
// messages between the two. The server runs on the Node inside VS Code, so nothing has to be installed.
'use strict';
const vscode = require('vscode'), cp = require('child_process'), fs = require('fs'), path = require('path');
const LANG = 'sprout', FILES = { language: LANG };

// ---- the connection ----
// send, ask and stop, over a program's stdin and stdout
function connect(command, args, options, { onNote, onEnd, log }) {
  const p = cp.spawn(command, args, options), waiting = new Map(); let id = 0, buf = Buffer.alloc(0), over = false;
  const end = (why) => { if (over) return; over = true; for (const { no } of waiting.values()) no(new Error('the Sprout language server stopped')); waiting.clear(); onEnd(why); };
  const put = (m) => { if (over) return; const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); p.stdin.write(`Content-Length: ${b.length}\r\n\r\n`); p.stdin.write(b); };
  p.on('error', (e) => end(e.message)); p.on('exit', (code) => end(`it ended with code ${code}`)); p.stdin.on('error', () => {});
  p.stderr.on('data', (d) => log(String(d).trimEnd()));
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n'); if (h < 0) return;
      const n = Number((/content-length: *(\d+)/i.exec(buf.toString('latin1', 0, h)) || [])[1] || 0); if (buf.length < h + 4 + n) return;
      let m = null; try { m = JSON.parse(buf.toString('utf8', h + 4, h + 4 + n)); } catch (e) { log(String(e)); }
      buf = buf.subarray(h + 4 + n); if (!m) continue;
      if (m.method) { if (m.id !== undefined) put({ id: m.id, result: null }); else onNote(m.method, m.params); continue; }
      const w = waiting.get(m.id); if (!w) continue; waiting.delete(m.id);
      if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result);
    }
  });
  return {
    note: (method, params) => put({ method, params }),
    ask: (method, params) => new Promise((ok, no) => { if (over) { no(new Error('the Sprout language server isn\'t running')); return; } waiting.set(++id, { ok, no }); put({ id, method, params }); }),
    async stop() { if (over) return; const gone = new Promise((r) => p.on('exit', r)); try { await Promise.race([this.ask('shutdown', {}), new Promise((r) => setTimeout(r, 1000))]); } catch { /* already gone */ } put({ method: 'exit' }); await Promise.race([gone, new Promise((r) => setTimeout(r, 1000))]); if (!over) p.kill(); },
  };
}

// ---- between the protocol's shapes and VS Code's ----
const pos = (p) => new vscode.Position(p.line, p.character), range = (r) => new vscode.Range(pos(r.start), pos(r.end));
const bare = (r) => ({ start: { line: r.start.line, character: r.start.character }, end: { line: r.end.line, character: r.end.character } });   // VS Code writes its own ranges as [start, end]
const where = (x) => new vscode.Location(vscode.Uri.parse(x.uri), range(x.range));
const md = (s) => new vscode.MarkdownString(s);
const edits = (changes) => { const w = new vscode.WorkspaceEdit(); for (const [uri, list] of Object.entries(changes)) w.set(vscode.Uri.parse(uri), list.map((e) => new vscode.TextEdit(range(e.range), e.newText))); return w; };
const problem = (d) => { const x = new vscode.Diagnostic(range(d.range), d.message, d.severity - 1); x.source = d.source; if (d.code) x.code = d.code; if (d.tags) x.tags = d.tags; return x; };
const symbol = (s) => { const x = new vscode.DocumentSymbol(s.name, s.detail || '', s.kind - 1, range(s.range), range(s.selectionRange)); x.children = (s.children || []).map(symbol); return x; };

let out = null, server = null, problems = null, crashes = [], stopping = false;
const main = () => vscode.workspace.getConfiguration('sprout').get('path') || (fs.existsSync(path.join(__dirname, 'sprout', 'bin', 'sprout')) ? path.join(__dirname, 'sprout', 'bin', 'sprout') : path.join(__dirname, '..', '..', 'bin', 'sprout'));   // the second: run from the repository
// VS Code's own program acts as Node when told to
const node = { ELECTRON_RUN_AS_NODE: '1' };
const folder = (d) => { const f = vscode.workspace.getWorkspaceFolder(d.uri); return f ? f.uri.fsPath : path.dirname(d.uri.fsPath); };
const doc = (d, more) => ({ textDocument: { uri: d.uri.toString() }, ...more });
const at = (d, p) => doc(d, { position: { line: p.line, character: p.character } });
const ours = (d) => d.languageId === LANG && ['file', 'untitled'].includes(d.uri.scheme);

async function start() {
  const file = main(), f = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0], me = connect(process.execPath, [file, 'lsp'], { env: { ...process.env, ...node }, cwd: f && f.uri.scheme === 'file' ? f.uri.fsPath : undefined }, {
    log: (s) => out.appendLine(s),
    onNote(method, p) { if (method === 'textDocument/publishDiagnostics') problems.set(vscode.Uri.parse(p.uri), p.diagnostics.map(problem)); },
    onEnd(why) {
      if (server !== me) return; server = null; problems.clear(); if (stopping) return;
      out.appendLine(`The language server stopped: ${why}`);
      crashes = [...crashes.filter((t) => Date.now() - t < 60000), Date.now()];
      if (crashes.length < 4) setTimeout(() => { if (!server && !stopping) start(); }, 500);
      else vscode.window.showErrorMessage('The Sprout language server keeps stopping, so mistakes and suggestions are off.', 'Show Why', 'Try Again').then((a) => { if (a === 'Show Why') out.show(); if (a === 'Try Again') { crashes = []; start(); } });
    },
  });
  server = me;
  try { await me.ask('initialize', { processId: process.pid, rootUri: f ? f.uri.toString() : null, capabilities: {} }); } catch { return; }
  me.note('initialized', {}); me.ready = true;
  for (const d of vscode.workspace.textDocuments) if (ours(d)) opened(d);
}
const opened = (d) => server && server.ready && server.note('textDocument/didOpen', { textDocument: { uri: d.uri.toString(), languageId: LANG, version: d.version, text: d.getText() } });
const tell = (method, params) => server && server.ready && server.note(method, params);
// nothing to say when it isn't running, or can't answer: only a rename explains why
const ask = async (method, params) => { if (!server || !server.ready) return null; try { return await server.ask(`textDocument/${method}`, params); } catch (e) { out.appendLine(`${method}: ${e.message}`); return null; } };

const COLOURS = ['namespace', 'type', 'struct', 'enum', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'function', 'keyword', 'comment', 'string', 'number'];   // the order in lsp.js

function providers() {
  const L = vscode.languages;
  return [
    L.registerHoverProvider(FILES, { async provideHover(d, p) { const h = await ask('hover', at(d, p)); return h && new vscode.Hover(md(h.contents.value), range(h.range)); } }),
    L.registerDefinitionProvider(FILES, { async provideDefinition(d, p) { const x = await ask('definition', at(d, p)); return x && where(x); } }),
    L.registerReferenceProvider(FILES, { async provideReferences(d, p, c) { return ((await ask('references', { ...at(d, p), context: c })) || []).map(where); } }),
    L.registerDocumentHighlightProvider(FILES, { async provideDocumentHighlights(d, p) { return ((await ask('documentHighlight', at(d, p))) || []).map((x) => new vscode.DocumentHighlight(range(x.range))); } }),
    L.registerDocumentSymbolProvider(FILES, { async provideDocumentSymbols(d) { return ((await ask('documentSymbol', doc(d))) || []).map(symbol); } }),
    L.registerCompletionItemProvider(FILES, { async provideCompletionItems(d, p) {
      return ((await ask('completion', at(d, p))) || []).map((x) => { const i = new vscode.CompletionItem(x.label, x.kind - 1); i.detail = x.detail; if (x.documentation) i.documentation = md(x.documentation); i.sortText = x.sortText; return i; });
    } }, '.'),
    L.registerSignatureHelpProvider(FILES, { async provideSignatureHelp(d, p) {
      const s = await ask('signatureHelp', at(d, p)); if (!s) return null;
      const h = new vscode.SignatureHelp(); h.activeSignature = s.activeSignature; h.activeParameter = s.activeParameter;
      h.signatures = s.signatures.map((x) => { const i = new vscode.SignatureInformation(x.label, x.documentation && md(x.documentation)); i.parameters = x.parameters.map((q) => new vscode.ParameterInformation(q.label)); return i; }); return h;
    } }, '(', ','),
    L.registerRenameProvider(FILES, {
      async prepareRename(d, p) { if (!server || !server.ready) throw new Error('the language server isn\'t running'); const r = await server.ask('textDocument/prepareRename', at(d, p)); if (!r) throw new Error('there is no name here to rename'); return { range: range(r.range), placeholder: r.placeholder }; },
      async provideRenameEdits(d, p, newName) { if (!server || !server.ready) throw new Error('the language server isn\'t running'); return edits((await server.ask('textDocument/rename', { ...at(d, p), newName })).changes); },
    }),
    L.registerInlayHintsProvider(FILES, { async provideInlayHints(d, r) { return ((await ask('inlayHint', doc(d, { range: bare(r) }))) || []).map((h) => new vscode.InlayHint(pos(h.position), h.label, h.kind)); } }),
    L.registerCodeActionsProvider(FILES, { async provideCodeActions(d, r, c) {
      return ((await ask('codeAction', doc(d, { range: bare(r), context: { diagnostics: [] } }))) || []).map((x) => { const a = new vscode.CodeAction(x.title, vscode.CodeActionKind.QuickFix); a.edit = edits(x.edit.changes); a.isPreferred = x.isPreferred; const like = problem(x.diagnostics[0]); a.diagnostics = c.diagnostics.filter((q) => q.message === like.message && q.range.isEqual(like.range)); return a; });
    } }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    L.registerDocumentFormattingEditProvider(FILES, { async provideDocumentFormattingEdits(d) { return ((await ask('formatting', doc(d, { options: {} }))) || []).map((e) => new vscode.TextEdit(range(e.range), e.newText)); } }),
    L.registerDocumentSemanticTokensProvider(FILES, { async provideDocumentSemanticTokens(d) { const t = await ask('semanticTokens/full', doc(d)); return t && new vscode.SemanticTokens(Uint32Array.from(t.data)); } }, new vscode.SemanticTokensLegend(COLOURS, ['declaration'])),
  ];
}

// ---- running and proving, in a terminal ----
async function inTerminal(command, title) {
  const e = vscode.window.activeTextEditor, d = e && e.document; if (!d || d.languageId !== LANG) { vscode.window.showInformationMessage('Open a Sprout file first.'); return; }
  if (!vscode.workspace.isTrusted) { vscode.window.showWarningMessage('Programs only run in folders you trust.'); return; }
  if (d.isUntitled ? !(await d.save()) : d.isDirty && !(await d.save())) return;
  const file = (vscode.window.activeTextEditor || e).document.uri.fsPath;
  if (!terminals.has(title)) terminals.set(title, screen(title));
  terminals.get(title).start([main(), command, file], path.basename(file), folder(d));
}
// a terminal of our own: VS Code's would call a program with a mistake in it one that "failed to launch"
const terminals = new Map();
function screen(title) {
  const write = new vscode.EventEmitter(); let child = null, last = null, open = false;
  const say = (s) => write.fire(String(s).replace(/\r?\n/g, '\r\n'));
  const run = () => {
    const [args, name, cwd] = last; if (child) child.kill();
    say(`\x1b[2J\x1b[3J\x1b[H\x1b[2m${title} ${name}\x1b[0m\n\n`);
    // no shell in between, so any file name is fine
    const me = child = cp.spawn(process.execPath, args, { cwd, env: { ...process.env, ...node }, stdio: ['ignore', 'pipe', 'pipe'] }), began = Date.now();
    for (const o of [me.stdout, me.stderr]) { o.setEncoding('utf8'); o.on('data', (s) => { if (child === me) say(s); }); }
    const done = (how) => { if (child !== me) return; child = null; say(`\n\x1b[2m${how}. Press Enter to do it again.\x1b[0m\n`); };
    me.on('error', (e) => done(`Couldn't start: ${e.message}`));
    me.on('close', (code, signal) => done(signal ? 'Stopped' : `${code ? `Ended with code ${code}` : 'Finished'} after ${((Date.now() - began) / 1000).toFixed(1)} s`));
  };
  const term = vscode.window.createTerminal({ name: `Sprout: ${title}`, pty: {
    onDidWrite: write.event,
    open() { open = true; if (last) run(); },
    close() { terminals.delete(title); const c = child; child = null; if (c) c.kill(); },
    handleInput(k) { if (k === '\x03' && child) child.kill(); else if (k === '\r' && !child && last) run(); },
  } });
  return { start(...what) { last = what; term.show(true); if (open) run(); }, dispose: () => term.dispose() };
}

async function activate(c) {
  stopping = false; crashes = [];
  out = vscode.window.createOutputChannel('Sprout'); problems = vscode.languages.createDiagnosticCollection('sprout');
  const w = vscode.workspace, watch = w.createFileSystemWatcher('**/*.spr'), moved = (uri) => tell('workspace/didChangeWatchedFiles', { changes: [{ uri: uri.toString(), type: 2 }] });
  const restart = async () => { crashes = []; const old = server; server = null; problems.clear(); if (old) await old.stop(); await start(); };
  c.subscriptions.push(out, problems, watch, watch.onDidChange(moved), watch.onDidCreate(moved), watch.onDidDelete(moved), ...providers(),
    w.onDidOpenTextDocument((d) => { if (ours(d)) opened(d); }),
    w.onDidChangeTextDocument((e) => {
      if (!ours(e.document) || !e.contentChanges.length) return;
      // VS Code gives the places as they were before any of the changes, last one first: applied in that order, they stay right
      tell('textDocument/didChange', { textDocument: { uri: e.document.uri.toString(), version: e.document.version }, contentChanges: e.contentChanges.map((x) => ({ range: bare(x.range), text: x.text })) });
    }),
    w.onDidCloseTextDocument((d) => { if (ours(d)) tell('textDocument/didClose', doc(d)); }),
    w.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('sprout.path')) restart(); }),
    vscode.commands.registerCommand('sprout.run', () => inTerminal('run', 'Run')), vscode.commands.registerCommand('sprout.verify', () => inTerminal('verify', 'Prove')), vscode.commands.registerCommand('sprout.restart', restart));
  await start();
}
async function deactivate() { stopping = true; for (const t of [...terminals.values()]) t.dispose(); const s = server; server = null; if (s) await s.stop(); }
module.exports = { activate, deactivate, connect };
