// Random programs about enums that can hold themselves (trees, linked lists, two kinds that hold each other): made, taken apart, compared,
// kept in lists, structs and maps' neighbours, and replaced round after round, so that what a loop had before has to go (src/tidy.js).
// JavaScript, WebAssembly and native must print the same. Then programs that make garbage by the hundreds of megabytes, with little room.
//   node tests/trees_fuzz.js [programs] [seed]        NATIVE=0 leaves native out, VALGRIND=1 also checks its memory; SPROUT=folder tests the compiler in another folder
//   ONLY=room runs just the ones that need to clean up
// `TIDY=1 node tests/stress.js trees_fuzz 40 7` cleans up in every round that took some memory.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 20), native = process.env.NATIVE !== '0', mem = process.env.VALGRIND === '1', only = process.env.ONLY || '', tidy = !!process.env.TIDY; let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (k) => rnd(100) < k;

// ---- types: 'int', 'float', 'bool', 'str', '[T]', or the name of an enum (T0, T1: can hold itself, P0: can't) or a struct (S0, S1) ----
let enums, structs, count;
const of = (t) => t.slice(1, -1), isList = (t) => t[0] === '[', isTree = (t) => t[0] === 'T', name = (p) => p + count++;
const fieldsOf = (t) => (enums.has(t) ? enums.get(t).flatMap((c) => c.fields) : structs.get(t) || []).map((f) => f.type);
const reaches = (t, ok, seen = new Set()) => ok(t) || (isList(t) ? reaches(of(t), ok, seen) : !seen.has(t) && (seen.add(t), fieldsOf(t).some((x) => reaches(x, ok, seen))));
const comparable = (t) => !reaches(t, isList);      // == on what has lists in it stays on JavaScript
function types() {
  enums = new Map(); structs = new Map(); count = 0;
  const trees = often(50) ? ['T0', 'T1'] : ['T0'], flat = often(50) ? ['P0'] : [], ss = often(70) ? (often(40) ? ['S0', 'S1'] : ['S0']) : [], lists = often(55);
  const plain = () => pick(['int', 'int', 'int', 'str', 'str', 'float', 'bool']);
  const some = (inTree) => { const k = rnd(100); return k < 45 ? plain() : inTree && k < 70 ? pick(trees) : k < 80 && ss.length ? pick(ss) : k < 86 && flat.length ? 'P0' : lists && k < 97 ? `[${pick(['int', 'str', 'bool', ...(inTree || often(50) ? trees : []), ...(inTree ? ss : [])])}]` : plain(); };
  const fields = (n, f) => Array.from({ length: n }, (_, i) => ({ name: 'abcdefg'[i], type: f() }));
  for (const t of flat) enums.set(t, [{ name: 'Pa', fields: fields(rnd(3), plain) }, { name: 'Pb', fields: fields(rnd(3), plain) }, { name: 'Pc', fields: [] }]);
  for (const [i, s] of ss.entries()) structs.set(s, fields(1 + rnd(4), () => (i && often(25) ? ss[0] : often(30) ? pick(trees) : plain())));
  for (const [i, t] of trees.entries()) {
    const cs = [{ name: 'A' + i, fields: often(50) ? [] : fields(1 + rnd(2), plain) }], more = 1 + rnd(3);
    for (let k = 0; k < more; k++) {
      const fs = fields(1 + rnd(4), () => some(true)); if (!k) fs[rnd(fs.length)].type = pick([t, t, trees[trees.length - 1 - i]]);
      cs.push({ name: 'BCDE'[k] + i, fields: fs });
    }
    if (often(30)) cs.push({ name: 'F' + i, fields: [] });
    enums.set(t, cs);
  }
  if (trees.length > 1 && !reaches('T1', (x) => x === 'T0', new Set())) enums.get('T1')[1].fields[0].type = 'T0';
}
const declare = () => [...structs].map(([s, fs]) => `struct ${s} { ${fs.map((f) => `${f.name}: ${f.type}`).join(', ')} }`).concat([...enums].map(([e, cs]) => `enum ${e} { ${cs.map((c) => c.name + (c.fields.length ? `(${c.fields.map((f) => `${f.name}: ${f.type}`).join(', ')})` : '')).join(', ')} }`)).join('\n');
const typeName = (t) => t.replace(/\[/g, 'l').replace(/\]/g, '');

// ---- what every type gets: mk (make one, d deep, from a number), sh (its text), ha (a number from all that's in it), re (the same with changes) ----
const LONG = '"a longer piece of text, "';
const make = (t, d, k) => (t === 'int' ? `(${k}) % 97` : t === 'float' ? `float((${k}) % 9) * 0.25` : t === 'bool' ? `(${k}) % 3 == 0` : t === 'str' ? `mkstr(${k})` : `mk${typeName(t)}(${d}, (${k}) % 997)`);
const show = (t, x) => (t === 'str' ? x : t === 'int' ? `str(${x})` : t === 'float' ? `str(floor(${x} * 8.0))` : t === 'bool' ? `(if ${x} { "y" } else { "n" })` : `sh${typeName(t)}(${x})`);
const hash = (t, x) => (t === 'int' ? x : t === 'str' ? `hastr(${x})` : t === 'float' ? `floor(${x} * 8.0)` : t === 'bool' ? `(if ${x} { 1 } else { 2 })` : `ha${typeName(t)}(${x})`);
const redo = (t, x, k) => (t === 'int' ? `(${x} + ${k}) % 97` : t === 'str' ? `(if ${k} % 5 == 0 { ${x} + "." } else { ${x} })` : t === 'float' ? `${x} * 0.5` : t === 'bool' ? `!${x}` : `re${typeName(t)}(${x}, ${k} + 1)`);
const literal = (t, c, args) => `${t}.${c.name}${args.length ? `(${args.join(', ')})` : ''}`, vars = (c) => (c.fields.length ? `(${c.fields.map((f) => f.name).join(', ')})` : '');
function library() {
  const out = [`fn mkstr(k: int) -> str { if k % 7 == 0 { repeat("ab" + str(k), 90) } else { if k % 3 == 0 { ${LONG} + str(k) } else { slice("abcdefghij", k % 5, 5 + k % 4) or "" } } }`, 'fn hastr(s: str) -> int { var h = len(s); if len(s) > 2 { h = h * 3 + (code(s[len(s) / 2] or "") or 0) }; h % 9973 }'];
  const all = [...enums.keys(), ...structs.keys()], lists = new Set(['[int]', '[str]', ...all.map((t) => `[${t}]`), ...all.flatMap((t) => fieldsOf(t).filter(isList))]);
  for (const t of all) {
    const n = typeName(t), cs = enums.get(t), fs = structs.get(t);
    if (cs) {
      const make1 = (c, i) => literal(t, c, c.fields.map((f, j) => make(f.type, 'd - 1', `k * ${3 + j} + ${i + j}`))), rest = cs.slice(1);
      out.push(`fn mk${n}(d: int, k: int) -> ${t} { if d <= 0 { ${make1(cs[0], 0)} } else { ${rest.map((c, i) => (i < rest.length - 1 ? `if (k + d) % ${rest.length} == ${i} { ${make1(c, i + 1)} } else { ` : make1(c, i + 1))).join('')}${' }'.repeat(rest.length - 1)} } }`);
      out.push(`fn sh${n}(t: ${t}) -> str { match t { ${cs.map((c) => `${c.name}${vars(c)} => { "${c.name}"${c.fields.map((f) => ` + " " + ${show(f.type, f.name)}`).join('')}${c.fields.length ? ' + ")"' : ''} }`).join(' ')} } }`);
      out.push(`fn ha${n}(t: ${t}) -> int { match t { ${cs.map((c, i) => `${c.name}${vars(c)} => { ${c.fields.reduce((e, f) => `(${e} * 31 + ${hash(f.type, f.name)}) % 1000003`, String(i + 3))} }`).join(' ')} } }`);
      out.push(`fn re${n}(t: ${t}, k: int) -> ${t} { match t { ${cs.map((c) => `${c.name}${vars(c)} => { ${literal(t, c, c.fields.map((f) => redo(f.type, f.name, 'k')))} }`).join(' ')} } }`);
      out.push(`fn no${n}(t: ${t}, k: int) -> ${t} <fails> { if k % 3 == 0 { fail "no" }; ${redo(t, 't', 'k')} }`);
    } else {
      out.push(`fn mk${n}(d: int, k: int) -> ${t} { ${t} { ${fs.map((f, j) => `${f.name}: ${make(f.type, 'd - 1', `k * ${5 + j} + ${j}`)}`).join(', ')} } }`);
      out.push(`fn sh${n}(t: ${t}) -> str { "{"${fs.map((f) => ` + ${show(f.type, 't.' + f.name)} + ";"`).join('')} + "}" }`);
      out.push(`fn ha${n}(t: ${t}) -> int { ${fs.reduce((e, f) => `(${e} * 37 + ${hash(f.type, 't.' + f.name)}) % 1000003`, '5')} }`);
      out.push(`fn re${n}(t: ${t}, k: int) -> ${t} { ${t} { ${fs.map((f) => `${f.name}: ${redo(f.type, 't.' + f.name, 'k')}`).join(', ')} } }`);
      out.push(`fn ch${n}(t: inout ${t}, k: int) -> int { ${fs.map((f) => (often(60) ? `t.${f.name} = ${often(50) ? make(f.type, '1', 'k') : redo(f.type, 't.' + f.name, 'k')}; ` : '')).join('')}k + 1 }`);
    }
  }
  for (const l of lists) {
    const t = of(l), n = typeName(l); if (!enums.has(t) && !structs.has(t) && !['int', 'str', 'bool'].includes(t)) continue;
    out.push(`fn mk${n}(d: int, k: int) -> ${l} { let r: ${l} = []; if d > 0 { for i in 0..(k % 3) { push(r, ${make(t, 'd - 1', 'k + i * 7')}) } }; r }`);
    out.push(`fn sh${n}(xs: ${l}) -> str { var r = "["; for x in xs { r += ${show(t, 'x')} + "," }; r + "]" }`);
    out.push(`fn ha${n}(xs: ${l}) -> int { var h = 7; for x in xs { h = (h * 41 + ${hash(t, 'x')}) % 1000003 }; h }`);
    out.push(`fn re${n}(xs: ${l}, k: int) -> ${l} { let r: ${l} = []; for x in xs { push(r, ${redo(t, 'x', 'k')}) }; r }`);
  }
  return out.join('\n');
}

// ---- expressions; c: { vars: [{ name, type, set }], loops, can: a failure is caught, walked: lists a loop goes over } ----
const having = (c, t) => {      // what there is of a type: variables, fields of structs, elements
  const out = [];
  for (const v of c.vars) {
    if (v.type === t) out.push(v.name);
    if (structs.has(v.type)) for (const f of structs.get(v.type)) if (f.type === t) out.push(`${v.name}.${f.name}`);
  }
  return out;
};
function ex(t, c, d = 2) {
  const have = having(c, t), some = [];
  if (have.length) for (let i = 0; i < 3; i++) some.push(() => pick(have));
  if (d <= 0) return some.length && often(80) ? some[0]() : make(t, '1', String(rnd(30)));
  const sub = (x) => ex(x, c, d - 1), n = () => sub('int'), lists = having(c, `[${t}]`), trees = [...enums.keys()].filter(isTree);
  if (lists.length) some.push(() => `(${pick(lists)}[(${n()}) % 4] or ${sub(t)})`, () => (c.walked ? sub(t) : `(pop(${pick(lists)}) or ${sub(t)})`));
  some.push(() => `(if (${sub('bool')}) { ${sub(t)} } else { ${sub(t)} })`);
  if (isTree(t) || t === 'P0') {
    some.push(() => { const k = pick(enums.get(t)); return literal(t, k, k.fields.map((f) => sub(f.type))); }, () => `re${t}(${sub(t)}, ${n()})`, () => make(t, String(1 + rnd(3)), n()), () => `(no${t}(${sub(t)}, ${n()}) or ${sub(t)})`);
    const s = sub(t), arms = enums.get(t).map((k) => { const names = k.fields.map(() => name('q')), i = k.fields.findIndex((f) => f.type === t && often(80)); return `${k.name}${names.length ? `(${names.join(', ')})` : ''} => { ${i >= 0 ? names[i] : ex(t, { ...c, vars: [...c.vars, ...k.fields.map((f, j) => ({ name: names[j], type: f.type }))] }, 0)} }`; });
    some.push(() => `(match (${s}) { ${arms.join(' ')} })`);
  } else if (structs.has(t)) some.push(() => `${t} { ${structs.get(t).map((f) => `${f.name}: ${sub(f.type)}`).join(', ')} }`, () => `re${t}(${sub(t)}, ${n()})`);
  else if (isList(t)) some.push(() => `[${sub(of(t))}, ${sub(of(t))}]`, () => make(t, '2', n()), () => make(t, '2', n()));
  else if (t === 'int') {
    some.push(() => `(${n()} + ${n()}) % 97`, () => `(${n()} * ${n()} + ${rnd(9)}) % 89`, () => String(rnd(40)), () => `len(${sub('str')})`);
    for (const x of [pick(trees), ...(structs.size ? ['S0'] : []), '[str]']) some.push(() => `${hash(x, sub(x))} % 50`);
  } else if (t === 'float') some.push(() => `(${sub('float')} * 0.5 + 1.0)`, () => `float(${n()} % 8) * 0.125`);
  else if (t === 'bool') {
    const same = ['int', 'str', ...enums.keys(), ...structs.keys()].filter(comparable);
    for (let i = 0; i < 2; i++) some.push(() => { const x = pick(same); return `(${sub(x)}) ${pick(['==', '!='])} (${sub(x)})`; });
    some.push(() => `${n()} < ${n()}`, () => `(${sub('bool')} && ${sub('bool')})`, () => `(${sub('bool')} || ${sub('bool')})`);
  } else if (t === 'str') {
    const x = pick([...trees, ...structs.keys(), '[int]']);
    some.push(() => `(${sub('str')} + ${sub('str')})`, () => `str(${n()})`, () => `upper(${sub('str')})`, () => `(slice(${sub('str')}, ${rnd(4)}, ${4 + rnd(300)}) or ${sub('str')})`, () => `sh${typeName(x)}(${sub(x)})`, () => `replace(${sub('str')}, "a", ${pick(['"-"', '"aa"', '""'])})`);
  }
  return pick(some)();
}

// ---- statements ----
const block = (c, n, more = {}) => { const x = { ...c, vars: [...c.vars, ...(more.vars || [])], ...(more.set || {}) }; return `{ ${Array.from({ length: n }, () => st(x)).join('; ')} }`; };
function st(c) {
  c = { ...c, deep: (c.deep || 0) + 1 };       // (without an end to that, one program in a hundred gets endlessly large)
  const types = ['int', 'str', ...enums.keys(), ...enums.keys(), ...structs.keys()], lists = c.vars.filter((v) => isList(v.type)), k = rnd(c.deep > 5 ? 72 : 100), can = c.vars.filter((v) => v.set);
  if (k < 10) { const t = pick([...types, `[${pick(types)}]`]), v = name('v'), e = ex(t, c); c.vars.push({ name: v, type: t, set: true }); return `var ${v}: ${t} = ${e}`; }
  if (k < 40 && can.length) {
    const v = pick(can);
    if (v.type === 'str' && often(50)) return often(70) ? `${v.name} += ${ex('str', c, 1)}; if len(${v.name}) > 3000 { ${v.name} = slice(${v.name}, 100, 900) or "" }` : `${v.name} = ${ex('str', c)}`;
    return `${v.name} = ${ex(v.type, c)}${v.type === 'str' ? `; if len(${v.name}) > 3000 { ${v.name} = "" }` : ''}`;
  }
  if (k < 48) { const s = can.filter((v) => structs.has(v.type)); if (s.length) { const v = pick(s), f = pick(structs.get(v.type)); return often(60) ? `${v.name}.${f.name} = ${ex(f.type, c)}` : `h = (h + ch${v.type}(&${v.name}, ${ex('int', c, 1)})) % 9973`; } }
  if (k < 62 && lists.length) {
    const v = pick(lists), t = of(v.type), e = ex(t, c);
    if (often(55) && !c.walked) return `push(${v.name}, ${e}); if len(${v.name}) > 12 { ${v.set ? `${v.name} = [${ex(t, c, 0)}]` : `pop(${v.name}) or ${e}`} }`;
    return `try { ${v.name}[${ex('int', c, 1)} % 5] = ${e} } else { h += 1 }`;
  }
  if (k < 72) return `h = (h * 3 + ${hash(...(() => { const t = pick([...types, '[str]']); return [t, ex(t, c)]; })())}) % 9973`;
  if (k < 79) return `if (${ex('bool', c)}) ${block(c, 1 + rnd(2))}${often(50) ? ` else ${block(c, 1 + rnd(2))}` : ''}`;
  if (k < 86 && c.loops < 2) {
    const o = { loops: c.loops + 1 };
    if (lists.length && often(40)) { const v = pick(lists), x = name('x'); return `for ${x} in ${v.name} ${block(c, 1 + rnd(2), { vars: [{ name: x, type: of(v.type) }], set: { ...o, walked: true } })}`; }
    if (often(40)) { const j = name('j'); return `var ${j} = 0; while ${j} < ${2 + rnd(5)} { ${j} += 1; ${often(30) ? `if (${ex('bool', c, 1)}) { ${pick(['break', 'continue'])} }; ` : ''}${Array.from({ length: 1 + rnd(2) }, () => st({ ...c, ...o, vars: [...c.vars, { name: j, type: 'int' }] })).join('; ')} }`; }
    const i = name('i'); return `for ${i} in 0..${2 + rnd(6)} ${block(c, 1 + rnd(3), { vars: [{ name: i, type: 'int' }], set: o })}`;
  }
  if (k < 93) { const t = pick([...enums.keys()]); return `match (${ex(t, c)}) { ${enums.get(t).map((a) => { const names = a.fields.map(() => name('q')); return `${a.name}${names.length ? `(${names.join(', ')})` : ''} => ${block(c, 1, { vars: a.fields.map((f, j) => ({ name: names[j], type: f.type })) })}`; }).join(' ')} }`; }
  return `try { ${st({ ...c, vars: [...c.vars] })}; if (${ex('bool', c, 1)}) { fail }; ${st({ ...c, vars: [...c.vars] })} } else ${block(c, 1)}`;
}
function program() {
  types(); const lib = library(), fns = [], calls = [], all = [...enums.keys(), ...structs.keys()];
  for (let f = 0; f < 2 + rnd(2); f++) {
    const c = { vars: [{ name: 'n', type: 'int' }], loops: 0 }, own = [...all, pick(all), 'str', `[${pick(all)}]`, pick(['[str]', '[int]', `[${pick(all)}]`])], first = [];
    for (const t of own) { const v = name('v'), e = ex(t, c, 1); first.push(`var ${v}: ${t} = ${e}`); c.vars.push({ name: v, type: t, set: true }); }
    const loop = `for i in 0..n ${block({ ...c, loops: 1 }, 3 + rnd(4), { vars: [{ name: 'i', type: 'int' }] })}`, after = often(50) ? st(c) + '; ' : '';
    fns.push(`fn run${f}(n: int) -> str {\n  var h = 0\n  ${first.join('; ')}\n  ${loop}\n  ${after}str(h)${c.vars.slice(1).filter((v) => !/^v/.test(v.name) || own.length).slice(0, own.length).map((v) => ` + "|" + ${show(v.type, v.name)}`).join('')}\n}`);
    calls.push(`print(run${f}(${pick([0, 1, 3, 9, 14])}))`, `print(run${f}(${5 + rnd(12)}))`);
  }
  return `${declare()}\n${lib}\n${fns.join('\n')}\n${calls.join('\n')}`;
}

// ---- one for each rule that random programs hardly ever need: [what, code]; a name that ends in _ gets the case's number ----
const TREE = 'enum Tree_ { Leaf, Node(l: Tree_, v: int, r: Tree_) }\nfn put_(t: Tree_, v: int) -> Tree_ { match t { Leaf => Tree_.Node(Tree_.Leaf, v, Tree_.Leaf) Node(l, x, r) => if v < x { Tree_.Node(put_(l, v), x, r) } else { if v > x { Tree_.Node(l, x, put_(r, v)) } else { t } } } }\nfn sum_(t: Tree_) -> int { match t { Leaf => 0 Node(l, v, r) => sum_(l) + v + sum_(r) } }\n';
const ROW = 'enum Row_ { End, Piece(v: int, next: Row_) }\nfn made_(n: int) -> Row_ { var r: Row_ = Row_.End; for i in 0..n { r = Row_.Piece(i, r) }; r }\nfn all_(row: Row_) -> int { var r = row; var h = 0; var on = true; while on { match r { End => { on = false } Piece(v, next) => { h = (h * 31 + v) % 1000003; r = next } } }; h }\n';
const CASES = [
  ['a row of 100,000 pieces', `${ROW}fn f_(n: int) -> int { let a = made_(n); let b = made_(n); all_(a) + (if a == b { 1 } else { 2 }) + (if a == made_(n - 1) { 10 } else { 20 }) }\nprint(f_(100000))\nfn g_(n: int) -> int { all_(made_(n)) }\nprint(g_(100000))`],
  ['cases of every shape', 'enum All_ { None, Other, One(only: All_), Mixed(b: bool, i: int, s: str, f: float, t: All_, xs: [int], big: int, no: bool) }\nfn show_(t: All_) -> str { match t { None => "none" Other => "other" One(o) => "one " + show_(o) Mixed(b, i, s, f, t2, xs, big, no) => (if b { "yes " } else { "no " }) + str(i) + s + str(floor(f * 4.0)) + show_(t2) + str(len(xs)) + str(xs[1] or -1) + str(big) + (if no { "yes" } else { "no" }) } }\nfn f_(n: int) -> str { var t: All_ = All_.None; for i in 0..n { t = if i % 3 == 0 { All_.One(t) } else { All_.Mixed(i % 2 == 0, 0 - i, "text " + str(i), float(i) * 0.25, if i % 5 == 0 { All_.Other } else { t }, [i, i * 2], 9007199254740000 + i, i % 2 == 1) } }; show_(t) }\nprint(f_(7), f_(20))'],
  ['only one case with fields', 'enum Only_ { Zero, More(n: Only_), Two }\nfn f_(n: int) -> int { var t: Only_ = Only_.Two; for i in 0..n { t = Only_.More(t) }; var k = 0; var on = true; while on { match t { Zero => { on = false } More(m) => { t = m; k += 1 } Two => { on = false; k += 1000 } } }; k + (if t == Only_.Two { 1 } else { 2 }) + (if t == Only_.Zero { 10 } else { 20 }) + (if Only_.More(t) == Only_.More(Only_.Two) { 100 } else { 200 }) }\nprint(f_(5), f_(500))'],
  ['two that hold each other, by way of a struct and a list', 'struct Pair_ { a: Left_, n: int, b: Right_ }\nenum Left_ { Stop, Down(p: Pair_) }\nenum Right_ { Halt(n: int), Many(xs: [Left_]) }\nfn left_(d: int) -> Left_ { if d <= 0 { Left_.Stop } else { Left_.Down(Pair_ { b: right_(d - 1), n: d, a: left_(d - 1) }) } }\nfn right_(d: int) -> Right_ { if d % 2 == 0 { Right_.Halt(d) } else { Right_.Many([left_(d - 1), left_(d - 2)]) } }\nfn count_(l: Left_) -> int { match l { Stop => 1 Down(p) => p.n * 3 + count_(p.a) + many_(p.b) } }\nfn many_(r: Right_) -> int { match r { Halt(n) => n * 100 Many(xs) => { var h = 0; for x in xs { h += count_(x) }; h } } }\nfn f_(n: int) -> int { var l = left_(n); var h = 0; for i in 0..n { match l { Stop => { h += 1 } Down(p) => { h += count_(l); l = p.a; let q = p; h += many_(q.b) } } }; h }\nprint(f_(6), f_(9))'],
  ['a failure puts back what was there', `${TREE}struct Kept_ { t: Tree_, n: int }\nfn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; var k = Kept_ { t: Tree_.Leaf, n: 0 }; let ts: [Tree_] = [Tree_.Leaf, Tree_.Leaf]; var h = 0\n  for i in 0..n { t = put_(t, i * 7 % 31); try { ts[0] = t; k.t = put_(k.t, i); k.n += 1; ts[1] = put_(ts[1], i); if i % 3 == 0 { fail }; push(ts, t); if i % 3 == 1 { fail } } else { h += 1 } }\n  h + sum_(t) + sum_(k.t) * 3 + k.n * 1000 + len(ts) * 100000 + sum_(ts[0] or Tree_.Leaf) + sum_(ts[1] or Tree_.Leaf) }\nprint(f_(5), f_(40))`],
  ['the same piece from many sides', `${TREE}fn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; for i in 0..n { t = Tree_.Node(t, i, t) }; var h = 0; for i in 0..n { match t { Leaf => { h += 7 } Node(l, v, r) => { h = h * 3 % 100003 + v; t = if i % 2 == 0 { l } else { r } } } }; h }\nprint(f_(60), f_(10))`],
  ['a list that holds itself', 'enum Knot_ { Nil, Kids(n: int, xs: [Knot_]) }\nfn f_(n: int) -> int { let xs: [Knot_] = []; push(xs, Knot_.Kids(5, xs)); var t: Knot_ = Knot_.Nil; var h = 0; for i in 0..n { let ys: [Knot_] = []; push(ys, Knot_.Kids(i, ys)); push(ys, xs[0] or Knot_.Nil); t = ys[i % 2] or Knot_.Nil; for j in 0..4 { match t { Nil => { h += 1 } Kids(m, zs) => { h = (h * 7 + m) % 9973; t = zs[len(zs) - 1] or Knot_.Nil } } } }; h }\nprint(f_(3), f_(50))'],
  ['pieces of a longer text', 'fn f_(n: int) -> str { var kept: [str] = []; var long = ""; for i in 0..n { let s = repeat("0123456789 " + str(i), 60); long = s; kept = [slice(s, 10, 300) or "", slice(s, 200, 480) or "", slice(s, 5, 9) or "", slice(long, 300, 620) or "", kept[0] or "-"] }; var h = 0; for k in kept { h = (h * 31 + len(k) + (code(k[len(k) - 1] or "") or 0)) % 1000003 };  str(h) + (slice(kept[0] or "", 0, 30) or "") + (slice(kept[3] or "", 100, 130) or "") }\nprint(f_(3), f_(40))'],
  ['a text that grows, and older ones of it', 'fn f_(n: int) -> str { var s = ""; var old = ""; var keep: [str] = []; for i in 0..n { if i % 7 == 0 { old = s }; if i % 40 == 0 { keep = [old, s] }; s += "piece " + str(i) + ", " }; str(len(s)) + str(len(old)) + (slice(s, len(s) - 9, len(s)) or "") + (slice(old, len(old) - 9, len(old)) or "") + str(len(keep[0] or "")) + (slice(keep[1] or "", 50, 60) or "") }\nprint(f_(8), f_(300))'],
  ['what is older gets something new', `${TREE}struct In_ { t: Tree_, s: str }\nfn into_(ts: [Tree_], ss: [str], b: inout In_, n: int) -> int <fails> { var t: Tree_ = Tree_.Leaf; var s = ""; var h = 0; for i in 0..n { t = put_(t, i * 5 % 23); s = "text number " + str(i); if i % 4 == 1 { ts[i % 2] = t }; if i % 4 == 2 { ss[i % 2] = s }; if i % 4 == 3 { b.t = t; b.s = s }; h += sum_(t) }; h }\nfn f_(n: int) -> str { let ts: [Tree_] = [Tree_.Leaf, Tree_.Leaf]; let ss = ["", ""]; var b = In_ { t: Tree_.Leaf, s: "" }; var h = 0; for k in 0..3 { h += into_(ts, ss, &b, n + k) or 0 }; str(h) + (ss[0] or "-") + (ss[1] or "-") + b.s + str(sum_(b.t)) + str(sum_(ts[0] or Tree_.Leaf) + 10 * sum_(ts[1] or Tree_.Leaf)) }\nprint(f_(3), f_(30))`],
  ['a map that gets what the round made', 'fn f_(n: int) -> str { let m: map[str] = dict(); var s = "start"; var h = 0; for i in 0..n { for j in 0..3 { m["key " + str(j)] = s; s = upper("round " + str(i) + "." + str(j)) + "x" }; h += len(m["key 1"] or "") }; str(h) + (m["key 0"] or "-") + (m["key 1"] or "-") + (m["key 2"] or "-") + s }\nprint(f_(1), f_(20))'],
  ['a loop inside a loop, both replacing', `${TREE}fn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; var h = 0; for i in 0..n { var u: Tree_ = Tree_.Leaf; var was = t; for j in 0..n { u = put_(u, (i * j + j) % 29); if j % 5 == 0 { t = put_(t, i * 3 + j) }; if j == n - 1 { was = u } }; h = (h * 3 + sum_(u) + sum_(was)) % 1000003; if i % 4 == 3 { t = was } }; h + sum_(t) }\nprint(f_(4), f_(17))`],
  ['leaving a loop early', `${TREE}fn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; var h = 0; for i in 0..n { t = put_(t, i * 11 % 41); if i % 6 == 5 { continue }; for j in 0..n { t = put_(t, 50 + j); if j > 3 { break } }; if sum_(t) > 2000 { t = Tree_.Leaf; h += 1; if h > 2 { break } } }; h * 100000 + sum_(t) }\nfn g_(n: int) -> int { var t: Tree_ = Tree_.Leaf; for i in 0..n { t = put_(t, i); if i > 5 { return sum_(t) } }; sum_(t) + 1000 }\nprint(f_(3), f_(60), g_(3), g_(30))`],
  ['a call that fails halfway through a loop', `${TREE}fn no_(n: int) -> int <fails> { var t: Tree_ = Tree_.Leaf; for i in 0..n { t = put_(t, i * 7 % 13); if i == 9 { fail "nine" } }; sum_(t) }\nfn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; var h = 0; for i in 0..n { h += no_(i) or -1; t = put_(t, h % 37); if no_(5 + i % 8) or 0 > 0 { h += 1 } }; h + sum_(t) }\nprint(f_(4), f_(25))`.replace('if no_(5 + i % 8) or 0 > 0', 'if (no_(5 + i % 8) or 0) > 0')],
  ['texts, compared and sorted, in a tree', 'enum Word_ { Nothing, Word(l: Word_, s: str, n: int, r: Word_) }\nfn put_(t: Word_, s: str) -> Word_ { match t { Nothing => Word_.Word(Word_.Nothing, s, 1, Word_.Nothing) Word(l, w, n, r) => if s < w { Word_.Word(put_(l, s), w, n, r) } else { if s == w { Word_.Word(l, w, n + 1, r) } else { Word_.Word(l, w, n, put_(r, s)) } } } }\nfn show_(t: Word_) -> str { match t { Nothing => "" Word(l, w, n, r) => show_(l) + w + str(n) + " " + show_(r) } }\nfn f_(n: int) -> str { var t: Word_ = Word_.Nothing; for i in 0..n { for w in split("the quick brown fox and the lazy dog and " + str(i % 5) + " more", " ") { t = put_(t, w) } }; show_(t) }\nprint(f_(1), f_(12))'],
  ['a loop over a list, a text and a map', `${TREE}fn f_(n: int) -> int { let xs = array(n, 3); let m: map[int] = dict(); for i in 0..n { m["k" + str(i % 9)] = i }; var t: Tree_ = Tree_.Leaf; for x in xs { t = put_(t, x + sum_(t) % 17) }; for c in "some letters here" { t = put_(t, 100 + len(c) + sum_(t) % 19) }; for k in m { t = put_(t, 200 + (m[k] or 0)) }; sum_(t) }\nprint(f_(3), f_(40))`],
  ['only places in a list get something new', 'struct Has_ { n: int, xs: [int] }\nfn f_(n: int) -> int { let ps: [Has_] = []; for i in 0..n { push(ps, Has_ { n: i, xs: [] }) }; for j in 0..3 { for &r in ps { r.xs = [n + j, r.n, len(r.xs)]; r.n += 1 } }; var h = 0; for p in ps { h = (h * 31 + p.n) % 1000003; for x in p.xs { h = (h * 31 + x) % 1000003 } }; h }\nprint(f_(3), f_(200))'],
  ['handed down a long way', `${TREE}fn deep_(t: Tree_, n: int) -> Tree_ { if n == 0 { t } else { let u = put_(t, n * 7 % 53); deep_(u, n - 1) } }\nfn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; var h = 0; for i in 0..n { t = deep_(if i % 5 == 0 { Tree_.Leaf } else { t }, 20 + i); h = (h + sum_(t)) % 1000003 }; h }\nprint(f_(2), f_(12))`],
];
// These make garbage by the hundreds of megabytes: [what, code, how much memory the browser's version may take, in MB]
const ROOM = [
  ['a tree that gets a new one for each number', `${TREE}fn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; for i in 0..n { t = put_(t, i * 7919 % 10007) }; sum_(t) }\nprint(f_(300000))`, 90],
  ['a list for the one before', 'fn next_(xs: [int], n: int) -> [int] { let r: [int] = []; for x in xs { push(r, (x * 5 + n) % 1009) }; r }\nfn f_(n: int) -> int { var row = array(200, 1); for i in 0..n { row = next_(row, i) }; var h = 0; for x in row { h = (h * 31 + x) % 1000003 }; h }\nprint(f_(60000))', 90],
  ['a text for the one before', 'fn f_(n: int) -> str { var s = "abcdefghij"; var last = ""; for i in 0..n { last = s; s = (slice(s, 1, 10) or "") + str(i % 10); if i % 3 == 0 { s = upper(s) } }; s + last }\nprint(f_(2500000))', 90],
  ['pieces that share, kept apart', `${TREE}fn f_(n: int) -> int { var t: Tree_ = Tree_.Leaf; for i in 0..50 { t = Tree_.Node(t, i, t) }; var u: Tree_ = t; for i in 0..n { u = Tree_.Node(t, i, u); if i % 1000 == 0 { u = Tree_.Node(t, i, t) } }; var h = 0; for i in 0..40 { match u { Leaf => { h += 1 } Node(l, v, r) => { h = (h * 3 + v) % 9973; u = r } } }; h }\nprint(f_(6000000))`, 90],
  ['what the inner loop makes', 'enum Row_ { End, Piece(v: int, next: Row_) }\nfn f_(n: int) -> int { var h = 0; var keep: Row_ = Row_.End; for i in 0..n { var r: Row_ = Row_.End; for j in 0..100 { r = Row_.Piece(i + j, r) }; match r { End => { h += 1 } Piece(v, next) => { h = (h + v) % 9973; if i % 50 == 0 { keep = next } } } }; h }\nprint(f_(100000))', 90],
  ['what failures leave behind', 'enum Row_ { End, Piece(v: int, next: Row_) }\nfn more_(r: Row_, i: int) -> Row_ <fails> { if i % 3 == 0 { fail "no" }; Row_.Piece(i, r) }\nfn f_(n: int) -> int {\n  var h = 0; var kept: Row_ = Row_.End\n  for i in 0..n {\n    var r: Row_ = Row_.End\n    for j in 0..20 { r = more_(r, i + j) or r }\n    try { kept = more_(r, i); kept = more_(kept, i + 1); h += 2 } else { h += 1 }\n    if let k = more_(r, i + 2) { match k { End => {} Piece(v, next) => { h = (h + v) % 1000003 } } } else { r = Row_.Piece(h, kept) }\n    match r { End => {} Piece(v, next) => { h = (h * 3 + v) % 1000003 } }\n  }\n  match kept { End => { h } Piece(v, next) => { h * 10 + v % 10 } }\n}\nprint(f_(300000))', 90],
  ['parts of long texts', 'fn f_(n: int) -> int { var kept: [str] = []; var h = 0; for i in 0..n { let s = repeat("0123456789 " + str(i), 400); kept = [slice(s, 10, 3000) or "", slice(s, 300, 3300) or "", slice(s, 600, 3600) or "", slice(s, 900, 3900) or ""]; h = (h + len(kept[i % 4] or "")) % 9973 }; h }\nprint(f_(30000))', 90],
];

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trees-')), exe = path.join(dir, 'x'), stats = { calls: 0, bails: 0 }; let ran = 0, wrong = 0, long = 0, inWeb = 0, onJs = 0, most = 0, left = 0; const why = {};
  const real = WebAssembly.instantiate; let last = null; WebAssembly.instantiate = async (...a) => { const r = await real(...a); last = r.instance ? r.instance.exports : null; return r; };
  const TOO_LONG = new Error('too long');
  const run = async (src, o) => { const L = []; let n = 0; try { await S.run(src, { steps: 1000000, out: (s) => { L.push(s); if ((n += s.length) > 3e6) throw TOO_LONG; }, ...o, host: { wasmStats: o.wasm === false ? {} : stats, $tooLong() { throw TOO_LONG; } } }); } catch (e) { if (e === TOO_LONG) return null; L.push(e.message); } return L.join('\n').trim(); };
  const tell = (what, src, want, got) => {
    const x = want.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]), at = Math.max(0, [...(x[i] || '')].findIndex((c, j) => c !== (y[i] || '')[j]) - 40), file = `/tmp/trees_bad${wrong}.spr`; fs.writeFileSync(file, src);
    if (wrong++ < 4) console.log(`WRONG ${what} (in ${file}), line ${i + 1}, from letter ${at}:\n  want ${(x[i] || '').slice(at, at + 160)}\n  got  ${(y[i] || '').slice(at, at + 160)}`);
  };
  const build = (what, src, js) => {       // (what goes round in a circle is never let go of natively: only counted references)
    const c = S.compile(src, {}), r = S.nativeReport(c.ast); if (!r.ok) { left++; why[r.reason.replace(/[A-Z]\d/g, '_')] = 1; return; }
    try { buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); } catch (e) { tell(`${what} natively: it doesn't build: ${e.message.split('\n').slice(0, 3).join(' ')}`, src, '-', ''); return; }
    const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', ...(what.includes('holds itself') ? [] : ['--leak-check=full', '--errors-for-leak-kinds=definite']), exe], { encoding: 'utf8', timeout: 90000, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9 });
    const got = (x.stdout.trim() + '\n' + x.stderr.trim()).trim(); if (got !== js) tell(`${what} natively${x.signal ? ` (${x.signal})` : ''}`, src, js, got);
  };
  const named = (code, i) => (tidy ? code.replace(/100000\)/g, '400)') : code).replace(/\b([A-Za-z]\w*)_\b/g, `$1${i}`);
  if (only !== 'room') {
    for (const [i, [what, code]] of CASES.entries()) {
      const src = named(code, i), js = await run(src, { wasm: false, steps: 0 }), c = S.compile(src, { wasm: 'always' }); if (c.errors.length) { wrong++; console.log(`WRONG: case "${what}" isn't a program: ${c.errors[0].message} ${JSON.stringify(c.errors[0])}`); continue; }
      if (c.wasm.error || c.wasm.skipped.length) { wrong++; console.log(`WRONG: case "${what}" isn't all in WebAssembly: ${c.wasm.error || c.wasm.skipped.map((s) => `${s.name}: ${s.reason}`).join('; ')}`); }
      const before = stats.bails; for (const o of [{ wasm: 'always' }, {}]) { const got = await run(src, { ...o, steps: 0 }); if (got !== js) { tell(`case "${what}" ${JSON.stringify(o)}`, src, js, got); break; } }
      if (stats.bails > before) { wrong++; console.log(`WRONG: case "${what}" went back to JavaScript, so it may test nothing`); }
      if (native) build(`case "${what}"`, src, js);
    }
    for (; ran < N && wrong < 5; ran++) {
      let src, js; for (;;) { src = program(); const c = S.compile(src, { wasm: false }); if (c.errors.length) { wrong++; tell(`program ${ran + 1} isn't one: ${c.errors[0].message} ${JSON.stringify(c.errors[0])}`, src, '-', ''); js = null; break; } js = await run(src, { wasm: false }); if (js !== null) break; if (++long > 5 * N + 20) break; }
      if (!js) break;
      const c = S.compile(src, { wasm: 'always' }); if (c.wasm.error) { wrong++; console.log(`WRONG: ${c.wasm.error}`); } inWeb += c.wasm.fns.length; onJs += c.wasm.skipped.length; for (const s of c.wasm.skipped) why[s.reason.replace(/[A-Z]\d/g, '_')] = ran + 1;
      for (const o of [{ wasm: 'always' }, {}]) { const got = await run(src, o); if (got !== null && got !== js) { tell(`program ${ran + 1} ${JSON.stringify(o)}`, src, js, got); break; } }
      if (native) build(`program ${ran + 1}`, src, js);
    }
  }
  if ((!only && !tidy) || only === 'room') for (const [i, [what, code, mb]] of ROOM.entries()) {
    const src = named(code, i), js = await run(src, { wasm: false, steps: 0 }), before = stats.bails; last = null; const got = await run(src, { wasm: 'always', steps: 0 });
    if (got !== js) tell(`"${what}"`, src, js, got); if (stats.bails > before || !last) { wrong++; console.log(`WRONG: "${what}" went back to JavaScript`); continue; }
    const took = last.mem.buffer.byteLength / 2 ** 20; most = Math.max(most, took); if (took > mb) { wrong++; console.log(`WRONG: "${what}" took ${took.toFixed(0)} MB, more than ${mb}`); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (process.env.SHOW) console.log(why);
  console.log(`trees: ${only === 'room' ? 0 : CASES.length} cases and ${ran} programs (${long} went on for too long), ${inWeb} functions in WebAssembly and ${onJs} not, ${left} not native, ${stats.bails} calls back to JavaScript; ${ROOM.length} with little room took ${most.toFixed(0)} MB at most; ${wrong} wrong`);
  process.exit(wrong ? 1 : 0);
})();
