// What a program may call its own things: words that mean something to JavaScript, C, WebAssembly or the compiler itself, each as the name of a
// function, a parameter, a variable, a field, a struct, an enum, one of its cases, or a key in a map. All three backends must print the same.
//   node tests/names.js            NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder
// All the names go into one program. If that goes wrong, it's split in two until the names that did it are left.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const dir = process.env.SPROUT || path.join(__dirname, '..'), S = require(path.join(dir, 'src/load.js')), { buildNative } = require(path.join(dir, 'src/native.js'));
const NATIVE = process.env.NATIVE !== '0', TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));

const words = [...new Set(`Math Number String Object Array Map Set Symbol Promise Proxy Error Infinity NaN undefined eval arguments class new delete typeof void this super
  yield async await static const function return default do switch case throw catch finally with debugger export extends implements interface package private protected public
  instanceof null true false enum import let var get set of target console process require module exports global globalThis window self document WebAssembly DataView BigInt
  Uint8Array Buffer performance Date JSON constructor prototype __proto__ toString valueOf hasOwnProperty isPrototypeOf length name caller apply call bind
  main exit printf malloc free realloc int char long short float double struct union typedef sizeof unsigned signed register volatile extern goto auto inline restrict bool
  strlen memcpy memmove stdout stderr errno write read open close abs floor
  H R S V W M P T F G a b i j k l m n o p q r s t v w x y z _ __ $s entry arg ret result failed find find0 find1 scan0 scan1 split0 split1 keep drop memory mem hp sp bail
  unwind log held swaps alloc copy run user g0 sprout sprout_release Point`.split(/\s+/))];

const forms = {
  'a function': (w, u) => `fn ${w}(q9: int) -> int { q9 * 2 + 1 }\nfn use9${u}(q9: int) -> int { var t9 = 0; for i9 in 0..q9 { t9 += ${w}(i9) }; t9 }\nprint(${w}(4), use9${u}(5))`,
  'a function with text': (w, u) => `fn ${w}(q9: str) -> str { q9 + "!" }\nfn use9${u}(q9: str) -> str { var t9 = q9; for i9 in 0..3 { t9 += ${w}(t9) + i9 }; t9 }\nprint(${w}("a"), use9${u}("b"))`,
  'a parameter': (w, u) => `fn f9${u}(${w}: int, xs9: [int]) -> int { var t9 = 0; for i9 in 0..len(xs9) { t9 += (xs9[i9] or 0) * ${w} }; t9 }\nprint(f9${u}(4, [1, 2, 3]))`,
  'a variable': (w, u) => `fn f9${u}(q9: int) -> int { var ${w} = 0; for i9 in 0..q9 { ${w} += i9 * q9 }; ${w} }\nprint(f9${u}(4))`,
  'what a loop is at': (w, u) => `fn f9${u}(xs9: [int]) -> int { var t9 = 0; for ${w} in xs9 { t9 += ${w} }; for ${w} in 0..3 { t9 += ${w} }; t9 }\nprint(f9${u}([4, 5]))`,
  'a global': (w, u) => `var ${w} = 3\nfn f9${u}(q9: int) -> int { ${w} += q9; ${w} }\nprint(f9${u}(4), ${w})`,
  'a field': (w, u) => `struct P9${u} { ${w}: int, z9: str }\nfn f9${u}(q9: int) -> int { let p9 = P9${u} { ${w}: q9, z9: "s" }; p9.${w} * 2 }\nvar g9${u} = P9${u} { ${w}: 5, z9: "t" }\ng9${u}.${w} += 1\nprint(f9${u}(4), g9${u}, g9${u}.${w}, g9${u} == P9${u} { z9: "t", ${w}: 6 })`,
  'a field in a list': (w, u) => `struct Q9${u} { ${w}: int, z9: float }\nfn f9${u}(xs9: [Q9${u}]) -> int { var t9 = 0; for &x9 in xs9 { x9.${w} += 2; t9 += x9.${w} }; t9 }\nvar g9${u} = [Q9${u} { ${w}: 5, z9: 2.5 }]\ntry { g9${u}[0].${w} += 1 } else { }\nprint(f9${u}(g9${u}), g9${u})`,
  'a struct': (w, u) => `struct ${w} { a9: int }\nfn f9${u}(q9: int) -> int { let p9 = ${w} { a9: q9 }; p9.a9 * 2 }\nprint(f9${u}(4), ${w} { a9: 2 })`,
  'an enum': (w, u) => `enum ${w} { A9${u}(a9: int), N9${u} }\nfn f9${u}(e9: ${w}) -> int { match e9 { A9${u}(z9) => z9 * 2, N9${u} => 1 } }\nprint(f9${u}(${w}.A9${u}(4)), ${w}.A9${u}(2), f9${u}(${w}.N9${u}))`,
  'a case': (w, u) => `enum E9${u} { ${w}(a9: int), N9${u} }\nfn f9${u}(e9: E9${u}) -> int { match e9 { ${w}(z9) => z9 * 2, N9${u} => 1 } }\nprint(f9${u}(E9${u}.${w}(4)), E9${u}.${w}(2), f9${u}(E9${u}.N9${u}))`,
  'a field of a case': (w, u) => `enum E9${u} { A9${u}(${w}: int, z9: str), N9${u} }\nfn f9${u}(e9: E9${u}) -> int { match e9 { A9${u}(a9, b9) => a9 * 2 + len(b9), N9${u} => 1 } }\nprint(f9${u}(E9${u}.A9${u}(4, "x")), E9${u}.A9${u}(2, "y"), f9${u}(E9${u}.N9${u}))`,
  'what a match gives': (w, u) => `enum E9${u} { A9${u}(q9: int, z9: str), N9${u} }\nfn f9${u}(e9: E9${u}) -> int { match e9 { A9${u}(${w}, b9) => ${w} * 2 + len(b9), N9${u} => 1 } }\nprint(f9${u}(E9${u}.A9${u}(4, "x")))`,
  'a key': (w, u) => `fn f9${u}(q9: int) -> int { var m9: map[int] = dict(); m9["${w}"] = q9; m9["${w}"] = (m9["${w}"] or 0) + 2; (m9["${w}"] or 0) + (m9["a"] or 7) + len(m9) }\nvar m9${u}: map[int] = dict()\nm9${u}["${w}"] = 1\nprint(f9${u}(4), m9${u}, has(m9${u}, "${w}"), has(m9${u}, "toString"), keys(m9${u}))`,
};
const errors = (src) => S.compile(src, { wasm: false }).errors.filter((e) => !/never used/.test(e.message));
const run = async (src, wasm) => { const L = []; try { await S.run(src, { wasm, out: (s) => L.push(s) }); } catch (e) { L.push('stopped: ' + (e && e.message || e)); } return L.join('\n').trim(); };
const differ = (a, b, x, y) => { const p = a.split('\n'), q = b.split('\n'), i = p.findIndex((l, k) => l !== q[k]); return `${x} printed ${(p[i] || '').slice(0, 90)}, ${y} ${(q[i] || '').slice(0, 90)}`; };

async function wrong(src) {        // what goes wrong with this program, or null
  let c; try { c = S.compile(src, { wasm: 'always' }); } catch (e) { return 'the compiler broke down: ' + e.message; }
  if (c.wasm.error) return 'WebAssembly: ' + c.wasm.error;
  const js = await run(src, false), web = await run(src, 'always');
  if (/stopped: /.test(js)) return js.slice(js.indexOf('stopped: ')); if (js !== web) return differ(js, web, 'JavaScript', 'WebAssembly');
  if (!NATIVE) return null;
  const rep = S.nativeReport(S.compile(src, { wasm: false }).ast), exe = path.join(TMP, 'p'); if (!rep.ok) return 'not native: ' + rep.reason;
  try { buildNative(S, rep, exe, {}); } catch (e) { return 'native: ' + e.message.split('\n')[0].replace(/^.*error: /, ''); }
  const nat = execFileSync(exe).toString().trim(); return nat === js ? null : differ(js, nat, 'JavaScript', 'native');
}
(async () => {
  let bad = 0, tried = 0, refused = 0;
  for (const [form, make] of Object.entries(forms)) {
    const all = [];
    words.forEach((w, u) => {
      const src = make(w, u); let e; try { e = errors(src); } catch (x) { bad++; console.log(`${form} named ${w}: the compiler broke down: ${x.message}`); return; }
      if (e.length) refused++; else all.push([w, src]);
    });
    tried += all.length;
    await (async function part(list) {
      const e = list.length && await wrong(list.map((x) => x[1]).join('\n')); if (!e) return;
      if (list.length === 1) { bad++; console.log(`${form} named ${list[0][0]}: ${e}`); return; }
      const h = list.length >> 1; await part(list.slice(0, h)); await part(list.slice(h));
    })(all);
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`names: ${words.length} names in ${Object.keys(forms).length} kinds of place, ${tried} programs, ${bad} wrong (${refused} names the language doesn't take there)`);
  process.exit(bad ? 1 : 0);
})();
