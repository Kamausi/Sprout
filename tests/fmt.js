// sprout fmt: every program in this repository is written as it writes it; it gets them back when all the space between things is messed up; what a program
// means never changes, nor how its numbers and texts are written; and a file that can't be read stays as it is.  node tests/fmt.js [rounds] [seed]
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os'), root = path.join(__dirname, '..');
const S = require(path.join(process.env.SPROUT || root, 'src/load.js')), rounds = +(process.argv[2] || 4); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
let passed = 0, wrong = 0; const no = (what, more = '') => { wrong++; if (wrong < 12) console.log(`WRONG, ${what}\n${more}`); }, ok = (good, what, more) => { if (good) passed++; else no(what, more); };
const differ = (a, b) => { const x = a.split('\n'), y = b.split('\n'), i = x.findIndex((l, k) => l !== y[k]); return `line ${i + 1}:\n  ${x[i]}\n  ${y[i]}`; };
const all = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'node_modules' ? [] : f.isDirectory() ? all(path.join(dir, f.name)) : f.name.endsWith('.spr') ? [path.join(dir, f.name)] : []));
const ours = ['examples', 'std', 'benchmarks', 'tests'].flatMap((d) => all(path.join(root, d))).map((f) => [path.relative(root, f), fs.readFileSync(f, 'utf8')]), theirs = Object.keys(S.OFFICIAL || {}).map((k) => [`package ${k}`, S.OFFICIAL[k].source]);
// What it means: all but where things are, and how a contract or what's worked out while compiling is written, which only messages show
const tree = (s) => { try { return JSON.stringify(S.parse(s), function (k, v) { return ['line', 'col', 'pos', 'end', 'src'].includes(k) || (k === 'text' && this.expr) ? undefined : v; }); } catch (e) { return `error ${e.message}`; } };

// Other space between two things on a line, as long as they stay the same two. (At the start of a line `-x` and `- x` are two things.)
const two = new Map(), stays = (a, gap, b) => { const s = a + gap + b; if (!two.has(s)) { let t = []; try { t = S.lex(s); } catch {} two.set(s, t.length === 3 && t[0].end === a.length && t[1].pos === a.length + gap.length); } return two.get(s); };
function mess(src) {
  const toks = S.lex(src); let out = '', at = 0;
  toks.slice(0, -1).forEach((t, i) => {
    const gap = src.slice(at, t.pos), text = src.slice(t.pos, t.end), before = toks[i - 1];
    if (gap.includes('\n') || !i) out += gap.split('\n').map((l, k, ls) => (k === 0 && i ? l : ' '.repeat(rnd(3) ? rnd(9) : 0) + l.trimStart()) + (k < ls.length - 1 && !rnd(4) ? '  ' : '') + (k && k < ls.length - 1 && !l.trim() && !rnd(3) ? '\n\n' : '')).join('\n');
    else { const g = ['', ' ', '   ', '\t'][rnd(4)]; out += before.nl && '-&'.includes(before.type) ? gap : stays(src.slice(before.pos, before.end), g, text) ? g : gap; }
    out += text; at = t.end;
  });
  return out + src.slice(at);
}
for (const [f, s] of ours) { const t = S.format(s); ok(t === s, `${f} isn't written as \`sprout fmt\` writes it`, differ(s, t)); }
for (const [f, s] of [...ours, ...theirs]) {
  const t = S.format(s); ok(tree(t) === tree(s), `${f} means something else`); ok(S.format(t) === t, `${f}: a second time changes more`, differ(t, S.format(t)));
  for (let k = 0; k < rounds; k++) { const m = mess(t), back = S.format(m); ok(back === t, `${f}, messed up, doesn't come back`, differ(t, back)); if (k) continue; ok(tree(m) === tree(t), `${f}: this tester changed what it means`); }
}
// [what's written, what it should be]: one for each rule that no program here needs
const cases = [
  ['let  a=0xFF6347\nlet b = 9007199254740993+1_000_000\nlet c=1.50*1e300-0.1e-7', 'let a = 0xFF6347\nlet b = 9007199254740993 + 1_000_000\nlet c = 1.50 * 1e300 - 0.1e-7'],
  ['print("a\\\\")# c:\\\nprint("(" , "\\u{1F600}{", "\\"x , y\\"")', 'print("a\\\\")  # c:\\\nprint("(", "\\u{1F600}{", "\\"x , y\\"")'],
  ['let s="one\n   two  ,three"+"x"\nif a{\nb()\n}', 'let s = "one\n   two  ,three" + "x"\nif a {\n  b()\n}'],
  ['for i in -3 .. -1 {print(- i,! true, a- -b, a -b,a&b, f(& x))}', 'for i in -3..-1 { print(-i, !true, a - -b, a - b, a & b, f(&x)) }'],
  ['if - a<3{return - 1}\nwhile - a>3{a+=1}', 'if -a < 3 { return -1 }\nwhile -a > 3 { a += 1 }'],
  ['fn f(n:int)->int{\nif n<0{return -1}\n-n\n}\nfn g(a:int)->int{\na\n- 1\n-  2\n}', 'fn f(n: int) -> int {\n  if n < 0 { return -1 }\n  -n\n}\nfn g(a: int) -> int {\n  a\n    - 1\n    - 2\n}'],
  ['let x=a+\nb\nlet y=[1,\n- 2,(3\n+4)]\nlet z=a\n.b', 'let x = a +\n  b\nlet y = [1,\n  -2, (3\n    + 4)]\nlet z = a\n  .b'],
  ['let x=[a\n-b,\n-c]\nlet p=Pair{x:a\n-b,y:(a\n-b)}\nif a<LIMIT{\nb()\n-b\n}\nif a{\nx:b\n}', 'let x = [a\n  - b,\n  -c]\nlet p = Pair { x: a\n    - b, y: (a\n      - b) }\nif a < LIMIT {\n  b()\n  -b\n}\nif a {\n  x: b\n}'],
  ['fn f(a:int)->int<fails,pure>requires - 1<a\nensures result>0{\na\n}', 'fn f(a: int) -> int <fails, pure> requires -1 < a\n    ensures result > 0 {\n  a\n}'],
  ['fn f(a:int)->int\nrequires a>0 ||\na<5\nensures (result)>0\n{ a }', 'fn f(a: int) -> int\n  requires a > 0 ||\n    a < 5\n  ensures (result) > 0\n{ a }'],
  ['fn f(a:int)->int\nrequires g(a,\n5)\n{ a }\nwhile a\ninvariant b||\nc||\nd\ndecreases - a{\ne()\n}', 'fn f(a: int) -> int\n  requires g(a,\n    5)\n{ a }\nwhile a\n    invariant b ||\n      c ||\n      d\n    decreases -a {\n  e()\n}'],
  ['- a', '-a'], ['fn f(a:int)->int{\n- a\n}\nlet x=\n{ a }', 'fn f(a: int) -> int {\n  -a\n}\nlet x =\n  { a }'], ['var decreases=1\ndecreases=2\ndecreases+=1', 'var decreases = 1\ndecreases = 2\ndecreases += 1'],
  ['let x=if a{b+\nc}+\nd', 'let x = if a { b +\n    c } +\n  d'],
  ['while a\ninvariant (b)\ndecreases a{\nb=match (a){\nRed=>1\nBlue(x)=>{\nx\n}\n}\n}', 'while a\n    invariant (b)\n    decreases a {\n  b = match (a) {\n    Red => 1\n    Blue(x) => {\n      x\n    }\n  }\n}'],
  ['if a{\nb()\n}\nelse if c{d()}\nelse{\ne()\n}\nlet x=if a{1}\nelse if b{2}\nelse{3}', 'if a {\n  b()\n}\nelse if c { d() }\nelse {\n  e()\n}\nlet x = if a { 1 }\n  else if b { 2 }\n  else { 3 }'],
  ['f(a,[\n1,\n2\n],fn(x){\nx\n})\nb()', 'f(a, [\n  1,\n  2\n], fn(x) {\n  x\n})\nb()'],
  ['for x in [a,\nb]{\nc()\n}\nd()', 'for x in [a,\n  b] {\n  c()\n}\nd()'],
  ['\n\n# one\n\n\n   # two\nif a{ # three\n# four\n}\n   # five\n\n\n', '# one\n\n# two\nif a {  # three\n  # four\n}\n# five'],
  ['let a = 1      # far\r\nlet b=2# near', 'let a = 1      # far\nlet b = 2  # near'], ['}}\nlet a=1', '} }\nlet a = 1'], ['# only this', '# only this'], ['', ''], ['\n\n', ''],
];
for (const [a, b] of cases) { const t = S.format(a); ok(t === (b && b + '\n'), `case ${JSON.stringify(a)}`, t); ok(tree(a) === tree(t), `case ${JSON.stringify(a)} means something else`, t); ok(S.format(t) === t, `case ${JSON.stringify(a)}: a second time changes more`, S.format(t)); }

// the command
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmt-')), file = path.join(dir, 'a.spr'), run = (text, ...more) => { fs.writeFileSync(file, text); const r = cp.spawnSync(process.execPath, [path.join(process.env.SPROUT || root, 'bin/sprout'), 'fmt', file, ...more], { encoding: 'utf8' }); return [r.status, fs.readFileSync(file, 'utf8'), r.stderr]; };
let r = run('let a=0xff\n'); ok(r[0] === 0 && r[1] === 'let a = 0xff\n', 'sprout fmt', r.join('\n')); r = run('let a=0xff\n', '--check'); ok(r[0] !== 0 && r[1] === 'let a=0xff\n' && /isn't formatted/.test(r[2]), 'sprout fmt --check', r.join('\n')); r = run('let a = 0xff\n', '--check'); ok(r[0] === 0, 'sprout fmt --check of a tidy file', r.join('\n'));
r = run('let a=1\nlet b="oh\n'); ok(r[0] !== 0 && r[1] === 'let a=1\nlet b="oh\n' && /unterminated string/.test(r[2]) && /a\.spr:2/.test(r[2]), 'sprout fmt of a file that can\'t be read', r.join('\n')); fs.rmSync(dir, { recursive: true });
console.log(`fmt: ${ours.length} programs, ${theirs.length} packages and ${cases.length} cases, ${passed} checks passed, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
