#!/usr/bin/env node
// Sprout's tests: every example runs on the JS backend (with WebAssembly for typed code) and its
// output must match tests/expected; every file in examples/verify must prove (or fail to prove)
// exactly as tests/expected says; with clang installed, native builds must match too.
//   node tests/run.js            check everything
//   node tests/run.js 0 4        check the first of four parts (so four of them at once are quicker)
//   node tests/run.js --update   rewrite tests/expected from the current build
// The standard library (std/*.spr) must prove completely: its proven checks are dropped.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const S = require('../src/load.js');
const root = path.join(__dirname, '..'), exp = path.join(__dirname, 'expected');
const update = process.argv.includes('--update'), nums = process.argv.slice(2).filter((x) => /^\d+$/.test(x)).map(Number), [part, parts] = nums.length === 2 ? nums : [0, 1];
let turn = 0; const mine = () => turn++ % parts === part;      // is this check in the part asked for?
const norm = (s) => s.replace(/\d+(\.\d+)? ms/g, 'N ms');   // timings differ run to run
const sample = () => Object.fromEntries(Object.entries(S.SAMPLE_FILES || {}).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, 'base64'))]));
const hasClang = cp.spawnSync('clang', ['--version']).status === 0;
let pass = 0, fail = 0;
function check(name, got) {
  const f = path.join(exp, name); got = Buffer.from(got).toString();      // (as it is once printed: half of a character on its own can't be)
  if (update) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, got); pass++; return; }
  const want = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  if (want === got) { pass++; return; }
  fail++; console.log(`FAIL ${name}\n--- expected\n${want}\n--- got\n${got}`);
}
function native(code) {
  const files = sample(), c = S.compile(code, { official: true, readFile: (p) => files[p] || null }); if (c.errors.length) return null;
  const rep = S.nativeReport(c.ast); if (!rep.ok) return null;
  const d = fs.mkdtempSync('/tmp/sprout-');
  fs.writeFileSync(d + '/p.ll', rep.ir); fs.writeFileSync(d + '/rt.c', S.C_RUNTIME);
  const b = cp.spawnSync('clang', ['-O2', '-w', '-Wno-override-module', '-o', d + '/a.out', d + '/p.ll', d + '/rt.c', '-lm', ...(rep.libs || []).map((l) => '-l' + l)], { encoding: 'utf8' });
  if (b.status) { if ((rep.libs || []).length) return null; return 'clang refused it: ' + b.stderr.slice(0, 400); }   // null: a C library the machine doesn't have
  const o = cp.spawnSync(d + '/a.out', { encoding: 'utf8', cwd: d, timeout: 60000 });
  return norm((o.stdout + o.stderr).trim()) + `\n[exit ${o.status}]\n`;
}
(async () => {
  const dir = path.join(root, 'examples');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.spr')).sort()) {
    if (!mine()) continue;
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    const runWith = async (o) => {
      const lines = [];
      try {
        const r = await S.run(code, { fs: S.memoryFS(sample()), official: true, out: (s) => lines.push(s), ...o });
        if (r.errors && r.errors.length) lines.push('ERRORS: ' + r.errors.map((e) => e.message).join(' | '));
      } catch (e) { lines.push('RUNTIME: ' + (e.message || e)); }
      return norm(lines.join('\n')) + '\n';
    };
    const got = await runWith({});
    check(`run/${f}.out`, got);
    // the same program on JavaScript alone, and with every function that can go to WebAssembly sent
    // there, must print exactly the same (examples that report which backend ran are exempt)
    if (!/^# (backend-report|native-only)/.test(code)) for (const [label, o] of [['JS only', { wasm: false }], ['all WebAssembly', { wasm: 'always' }]]) {
      const other = await runWith(o);
      if (other === got) pass++;
      else { fail++; console.log(`FAIL ${f} (${label}) differs from the default run\n--- default\n${got}--- ${label}\n${other}`); }
    }
    if (hasClang && !code.startsWith('# native-only')) { const n = native(code); if (n !== null) check(`native/${f}.out`, n); }
  }
  const vdir = path.join(dir, 'verify');
  for (const f of fs.readdirSync(vdir).filter((f) => f.endsWith('.spr')).sort()) {
    if (!mine()) continue;
    const code = fs.readFileSync(path.join(vdir, f), 'utf8');
    const c = S.compile(code, { official: true });
    const v = S.verifyAll(c.ast, code, f);
    check(`verify/${f}.out`, v.lines.map((l) => l.text).join('\n') + '\n');
  }
  // the standard library skips its own runtime checks, so every std module must prove completely
  const sdir = path.join(root, 'std');
  for (const f of fs.readdirSync(sdir).filter((f) => f.endsWith('.spr')).sort()) {
    if (!mine()) continue;
    const code = fs.readFileSync(path.join(sdir, f), 'utf8');
    const c = S.compile(code, { official: true });
    const v = S.verifyAll(c.ast, code, f);
    const unproven = v.broken + v.unknown, skipped = v.gen.fns.filter((x) => x.status !== 'verified').length;
    const ends = v.ending === v.gen.fns.length;
    if (!unproven && !skipped && ends) pass++;
    else { fail++; console.log(`FAIL std/${f}: ${unproven} unproven, ${skipped} not verifiable, ${v.gen.fns.length - v.ending} not proven to terminate\n` + v.lines.map((l) => l.text).join('\n')); }
  }
  // the web example must compile to WebAssembly whole: a function left out would only show in a browser
  if (mine()) {
    const w = S.webModule(fs.readFileSync(path.join(root, 'examples/web/town.spr'), 'utf8'), { name: 'town.spr' });
    if (!w.errors.length && !w.skipped.length) pass++;
    else { fail++; console.log('FAIL web/town.spr: ' + (w.errors[0] || w.skipped[0].name + ': ' + w.skipped[0].reason)); }
  }
  // ---- which type a name means (src/names.js)
  if (mine()) {
    const modules = {
      plane: 'struct Point { x: int, y: int }\nstruct Only { n: int }\nenum Side { Left, Right(by: int) }\nfn at(x: int) -> Point { Point { x: x, y: 0 } }\nfn Only(n: int) -> int { n * 2 }\nfn size(s: Side) -> int { match s { Left => 1, Right(n) => n } }\nfn twice(T: type, v: T) -> [T] { [v, v] }',
      globe: 'struct Point { lat: float }\nstruct Side { deg: int }\nfn here() -> Point { Point { lat: 1.5 } }', mid: 'import plane\nfn at() -> plane.Point { plane.at(1) }',
      wrong: 'struct Point { a: int }\nfn f() -> int { Point { a: "x" }.a }',
      lost: 'fn g() -> int { 1 }\nfn f(p: nope.Point) -> int { 1 }',
    };
    for (const [name, code, want] of [
      ['two modules', 'import plane\nimport globe\nfn f(p: Point) { print(p) }', "'Point' could be plane.Point or globe.Point"],
      ['no such module', 'fn f(p: plane.Point) { print(p) }', "no module named 'plane' is imported here"],
      ['no such type', 'import plane\nprint(plane.Pt { x: 1 })', "plane has no type called 'Pt'"],
      ['two types', 'import plane\nstruct Point { a: int }\nlet p: Point = plane.at(1)', "'p' is declared Point but this is plane.Point"],
      ['twice in a file', 'struct A { x: int }\nstruct A { y: int }', "struct 'A' declared twice"],
      ['an error in a module', 'import wrong\nstruct Point { b: int }\nprint(wrong.f())', "field 'a' wants int, got str"],
      ['without the module', 'import plane\nlet p = Point { x: 1, y: 2 }\nfn f(o: Only) -> int { o.n }\nprint(p, plane.at(3) == Point { x: 3, y: 0 }, f(Only { n: 4 }), Side.Right(3))', 'Point{x: 1, y: 2} true 4 Side.Right(by: 3)'],
      ['a module of a module', 'import mid\nlet p = Point { x: 1, y: 0 }\nprint(p == mid.at())', 'true'],
      ['a variable called like a type', 'import plane\nstruct Point { a: int }\nlet Side = 5\nprint(Side + 1, plane.size(plane.Side.Left), plane.size(plane.Side.Right(7)))', '6 1 7'],
      ['a type parameter called like a type', 'import plane\nimport globe\nfn two(Point: type, v: Point) -> [Point] { [v, v] }\nprint(two(int, 3))', '[3, 3]'],
      ['a type passed on', 'import plane\nstruct Point { a: int }\nprint(plane.twice(Point, Point { a: 1 }), plane.twice(plane.Point, plane.at(2)), type_name(plane.Point))', '[Point{a: 1}, Point{a: 1}] [Point{x: 2, y: 0}, Point{x: 2, y: 0}] Point'],
      ['matching', 'import plane\nenum Side { Up(by: int) }\nfn n(s: plane.Side) -> int { match s { plane.Side.Left => 0, plane.Side.Right(by) => by } }\nprint(n(plane.Side.Right(4)), plane.Side.Right(4), Side.Up(1))', '4 Side.Right(by: 4) Side.Up(by: 1)'],
      ['a function called like a type', 'import plane\nprint(plane.Only(4), plane.Only { n: 1 })', '8 Only{n: 1}'],
      ['a parameter called like a module', 'import plane\nfn f(plane: plane.Point) -> int { plane.x }\nprint(f(plane.at(6)), plane.size(plane.Side.Left))', '6 1'],
      ['a missing field', 'import plane\nstruct Point { a: int }\nprint(plane.Point { x: 1 })', "missing field 'y' in plane.Point"],
      ['while compiling', 'import plane\nstruct Point { a: int }\nlet base: plane.Point = plane.Point { x: 7, y: 1 }\nprint(comptime [plane.Point { x: base.x, y: 2 }], comptime Point { a: 3 }, comptime { plane.at(5) })', '[Point{x: 7, y: 2}] Point{a: 3} Point{x: 5, y: 0}'],
      ['fields', 'import globe\nstruct Point { q: int }\nstruct Has { p: Point, o: globe.Point, l: [map[globe.Point]] }\nprint(Has { p: Point { q: 1 }, o: globe.here(), l: [] })', 'Has{p: Point{q: 1}, o: Point{lat: 1.5}, l: []}'],
    ]) {
      const lines = [];
      try { const r = await S.run(code, { modules, out: (s) => lines.push(s) }); for (const e of r.errors) lines.push(e.message); } catch (e) { lines.push('stopped: ' + e.message); }
      if (lines.join('\n').startsWith(want)) pass++; else { fail++; console.log(`FAIL names: ${name}\n${lines.join('\n')}`); }
    }
    const wrong = S.compile('import wrong\nstruct Point { b: int }\nprint(wrong.f())', { modules }).errors[0];
    const lost = S.compile('import lost\nprint(lost.g())', { modules }).errors[0];
    if (wrong.file === 'wrong' && wrong.line === 2 && lost.file === 'lost' && lost.line === 2) pass++; else { fail++; console.log('FAIL names: an error says which module it is in'); }
    const inside = S.compile('import till\nprint(till.rate)', { modules: { till: 'var rate = 3\nfn the() -> int { rate }' } }).errors[0];
    if (inside.line === 2 && inside.message.includes("'rate' is a variable of module 'till', and only its functions can be used from outside")) pass++; else { fail++; console.log('FAIL names: a variable of a module: ' + inside.message); }
    const web = await S.open('import plane\nstruct Point { a: int }\nfn sum(ps: [plane.Point]) -> int { var t = 0; for p in ps { t += p.x }; t }\nfn one() -> plane.Point { plane.Point { x: 2, y: 3 } }', { modules });
    let no = ''; try { web.fns.sum([{ $s: 'Other', x: 1, y: 2 }]); } catch (e) { no = e.message; }
    if (web.fns.sum([{ $s: 'Point', x: 4, y: 2 }]) === 4 && web.fns.one().x === 2 && /takes plane\.Point/.test(no)) pass++; else { fail++; console.log('FAIL names: from JavaScript: ' + no); }
    const uses = S.compile('import stats\nfn f(l: stats.Line) -> float { l.r }\nprint(f(stats.Line { slope: 0.0, start: 0.0, r: 1.0 }))');
    if (!S.lint(uses.ast).some((w) => /imported/.test(w.message))) pass++; else { fail++; console.log('FAIL names: naming a type is using its module'); }
  }
  // ---- mistakes that are found while compiling, each next to something like it that's fine: '==' between things that can never be
  // the same, `a < b < c`, a function called before a variable that it uses has its value, `inout` for a number
  if (mine()) for (const [code, want] of [
    ['print(1 == "a")', "can't compare int with str"], ['let x = 3\nprint(0 <= x == 1)', "can't compare bool with int"], ['print([1] != 1)', "can't compare [int] with int"],
    ['struct A { x: int }\nstruct B { x: int }\nprint(A { x: 1 } == B { x: 1 })', "can't compare A with B"], ['fn f(s: str, n: int) -> bool { s != n }\nprint(f("1", 1))', "can't compare str with int"],
    ['fn f(x: any) -> bool { x == 1 }\nlet none: [int] = []\nprint(1 == 1.0, 2.5 != 2, "a" == "a", none == [], [1.0] == [1.0], f(1), f("1"), true != (1 < 2))', 'true true true true true true false false'],
    ['let a = f()\nvar g = 5\nfn f() -> int { h(1) }\nfn h(x: int) -> int { if x > 0 { f(); g } else { h(x) } }\nprint(a)', "'f' uses 'g', which has no value yet at this point"], ['let g = 1 + f()\nfn f() -> int { g }\nprint(g)', "'f' uses 'g', which has no value yet at this point"],
    ['print(k(1))\nvar g = 5\nprint(f(), g)\nfn f() -> int { g = 8; k(g) }\nfn k(x: int) -> int { x + 1 }\nlet c = comptime k(6)\nprint(c)', '2\n9 8\n7'], ['var g = 5\nfn f() -> int { g }\nprint(comptime f())', "comptime code can't use 'g': it only exists when the program runs"],
    ['fn f(n: inout int) { }\nprint(1)', "'n': inout only works on structs for now"], ['extern "m" { fn frexp(x: float, e: inout int) -> float }\nprint(1)', "'e': inout only works on structs for now"],
    ['struct P { x: int }\nfn f(p: inout P) { p.x += 1 }\nvar p = P { x: 1 }\nf(&p)\nprint(p.x)', '2'],
  ]) {
    const lines = []; try { const r = await S.run(code, { out: (s) => lines.push(s) }); for (const e of r.errors) lines.push(e.message); } catch (e) { lines.push('stopped: ' + e.message); }
    if (lines.join('\n') === want) pass++; else { fail++; console.log(`FAIL mistakes: ${code}\n${lines.join('\n')}`); }
  }
  // ---- sprout fmt: every program here is written as it writes it, and it never changes what one means
  if (mine()) { const r = cp.spawnSync(process.execPath, [path.join(__dirname, 'fmt.js'), '1'], { encoding: 'utf8' }); if (r.status === 0) pass++; else { fail++; console.log('FAIL fmt\n' + r.stdout + r.stderr); } }
  // ---- the command line: the same program run and built must print the same; bad input exits non-zero
  if (mine()) {
    const cp = require('child_process'), os = require('os'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-cli-'));
    const bin = path.join(__dirname, '..', 'bin', 'sprout');
    const cli = (...a) => { const r = cp.spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8', cwd: d, env: { ...process.env, SPROUT_CACHE: path.join(d, 'cache') } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
    const expect = (name, ok, r) => { if (ok) pass++; else { fail++; console.log(`FAIL cli: ${name}\n${JSON.stringify(r)}`); } };
    fs.writeFileSync(path.join(d, 'shapes.spr'), 'fn area(w: int, h: int) -> int { w * h }\n');
    fs.writeFileSync(path.join(d, 'main.spr'), 'import shapes\nprint(shapes.area(6, 7))\nwrite_file("note.txt", "hi")\nprint(text(read_file("note.txt")) or "none", exists("nope.txt"))\n');
    fs.writeFileSync(path.join(d, 'endless.spr'), 'fn f() -> int {\n  var i = 0\n  while true { i = (i + 1) % 7 }\n  i\n}\nprint(comptime f())\n');
    fs.writeFileSync(path.join(d, 'bad.spr'), 'print(1 +)\n');
    fs.writeFileSync(path.join(d, 'over.spr'), 'fn avg(a: int, b: int) -> int <pure> { (a + b) / 2 }\nprint(avg(1, 3))\n');
    let r = cli('run', 'main.spr'); expect('run', r.code === 0 && r.out === '42\nhi false\n', r);
    // files ended in .sp once: those still run, and find each other. Of two with one name, the new one counts
    fs.mkdirSync(path.join(d, 'old')); fs.writeFileSync(path.join(d, 'old/shapes.sp'), 'fn area(w: int, h: int) -> int { w * h }\n'); fs.writeFileSync(path.join(d, 'old/first.sp'), 'import shapes\nprint(shapes.area(6, 7))\n');
    r = cli('run', 'old/first.sp'); expect('files that end in .sp', r.code === 0 && r.out === '42\n', r); r = cli('verify', 'old/first.sp'); expect('verify reads those too', r.code === 0, r);
    fs.writeFileSync(path.join(d, 'old/shapes.spr'), 'fn area(w: int, h: int) -> int { w + h }\n'); r = cli('run', 'old/first.sp'); expect('a file that ends in .spr comes first', r.code === 0 && r.out === '13\n', r);
    // a file's name that grew where it is, after it had been longer: the system reads a name up to the first zero
    fs.writeFileSync(path.join(d, 'names.spr'), 'fn piece(n: int) -> str { if n > 0 { "and-seventeen-now" } else { "" } }\nvar s = repeat("a-name-that-grows-", 9)\ns += "0123456789-0123456789"\ntry { s += "a-long-piece-that-comes-and-goes-again-" + piece(1); fail } else { }\ns += piece(2)\nwrite_file(s, "there")\nprint(text(read_file(repeat("a-name-that-grows-", 9) + "0123456789-0123456789and-seventeen-now")) or "none")\n');
    r = cli('run', 'names.spr'); expect('a file name that grew', r.code === 0 && r.out === 'there\n', r);
    // building it again takes the program that was kept; a changed one is built anew, and only the last few are kept
    { const say = (t) => { fs.writeFileSync(path.join(d, 'kept.spr'), `print("${t}")\n`); const b = cli('build', 'kept.spr', '-o', 'kept'); return b.code === 0 && cp.spawnSync(path.join(d, 'kept'), { encoding: 'utf8' }).stdout; };
      const kept = () => fs.readdirSync(path.join(d, 'cache')).filter((f) => f.startsWith('program-'));
      if (cp.spawnSync('clang', ['--version']).status === 0) {
        const one = say('one'), n = kept().length, again = say('one'), m = kept().length; expect('a program kept', one === 'one\n' && again === one && n === 1 && m === 1, [one, again, n, m]);
        fs.writeFileSync(path.join(d, 'cache', kept()[0]), '#!/bin/sh\necho kept\n'); r = say('one'); expect('the kept one is used', r === 'kept\n', r);
        r = say('two'); expect('a changed program', r === 'two\n' && kept().length === 2, r);
        for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(d, 'cache', `program-old${i}`), ''); r = say('three'); expect('old programs are forgotten', r === 'three\n' && kept().length === 40, [r, kept().length]);
      } }
    r = cli('check', 'bad.spr'); expect('check reports errors', r.code === 1 && /unexpected/.test(r.err), r);
    r = cli('verify', 'over.spr', '--all'); expect('verify finds overflow', r.code === 1 && /overflow/.test(r.out), r);
    // modules beside the program, with a type of the same name in each
    fs.writeFileSync(path.join(d, 'plane.spr'), 'struct Point { x: int, y: int }\nenum Side { Left, Right(by: int) }\nfn at(x: int) -> Point { Point { x: x, y: 0 } }\nfn side(x: int) -> Side { if x < 0 { Side.Left } else { Side.Right(x) } }\n');
    fs.writeFileSync(path.join(d, 'globe.spr'), 'import plane\nstruct Point { lat: float }\nfn here() -> Point { Point { lat: 1.5 } }\nfn flat() -> plane.Point { plane.Point { x: 8, y: 9 } }\n');
    fs.writeFileSync(path.join(d, 'types.spr'), 'import plane\nimport globe\nstruct Point { name: str }\nenum Side { Heads }\nfn right(p: plane.Point) -> int\n  requires p.x < 1000\n  ensures result > p.x\n{ let q = plane.Point { x: p.x + 1, y: p.y }; q.x }\nprint(Point { name: "me" }, plane.at(3), globe.here(), globe.flat(), right(plane.at(3)), Side.Heads, plane.side(4))\nmatch plane.side(5) { plane.Side.Left => print("left"), Right(n) => print(n) }\n');
    fs.writeFileSync(path.join(d, 'which.spr'), 'import plane\nimport globe\nfn f(p: Point) { print(p) }\n');
    const typed = 'Point{name: "me"} Point{x: 3, y: 0} Point{lat: 1.5} Point{x: 8, y: 9} 4 Side.Heads Side.Right(by: 4)\n5\n';
    r = cli('run', 'types.spr'); expect('types with one name', r.code === 0 && r.out === typed, r);
    r = cli('verify', 'types.spr'); expect('verify reads modules', r.code === 0 && /proven/.test(r.out), r);
    r = cli('check', 'which.spr'); expect('a name two modules have', r.code === 1 && /'Point' could be plane\.Point or globe\.Point/.test(r.err), r);
    r = cli('check', 'endless.spr'); expect('endless comptime stops', r.code === 1 && /more than 50 million steps/.test(r.err), r);
    r = cli('run', 'gone.spr'); expect('missing file', r.code === 1 && /can't read/.test(r.err), r);
    r = cli('nonsense'); expect('unknown command', r.code === 1, r);
    // one JavaScript file, in Node and as a page would run it; what's printed arrives whole and before the message of what stopped it
    fs.writeFileSync(path.join(d, 'many.spr'), 'fn at(i: int) -> int requires i < 50000 { i * 3 }\nfor i in 0..60000 { print("line", at(i)) }\n');
    const node = (f) => { const x = cp.spawnSync(process.execPath, [f], { encoding: 'utf8', cwd: d }); return { code: x.status, out: x.stdout, err: x.stderr }; }, lines = Array.from({ length: 50000 }, (_, i) => `line ${i * 3}\n`).join('');
    r = cli('build', 'main.spr', '--js'); expect('build --js', r.code === 0 && node('main.js').out === '42\nhi false\n', [r, node('main.js')]);
    r = cli('build', 'old/first.sp', '--js'); expect('what is built from an old file has the right name', r.code === 0 && node('first.js').out === '13\n', r);
    { const said = []; await new Promise((ok) => { require('vm').runInNewContext(fs.readFileSync(path.join(d, 'main.js'), 'utf8'), { console: { log: (s) => { said.push(s); if (said.length === 2) ok(); } }, atob, TextEncoder, TextDecoder }); setTimeout(ok, 5000).unref(); }); expect('build --js in a page', said.join() === '42,hi false', said); }
    r = cli('build', 'many.spr', '--js', '-o', 'lines.js'); for (const x of [cli('run', 'many.spr'), cli('run', 'many.spr', '--js'), node('lines.js')]) expect('many lines, then a stop', x.code === 3 && x.out === lines && /^contract broken: requires i < 50000/.test(x.err), { code: x.code, length: x.out.length, err: x.err });
    fs.writeFileSync(path.join(d, 'paged.spr'), 'import page\nwhile page.next() { page.put("p", "hi") }\n');
    r = cli('build', 'paged.spr', '--js'); expect('build --js of a page', r.code === 1 && /build it without --js/.test(r.err), r);
    if (cp.spawnSync('clang', ['--version']).status === 0) for (const k of ['first build', 'cached build', 'portable build']) {
      r = cli('build', 'main.spr', '-o', 'prog', ...(k === 'portable build' ? ['--portable'] : [])); const x = cp.spawnSync(path.join(d, 'prog'), { encoding: 'utf8', cwd: d });
      expect(k, r.code === 0 && x.stdout === '42\nhi false\n', { r, out: x.stdout });
      if (k === 'cached build') { fs.rmSync(path.join(d, 'a-name-that-grows-'.repeat(9) + '0123456789-0123456789and-seventeen-now')); r = cli('build', 'names.spr', '-o', 'names'); const y = cp.spawnSync(path.join(d, 'names'), { encoding: 'utf8', cwd: d }); expect('a file name that grew, natively', r.code === 0 && y.stdout === 'there\n', { r, out: y.stdout }); }
    }
    // a file that a program takes along lies beside it, wherever it's started from; or else where it's started. It's in there on every backend, on the web without a detour
    fs.mkdirSync(path.join(d, 'deep')); fs.writeFileSync(path.join(d, 'deep', 'words.txt'), 'taken along'); fs.writeFileSync(path.join(d, 'here.txt'), 'here'); fs.writeFileSync(path.join(d, 'deep', 'here.txt'), 'beside it'); fs.writeFileSync(path.join(d, 'start.txt'), 'at the start');
    fs.writeFileSync(path.join(d, 'deep', 'takes.spr'), 'fn size() -> int { len(embed_bytes("words.txt")) }\nprint(embed("words.txt"), size(), embed("here.txt"), embed("start.txt"), comptime len(read_file("words.txt") or new_bytes(0)))\n'); const taken = 'taken along 11 beside it at the start 11\n';
    r = cli('run', 'deep/takes.spr'); expect('a file taken along', r.code === 0 && r.out === taken, r); r = cli('verify', 'deep/takes.spr'); expect('verify finds it too', r.code === 0, r);
    r = cli('build', 'deep/takes.spr', '--js', '-o', 'takes.js'); expect('and it is in what was built', r.code === 0 && node('takes.js').out === taken, [r, node('takes.js')]);
    if (cp.spawnSync('clang', ['--version']).status === 0) { r = cli('build', 'deep/takes.spr', '-o', 'takes'); const x = cp.spawnSync(path.join(d, 'takes'), { encoding: 'utf8', cwd: os.tmpdir() }); expect('and natively', r.code === 0 && x.stdout === taken, { r, out: x.stdout }); }
    { const code = 'fn size() -> int { len(embed_bytes("a.bin")) }\nfn at(i: int) -> int { embed_bytes("a.bin")[i] or -1 }\nfn other() -> int { size() }', o = { readFile: () => new Uint8Array([7, 8, 9]) }, web = await S.open(code, o), m = S.webModule(code, o);
      expect('and on the web', web.skipped.length === 0 && web.fns.size() === 3 && web.fns.at(2) === 9 && m.skipped.length === 0 && ['size', 'at', 'other'].every((n) => m.fns.includes(n)), [web.skipped, m.skipped, m.fns]); }
    fs.rmSync(d, { recursive: true, force: true });
  }
  console.log(`${pass} passed, ${fail} failed${hasClang ? '' : ' (no clang: native builds skipped)'}`);
  process.exit(fail ? 1 : 0);
})();
