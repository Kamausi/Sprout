// Makes a program that goes wrong smaller, for as long as it goes wrong in the same way: leaves out lines, statements and parts of
// expressions. What the random testers find is a page long; what's left of it is usually a few lines.
//   node tools/reduce.js file.spr [native|memory|web] [seconds]        SPROUT=folder: the compiler in another folder. BOX=1: with boxed structs only
// native: prints something else than as JavaScript, or crashes. memory: valgrind finds something. web: WebAssembly prints something else.
// The smallest one so far goes to file.min.spr; run it on that one to go on.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), LONG = new Error('too long');
const jsOf = async (src, o) => { const L = []; try { const r = await S.run(src, { steps: 200000, out: (s) => { L.push(s); if (L.length > 4000) throw LONG; }, ...o, host: { $tooLong() { throw LONG; } } }); if (r.errors.length) return null; } catch (e) { if (e === LONG) return null; L.push(e.message); } return L.join('\n').trim(); };

// how a program goes wrong: null if it doesn't, or isn't a program
async function wrong(src, what) {
  const c = S.compile(src, { wasm: 'always' }); if (c.errors.length) return null;
  const js = await jsOf(src, { wasm: false }); if (js === null) return null;
  if (what === 'web') { if (c.wasm.error) return 'generator: ' + c.wasm.error; const w = await jsOf(src, { wasm: 'always' }); return w !== null && w !== js ? 'differs' : null; }
  if (process.env.BOX) S.boxStructs = true; const r = S.nativeReport(c.ast); if (!r.ok) return /internal/.test(r.reason) ? r.reason : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reduce-')), exe = path.join(dir, 'x');
  try {
    try { require(path.join(home, 'src/native.js')).buildNative(S, r, exe, what === 'memory' ? { portable: true, check: true } : {}); } catch (e) { return "doesn't build"; }
    const x = what === 'memory' ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 15000, maxBuffer: 1e8 }) : cp.spawnSync('sh', ['-c', 'ulimit -v 2000000; exec "$0"', exe], { encoding: 'utf8', timeout: 5000, maxBuffer: 1e8 });
    if (what === 'memory') return x.status !== 9 && !x.signal ? null : /Invalid|uninitialised|SIGSEGV/.test(x.stderr + x.signal) ? 'invalid' : 'lost';
    return x.signal ? x.signal : (x.stdout.trim() + '\n' + x.stderr.trim()).trim() !== js ? 'differs' : null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---- the parts of a program ----
// where every bracket's partner is; text in quotes and comments don't count
function pairs(s) {
  const at = new Map(), open = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') { i++; while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1; } else if (c === '#') { while (i < s.length && s[i] !== '\n') i++; }
    else if ('({['.includes(c)) open.push(i); else if (')}]'.includes(c)) at.set(open.pop(), i); i++;
  }
  return at;
}
// the parts of s from a to b between the separators that aren't in brackets: [[from, to]]
function split(s, a, b, at, seps) {
  const out = []; let from = a, i = a;
  while (i < b) { if (at.has(i)) i = at.get(i); else if (s[i] === '"') { i++; while (i < b && s[i] !== '"') i += s[i] === '\\' ? 2 : 1; } else if (seps(i)) { out.push([from, i]); from = i + 1; } i++; }
  out.push([from, b]); return out.filter(([x, y]) => s.slice(x, y).trim());
}
// smaller programs to try, the ones that leave out most first
function smaller(s) {
  const at = pairs(s), out = [], cut = (a, b, by = '') => { if (b - a > by.length) out.push([b - a - by.length, s.slice(0, a) + by + s.slice(b)]); };
  const top = split(s, 0, s.length, at, (i) => s[i] === '\n');
  for (let n = top.length >> 1; n; n >>= 1) for (let i = 0; i + n <= top.length; i += n) cut(top[i][0], top[i + n - 1][1]);
  const inside = (a, b) => {       // the statements of a block, and what's in the blocks they have
    const all = split(s, a, b, at, (i) => s[i] === ';' || s[i] === '\n');
    all.forEach(([x, y], k) => {
      if (all.length > 1) cut(x, k < all.length - 1 ? y + 1 : y); else cut(x, y);
      const head = s.slice(x, y).trim().split(/\W/)[0]; if (!['if', 'for', 'while', 'try', 'arena', 'match'].includes(head)) return;
      for (let i = x; i < y; i++) if (at.has(i)) { if (s[i] === '{') cut(x, y, ' ' + s.slice(i + 1, at.get(i)).trim()); i = at.get(i); }
    });
  };
  for (const [i, j] of at) {
    if (j === undefined) continue; const text = s.slice(i + 1, j);
    if (s[i] === '{') inside(i + 1, j);
    if (s[i] === '(' && !/\w/.test(s[i - 1] || ' ')) {
      if (/^if /.test(text)) { for (let k = i + 1; k < j; k++) if (at.has(k)) { if (s[k] === '{') cut(i, j + 1, s.slice(k + 1, at.get(k)).trim()); k = at.get(k); } }
      else for (const [x, y] of split(s, i + 1, j, at, (k) => /^ (or|\+|-|\*|==|!=|<|>|<=|&&|\|\||%) /.test(s.slice(k, k + 5)))) cut(i, j + 1, s.slice(x, y).trim().replace(/^(or|\+|-|\*|==|!=|<=|<|>|&&|\|\||%) /, ''));
    }
    if (s[i] === '[' && !/[\w\])]/.test(s[i - 1] || ' ')) { const all = split(s, i + 1, j, at, (k) => s[k] === ','); all.forEach(([x, y], k) => cut(x, k < all.length - 1 ? y + 1 : y)); if (all.length > 1) cut(i + 1, j); }
    if (/\w/.test(s[i - 1] || ' ') && s[i] === '(') for (const [x, y] of split(s, i + 1, j, at, (k) => s[k] === ',')) if (y - x > 3) { const t = s.slice(x, y).trim(); if (!/^\w+: /.test(t)) for (const v of ['0', '1', 'true', '[]']) if (v !== t) cut(x, y, ' ' + v); }
  }
  return out.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

(async () => {
  const [file, what = 'native', seconds = '90'] = process.argv.slice(2);
  if (file === '--check') { process.stdout.write(String(await wrong(fs.readFileSync(0, 'utf8'), what))); process.exit(0); }
  let src = fs.readFileSync(file, 'utf8'), tried = 0; const how = await wrong(src, what), end = Date.now() + seconds * 1000, to = file.replace(/(\.min)?\.spr$/, '.min.spr'), seen = new Set();
  if (!how) { console.log('nothing goes wrong in it'); process.exit(1); }
  console.log(`${how}; ${src.length} characters`);
  const same = (s) => new Promise((done) => { const p = cp.spawn(process.execPath, ['--max-old-space-size=500', __filename, '--check', what], { stdio: ['pipe', 'pipe', 'ignore'] }), late = setTimeout(() => { if (process.env.SLOW) fs.writeFileSync(process.env.SLOW, s); p.kill('SIGKILL'); }, 25000); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => { clearTimeout(late); done(out === how); }); p.stdin.end(s); });
  for (let found = true; found && Date.now() < end;) {
    found = false; const list = smaller(src).filter((s) => !seen.has(s)); let next = 0, best = null;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < list.length && !best && Date.now() < end) {
        const s = list[next++]; seen.add(s); let ok = false; try { ok = !S.compile(s, { wasm: false }).errors.length; } catch (e) { /* not a program */ }
        if (next % 20 === 0) await new Promise((r) => setImmediate(r)); if (!ok) continue;
        tried++; if (await same(s)) best = best && best.length < s.length ? best : s;
      }
    }));
    if (best) { src = best.replace(/\n\s*\n+/g, '\n'); fs.writeFileSync(to, src); found = true; }
  }
  console.log(`${src.length} characters after ${tried} programs${Date.now() >= end ? ' (time is up)' : ''}, in ${to}\n`); if (src.length < 3000) console.log(src);
})();
