#!/usr/bin/env node
// Is what the README and the pages in docs/ say about Sprout true? Every block of Sprout in them runs, on JavaScript,
// in WebAssembly and natively, and must print what its comments say:
//
//   print(2 + 3)                         # 5
//   for x in xs { print(x) }             # 1, then 2, then 3
//
// A block that starts with `$ sprout ...` holds what that command really says about the block of Sprout before it (lines may
// be left out). A block that starts with `# shapes.spr` is a file of that name, for the blocks after it. JavaScript blocks run
// in Node, with the block of Sprout before them built by `sprout build --web`. And every link has to lead somewhere.
//   node tests/readme.js [file.md ...]      NATIVE=0: without clang
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..'), S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const hasClang = process.env.NATIVE !== '0' && cp.spawnSync('clang', ['--version']).status === 0;
const asked = process.argv.slice(2), pages = asked.length ? asked.map((f) => path.resolve(f)) : [path.join(root, 'README.md'), ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(root, 'docs', f))];
const SPROUT = ['nim', 'sprout'];                   // how a block of Sprout is marked: GitHub has colours for Nim, and they fit
let bad = 0, blocks = 0, native = 0, links = 0, commands = 0;
const wrong = (where, what) => { bad++; console.log(`${where}: ${what}`); };

// The blocks of a page: { lang, text, line }
function blocksOf(md) {
  const out = []; let b = null;
  md.split('\n').forEach((l, i) => {
    const f = /^\s*```(\S*)/.exec(l);
    if (f && !b) b = { lang: f[1], lines: [], line: i + 2 };
    else if (f) { out.push({ lang: b.lang, text: b.lines.join('\n') + '\n', line: b.line }); b = null; }
    else if (b) b.lines.push(l);
  });
  return out;
}
// What a program says it prints: the comments behind its prints.
function said(text) {
  const out = [];
  for (const l of text.split('\n')) {
    let at = -1, q = false;
    for (let i = 0; i < l.length; i++) { if (l[i] === '\\' && q) i++; else if (l[i] === '"') q = !q; else if (l[i] === '#' && !q) { at = i; break; } }
    if (at > 0 && /\bprint\(|^\s*\}+\)/.test(l.slice(0, at))) out.push(...l.slice(at + 1).trim().split(/, then /));
  }
  return out;
}
const run = async (text, o, dir) => {
  const lines = [], files = { read: (p) => { try { return new Uint8Array(fs.readFileSync(path.join(dir, p))); } catch { return null; } }, write: (p, d) => fs.writeFileSync(path.join(dir, p), d), exists: (p) => fs.existsSync(path.join(dir, p)) };
  try { const r = await S.run(text, { official: true, fs: files, out: (s) => lines.push(s), ...o }); for (const e of r.errors || []) lines.push('error: ' + e.message); } catch (e) { lines.push('stopped: ' + (e.message || e)); }
  return lines;
};

(async () => {
  for (const page of pages) {
    const md = fs.readFileSync(page, 'utf8'), name = path.relative(root, page), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-readme-')), modules = {};
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'todo: water\ndone: sow\ntodo: wait\n');
    let last = null;                                // the block of Sprout before this one
    for (const b of blocksOf(md)) {
      const where = `${name}:${b.line}`;
      if (SPROUT.includes(b.lang)) {
        last = b; blocks++;
        const file = /^# (\w+)\.spr\n/.exec(b.text); if (file) modules[file[1]] = b.text;
        if (/\{ \.\.\. \}/.test(b.text)) continue;    // only the outline of something
        const c = S.compile(b.text, { official: true, modules });
        b.errors = c.errors.map((e) => e.message);
        if (b.errors.length) { b.unsaid = true; continue; }        // the block after it has to say so
        const want = said(b.text), kinds = [['JavaScript', { wasm: false }], ['WebAssembly', { wasm: 'always' }], ['as it comes', {}]];
        for (const [kind, o] of kinds) {
          const got = await run(b.text, { modules, ...o }, dir);
          if ((want.length || got.some((l) => /^(stopped|error): /.test(l))) && got.join('\n') !== want.join('\n')) { wrong(where, `${kind} prints\n    ${got.join('\n    ')}\n  and the page says\n    ${want.join('\n    ')}`); break; }
        }
        const rep = hasClang && want.length ? S.nativeReport(c.ast) : { ok: false };
        if (rep.ok) {
          native++; const exe = path.join(dir, 'b' + b.line);
          await buildNative(S, rep, exe, { portable: true });
          const r = cp.spawnSync(exe, { cwd: dir, encoding: 'utf8', timeout: 60000 }), got = (r.stdout + r.stderr).trimEnd().split('\n');
          if (got.join('\n') !== want.join('\n')) wrong(where, `natively it prints\n    ${got.join('\n    ')}\n  and the page says\n    ${want.join('\n    ')}`);
        }
      } else if (/^\$ sprout /.test(b.text) && last) {
        commands++;
        const [cmd, ...says] = b.text.trimEnd().split('\n'), args = cmd.slice(9).split(/\s+/), file = args.find((a) => a.endsWith('.spr'));
        fs.writeFileSync(path.join(dir, file), last.text); last.unsaid = false;
        const r = cp.spawnSync(process.execPath, [path.join(root, 'bin/sprout'), ...args], { cwd: dir, encoding: 'utf8' }), real = (r.stdout + r.stderr).split('\n').map((l) => l.trimEnd());
        let at = 0;
        for (const l of says.map((l) => l.trimEnd())) { if (!l) continue; const i = real.indexOf(l, at); if (i < 0) { wrong(where, `\`${cmd.slice(2)}\` doesn't say "${l}", but\n    ${real.join('\n    ')}`); break; } at = i + 1; }
      } else if (b.lang === 'js' && last && /from '\.\/\w+\.js'/.test(b.text)) {
        commands++;
        const mod = /from '\.\/(\w+)\.js'/.exec(b.text)[1];
        fs.writeFileSync(path.join(dir, mod + '.spr'), last.text);
        const w = cp.spawnSync(process.execPath, [path.join(root, 'bin/sprout'), 'build', mod + '.spr', '--web'], { cwd: dir, encoding: 'utf8' });
        if (w.status) { wrong(where, `${mod}.spr doesn't build: ${w.stderr}`); continue; }
        fs.renameSync(path.join(dir, mod + '.js'), path.join(dir, mod + '.mjs')); fs.writeFileSync(path.join(dir, 'main.mjs'), b.text.replace(`./${mod}.js`, `./${mod}.mjs`));
        const r = cp.spawnSync(process.execPath, ['main.mjs'], { cwd: dir, encoding: 'utf8' }), want = b.text.split('\n').filter((l) => /console\.log\(.*\/\/ /.test(l)).map((l) => l.slice(l.lastIndexOf('// ') + 3).trim());
        if (r.status || r.stdout.trimEnd() !== want.join('\n')) wrong(where, `in Node it says\n    ${(r.stdout + r.stderr).trimEnd().split('\n').join('\n    ')}\n  and the page says\n    ${want.join('\n    ')}`);
      }
    }
    for (const b of blocksOf(md)) if (SPROUT.includes(b.lang)) { const c = /\{ \.\.\. \}/.test(b.text) ? { errors: [] } : S.compile(b.text, { official: true, modules }); if (c.errors.length && !new RegExp('```\\n\\$ sprout [^\\n]*\\n').test(md.slice(md.indexOf(b.text) + b.text.length, md.indexOf(b.text) + b.text.length + 600))) wrong(`${name}:${b.line}`, c.errors[0].message); }
    fs.rmSync(dir, { recursive: true });

    // links: [text](where), <a href="where">, src="where"
    const outside = md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    const slug = (h) => h.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
    const heads = (t) => [...t.replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1].replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')));
    for (const m of outside.matchAll(/\]\(([^)\s]+)\)|(?:href|src|srcset)="([^"]+)"/g)) {
      const to = m[1] || m[2]; if (/^(https?|mailto):/.test(to)) continue; links++;
      const [f, h] = to.split('#'), at = f ? path.join(path.dirname(page), f) : page;
      if (!fs.existsSync(at)) wrong(name, `the link to ${to} leads nowhere`);
      else if (h !== undefined && at.endsWith('.md') && !heads(fs.readFileSync(at, 'utf8')).includes(h)) wrong(name, `${f || name} has no heading for #${h}`);
    }
  }
  // the guide has to know every function that's built in
  const guide = path.join(root, 'docs/guide.md');
  if (!asked.length && fs.existsSync(guide)) { const t = fs.readFileSync(guide, 'utf8'); for (const n of Object.keys(S.BUILTINS)) if (!new RegExp('`' + n + '\\b').test(t)) wrong('docs/guide.md', `nothing about \`${n}\``); }
  console.log(`${pages.length} pages: ${blocks} blocks of Sprout (${native} also built natively), ${commands} commands and ${links} links, ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
