// The VS Code extension, without VS Code: packs it, unpacks it somewhere else, and runs it against a
// stand-in for VS Code's API. Checks that everything it needs is inside and that messages arrive intact.
//   node tests/vscode.js            (needs python3 to pack it)
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), Module = require('module');
const { pathToFileURL, fileURLToPath } = require('url');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout vscode-')), work = path.join(dir, 'my files');
let wrong = 0, checks = 0; const ok = (what, cond, more) => { checks++; if (!cond) { wrong++; console.log(`WRONG ${what}\n  ${JSON.stringify(more)}`); } };
const until = async (f, ms = 15000) => { const t = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t > ms) return v; await new Promise((r) => setTimeout(r, 20)); } };

// ---- the stand-in ----
class Position { constructor(l, c) { this.line = l; this.character = c; } toJSON() { return { line: this.line, character: this.character }; } }
class Range { constructor(a, b) { this.start = a; this.end = b; } toJSON() { return [this.start, this.end]; } isEqual(o) { return JSON.stringify(this) === JSON.stringify(o); } }   // as VS Code writes them
const Uri = { parse: (s) => ({ scheme: s.split(':')[0], fsPath: s.startsWith('file:') ? fileURLToPath(s) : s, toString: () => s }), file: (p) => Uri.parse(pathToFileURL(p).href) };
const event = () => { const l = []; const on = (f) => { l.push(f); return { dispose() {} }; }; on.fire = async (x) => { for (const f of l) await f(x); }; return on; };
const bag = (...names) => class { constructor(...a) { names.forEach((n, i) => { this[n] = a[i]; }); } };
const given = {}, commands = {}, found = new Map(), shown = [], terminals = [], events = { open: event(), change: event(), close: event(), config: event(), files: event() }, log = [];
const settings = {}, ws = { workspaceFolders: [{ uri: Uri.file(work) }], textDocuments: [], isTrusted: true, getWorkspaceFolder: () => ws.workspaceFolders[0], getConfiguration: () => ({ get: (k) => settings[k] || '' }),
  createFileSystemWatcher: () => ({ onDidChange: events.files, onDidCreate: events.files, onDidDelete: events.files, dispose() {} }), onDidOpenTextDocument: events.open, onDidChangeTextDocument: events.change, onDidCloseTextDocument: events.close, onDidChangeConfiguration: events.config };
const vscode = {
  Position, Range, Uri, workspace: ws, Location: bag('uri', 'range'), MarkdownString: bag('value'), TextEdit: bag('range', 'newText'), Hover: bag('contents', 'range'), Diagnostic: bag('range', 'message', 'severity'), DocumentSymbol: bag('name', 'detail', 'kind', 'range', 'selectionRange'),
  DocumentHighlight: bag('range'), CompletionItem: bag('label', 'kind'), SignatureHelp: bag(), SignatureInformation: bag('label', 'documentation'), ParameterInformation: bag('label'), InlayHint: bag('position', 'label', 'kind'), CodeAction: bag('title', 'kind'), CodeActionKind: { QuickFix: 'quickfix' },
  SemanticTokens: bag('data'), SemanticTokensLegend: bag('types', 'modifiers'), WorkspaceEdit: class { constructor() { this.all = new Map(); } set(u, e) { this.all.set(u.toString(), e); } }, EventEmitter: class { constructor() { this.event = event(); } fire(x) { this.event.fire(x); } },
  languages: new Proxy({ createDiagnosticCollection: () => ({ set: (u, d) => found.set(u.toString(), d), clear: () => found.clear(), dispose() {} }) }, { get: (o, k) => o[k] || ((_, p) => { given[k.replace(/^register|Provider$/g, '')] = p; return { dispose() {} }; }) }),
  commands: { registerCommand: (n, f) => { commands[n] = f; return { dispose() {} }; } },
  window: { activeTextEditor: null, createOutputChannel: () => ({ appendLine: (s) => log.push(s), show() {}, dispose() {} }), showErrorMessage: async (m) => { shown.push(m); }, showWarningMessage: async (m) => { shown.push(m); }, showInformationMessage: async (m) => { shown.push(m); },
    createTerminal({ pty }) { const t = { text: '', pty, show() { pty.open(); }, dispose() { pty.close(); } }; pty.onDidWrite((s) => { t.text += s; }); terminals.push(t); return t; } },
};
const load = Module._load; Module._load = (id, ...r) => (id === 'vscode' ? vscode : load(id, ...r));

(async () => {
  fs.mkdirSync(work); process.env.SPROUT_CACHE = path.join(dir, 'cache');
  const pack = (f) => cp.execFileSync('python3', [path.join(root, 'tools', 'vscode.py'), f], { encoding: 'utf8' });
  const vsix = path.join(dir, 'a.vsix'), again = path.join(dir, 'b.vsix'); pack(vsix); pack(again); ok('packing twice gives the same file', fs.readFileSync(vsix).equals(fs.readFileSync(again)));
  cp.execFileSync('python3', ['-I', '-m', 'zipfile', '-e', vsix, path.join(dir, 'x')]);
  const home = path.join(dir, 'x', 'extension'), pkg = JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8'));
  for (const f of [pkg.main, ...pkg.contributes.languages.map((l) => l.configuration), ...pkg.contributes.grammars.map((g) => g.path)]) ok(`${f} is inside`, fs.existsSync(path.join(home, f)));
  const g = JSON.parse(fs.readFileSync(path.join(home, 'syntaxes/sprout.tmLanguage.json'), 'utf8')); (function walk(p) { for (const x of p.patterns || []) { for (const k of ['match', 'begin', 'end']) if (x[k]) new RegExp(x[k]); walk(x); } })({ patterns: Object.values(g.repository) });

  const SHAPES = 'struct Box { w: int, h: int }\nfn area(b: Box) -> int { b.w * b.h }\n', MAIN = 'import shapes\nlet one = shapes.Box { w: 2, h: 3 }\nlet two = shapes.area(one)\nprint("é", two, two)\n';
  fs.writeFileSync(path.join(work, 'shapes.spr'), SHAPES); fs.writeFileSync(path.join(work, 'main.spr'), MAIN);
  const uri = Uri.file(path.join(work, 'main.spr')), key = uri.toString(), d = { uri, languageId: 'sprout', version: 1, text: MAIN, getText() { return this.text; }, isDirty: false, isUntitled: false };
  ws.textDocuments.push(d); vscode.window.activeTextEditor = { document: d };
  const at = (s, plus = 0) => { const b = d.text.slice(0, d.text.indexOf(s) + plus).split('\n'); return new Position(b.length - 1, b[b.length - 1].length); }, all = () => new Range(new Position(0, 0), new Position(99, 0));
  // VS Code lists several changes last one first, all as places in the text before them
  const change = (list) => { for (const [from, to, s] of list) d.text = d.text.slice(0, from) + s + d.text.slice(to); }, edit = async (list) => {
    const where = (o, t) => { const b = t.slice(0, o).split('\n'); return new Position(b.length - 1, b[b.length - 1].length); }, old = d.text; found.delete(key); change(list); d.version++;
    await events.change.fire({ document: d, contentChanges: list.map(([a, b, s]) => ({ range: new Range(where(a, old), where(b, old)), text: s })) }); return until(() => found.get(key));
  };
  const ext = require(path.join(home, 'extension.js')), ctx = { subscriptions: [] }; await ext.activate(ctx);
  ok('a good file has no mistakes', (await until(() => found.get(key)) || [0]).length === 0, found.get(key));
  ok('hover', /fn shapes\.area\(b: Box\) -> int/.test((await given.Hover.provideHover(d, at('area'))).contents.value));
  ok('definition', (await given.Definition.provideDefinition(d, at('area'))).uri.fsPath === path.join(work, 'shapes.spr'));
  ok('references', (await given.Reference.provideReferences(d, at('area'), { includeDeclaration: true })).length === 2);
  ok('outline', (await given.DocumentSymbol.provideDocumentSymbols(d)).map((s) => s.name).join() === 'one,two');
  const hints = await given.InlayHints.provideInlayHints(d, all()); ok('types beside names', hints.length === 1 && hints[0].label === ': int', hints);
  ok('suggestions', (await given.CompletionItem.provideCompletionItems(d, at('shapes.area', 7))).some((x) => x.label === 'area' && x.kind === 2));
  ok('arguments', (await given.SignatureHelp.provideSignatureHelp(d, at('area(', 5))).signatures[0].parameters.length === 1);
  ok('colours', (await given.DocumentSemanticTokens.provideDocumentSemanticTokens(d)).data.length > 20);
  const r = await given.Rename.provideRenameEdits(d, at('area'), 'size'); ok('rename in both files', r.all.size === 2, [...r.all.keys()]);
  ok('a refused rename says why', /already used/.test(await given.Rename.provideRenameEdits(d, at('two'), 'print').catch((e) => e.message)));
  // three changes at once, of different lengths
  const spots = [...d.text.matchAll(/\btwo\b/g)].map((m) => [m.index, m.index + 3, 'doubled']).reverse(); ok('several places changed at once', (await edit(spots)).length === 0, found.get(key));
  const bad = await edit([[d.text.length, d.text.length, 'print(doubld)\n']]); ok('a mistake', bad.length === 1 && bad[0].severity === 0 && bad[0].range.start.line === 4, bad);
  const fix = await given.CodeActions.provideCodeActions(d, bad[0].range, { diagnostics: bad }); ok('its fix', fix.length === 1 && [...fix[0].edit.all.values()][0][0].newText === 'doubled' && fix[0].diagnostics.length === 1, fix);
  await edit([[d.text.indexOf('print(doubld)'), d.text.length, '']]);
  ok('the library is inside', (await edit([[d.text.length, d.text.length, 'import math\nprint(math.gcd(4, 6))\n']])).length === 0, found.get(key)); await edit([[d.text.indexOf('import math'), d.text.length, '']]);
  await edit([[0, 0, '\n\n\n']]); ok('formatting', (await given.DocumentFormattingEdit.provideDocumentFormattingEdits(d)).length === 1); await edit([[0, 3, '']]);

  await commands['sprout.run'](); const t = terminals[0]; ok('running', await until(() => /é 6 6\r\n[^]*Finished after/.test(t.text)), t.text);
  const n = t.text.length; t.pty.handleInput('\r'); ok('Enter runs it again', await until(() => /é 6[^]*Finished/.test(t.text.slice(n))), t.text);
  fs.writeFileSync(path.join(work, 'main.spr'), 'while true { sleep(0.1) }\n'); let m = t.text.length; await commands['sprout.run'](); await new Promise((q) => setTimeout(q, 700)); t.pty.handleInput('\x03'); ok('Ctrl+C stops it', await until(() => /Stopped/.test(t.text.slice(m))), t.text.slice(m));
  await commands['sprout.verify'](); ok('proving', terminals.length === 2 && await until(() => /(Finished|Ended with code \d)/.test(terminals[1].text)), terminals[1] && terminals[1].text);
  ws.isTrusted = false; m = terminals.length; await commands['sprout.run'](); ok('nothing runs in a folder that isn\'t trusted', shown.some((s) => /trust/.test(s)) && terminals.length === m, shown); ws.isTrusted = true;

  await commands['sprout.restart'](); ok('restarting', (await until(() => found.get(key)) || [0]).length === 0 && !!(await given.Hover.provideHover(d, at('area'))));
  ok('nothing went wrong on the way', log.length === 0, log);
  settings.path = path.join(dir, 'missing'); await events.config.fire({ affectsConfiguration: () => true }); ok('a server that never starts is given up on, and says so', await until(() => shown.some((s) => /keeps stopping/.test(s))), shown);
  settings.path = ''; await commands['sprout.restart'](); ok('and can be started again', !!(await until(() => given.Hover.provideHover(d, at('area')))));
  await ext.deactivate(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(`vscode: ${checks} checks, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
})().catch((e) => { console.log(e.stack, log); process.exit(1); });
