// How texts come out of WebAssembly's memory: long ones are notes of their halves there until somebody reads them (src/text.js), and
// `$wa.str` in wasm.js reads them. Random texts joined, cut and compared, in lists, in structs, in a list that was handed in, and kept
// (`Sprout.open`), so many and so long that memory wouldn't have room to write them all out. JavaScript must agree.
//   node tests/texts_out.js [rounds] [seed]        SPROUT=folder tests the compiler in another folder
'use strict';
const path = require('path'), S = require(path.join(process.env.SPROUT ? path.resolve(process.env.SPROUT) : path.join(__dirname, '..'), 'src/load.js'));
const N = +(process.argv[2] || 120); let seed = +(process.argv[3] || 1), bad = 0, all = 0; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
const src = `struct P { name: str, n: int, more: [str] }
enum E { None, Some(a: str, b: str) }
struct A { all: [str], ps: [P] }
fn step(all: [str], what: int, x: int, y: int, n: int) {
  let many = max(len(all), 1); let a = all[(many - 1 - x % many) or 0] or "x"; let b = all[(y % many) or 0] or "y"
  let s = if what == 0 { a + b } else if what == 1 { a + char(97 + n % 26) } else if what == 2 { char(97 + n % 26) + a } else if what == 3 { slice(a, n % (len(a) + 1) or 0, len(a)) or "" } else if what == 4 { upper(a) } else if what == 5 { if a < b { a } else { b } } else if what == 6 { a + b + a } else { repeat(char(0x1F600 + n % 40), n) + b }
  push(all, if len(s) > 40000 { slice(s, 7, 400) or "" } else { s })
}
fn pool(plan: [int]) -> [str] { let all = ["", "a", "é😀", "the quick brown fox "]; var i = 0; while i < len(plan) { step(all, plan[i] or 0, plan[i + 1] or 0, plan[i + 2] or 0, plan[i + 3] or 0); i += 4 }; all }
fn structs(plan: [int]) -> [P] { let all = pool(plan); let r: [P] = []; for i in 0..len(all) { push(r, P { name: all[i] or "", n: i, more: [all[len(all) - 1 - i] or "", all[i / 2] or ""] }) }; r }
fn cases(plan: [int]) -> [E] { let all = pool(plan); let r: [E] = []; for i in 0..len(all) { push(r, if i % 5 == 0 { E.None } else { E.Some(all[i] or "", all[i - 1] or "") }) }; r }
fn into(xs: [str], plan: [int]) { let all = pool(plan); for i in 0..len(xs) { try { xs[i] = all[len(all) - 1 - i] } else { } } }
fn last(plan: [int]) -> str { let all = pool(plan); all[len(all) - 1] or "" }
fn both(plan: [int]) -> P { let all = pool(plan); P { name: all[len(all) - 1] or "", n: len(all), more: all } }
fn grown(n: int, front: bool) -> str { var s = ""; for i in 0..n { let c = char(97 + i % 26); s = if front { c + s } else { s + c } }; s }
fn start() -> A { A { all: [], ps: [] } }
fn more(a: inout A, plan: [int]) { var i = 0; while i < len(plan) { step(a.all, plan[i] or 0, plan[i + 1] or 0, plan[i + 2] or 0, plan[i + 3] or 0); i += 4 }; let few: [str] = []; for j in 0..len(a.all) / 2 { push(few, a.all[j] or "") }; a.ps = [P { name: a.all[len(a.all) - 1] or "", n: 1, more: few }] }
`;
const plain = (v) => JSON.stringify(v), same = (what, got, want) => { all++; if (plain(got) !== plain(want) && bad++ < 5) { const g = plain(got), w = plain(want); let i = 0; while (g[i] === w[i]) i++; console.log(`WRONG ${what}: ${g.length} letters, and should be ${w.length}; from ${i} on ${g.slice(i, i + 60)}, and should be ${w.slice(i, i + 60)}`); } };
const planOf = (n) => { const p = [], few = rnd(3); for (let i = 0; i < n; i++) p.push(few === 0 ? rnd(3) : few === 1 ? [0, 0, 6, 3][rnd(4)] : rnd(8), rnd(4) ? 0 : rnd(1000), rnd(1000), rnd(300)); return p; };
(async () => {
  const { errors } = S.compile(src); if (errors.length) throw new Error(errors.map((e) => S.report(src, e, 'texts_out.spr')).join('\n'));
  const js = (await S.load(src, { wasm: false })).fns, start = (o) => { if (o.wasm && o.wasm.skipped.length) throw new Error(plain(o.wasm.skipped)); return o.fns; };
  for (let r = 0; r < N; r++) {
    if (r % 10 === 0) var web = start(await S.load(src, { wasm: 'always' }));      // (from small memory on, now and then)
    const plan = planOf(rnd(4) ? rnd(60) : 200), what = `round ${r}`; same(`${what}: a list`, web.pool(plan), js.pool(plan)); same(`${what}: structs`, web.structs(plan), js.structs(plan)); same(`${what}: cases`, web.cases(plan), js.cases(plan)); same(`${what}: one`, web.last(plan), js.last(plan)); same(`${what}: a struct`, web.both(plan), js.both(plan));
    const a = Array(rnd(80)).fill('was'), b = [...a]; web.into(a, plan); js.into(b, plan); same(`${what}: a list handed in`, a, b);
  }
  for (const n of [1, 255, 256, 257, 511, 512, 513, 20000]) for (const front of [false, true]) same(`${n} letters one by one`, web.grown(n, front), js.grown(n, front));
  for (let r = 0; r < N / 10; r++) {
    const o = await S.open(src, { slack: rnd(2) ? 0 : 200000 }), f = o.fns, a = f.start(), b = js.start(); if (o.skipped.length) throw new Error(plain(o.skipped));
    for (let i = 0; i < 12; i++) { const plan = planOf(rnd(40)); f.more(a, plan); js.more(b, plan); if (rnd(3)) same(`kept ${r}, ${i}: a list`, a.all.read(), b.all); if (rnd(3)) same(`kept ${r}, ${i}: all`, a.read(), b); if (rnd(3)) same(`kept ${r}, ${i}: one`, a.all.at(a.all.length - 1), b.all.at(-1)); if (!rnd(4)) o.collect(); }
  }
  console.log(`texts: ${all} checks, ${bad} wrong`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
