// For `TOP=1 node tests/stress.js TESTER`: a program that says the same with less in its functions. Where code outside functions calls one of
// the program's functions, that function's code stands there instead, with variables of its own. So every tester that puts its random code
// in functions also tests what the native backend makes of code outside them.
'use strict';
const SHARED = new Set(['ty', 'type', 'sig', 'fn', 'scope', 'module', 'modRec', 'refs', 'retType', 'effects']), ROOM = 6000;
const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (n.kind && f(n) === false) return; for (const k in n) if (!SHARED.has(k) && k !== 'rec' && k !== 'recs') walk(n[k], f); };
const size = (n) => { let k = 0; walk(n, () => { k++; }); return k; };
const recsOf = (n) => (n.kind === 'Match' ? n.arms.flatMap((a) => (a.pat && a.pat.recs) || []) : ['Let', 'For', 'Quant', 'If'].includes(n.kind) && n.rec ? [n.rec] : []);

// `if a { return b }; c` says the same as `if a { b } else { c }`
function straight(stmts, ty) {
  const i = stmts.findIndex((s) => { const e = s.kind === 'ExprStmt' && s.expr, l = e && e.kind === 'If' && !e.else && e.then.stmts[e.then.stmts.length - 1]; return !!l && l.kind === 'Return' && !!l.value; }); if (i < 0) return stmts;
  const e = stmts[i].expr, own = e.then.stmts, rest = straight(stmts.slice(i + 1), ty), last = rest[rest.length - 1]; if (!last) return stmts;
  const end = last.kind === 'Return' && last.value ? [...rest.slice(0, -1), { kind: 'ExprStmt', expr: last.value, line: last.line }] : rest, value = own[own.length - 1];
  const then = { ...e.then, ty, stmts: [...own.slice(0, -1), { kind: 'ExprStmt', expr: value.value, line: value.line }] }; return [...stmts.slice(0, i), { ...stmts[i], expr: { ...e, ty, then, else: { ...e.then, ty, stmts: end } } }];
}
const bodies = new Map(), codeOf = (f) => { if (!bodies.has(f)) bodies.set(f, f.sig && f.sig.ret && f.sig.ret.k !== 'void' && !f.body.voidTail ? straight(f.body.stmts, f.sig.ret) : f.body.stmts); return bodies.get(f); };

// can this function's code stand where the call is?
function fits(f) {
  if ((f.requires || []).length || (f.ensures || []).length || (f.effects || []).some((x) => x !== 'fails') || f.params.some((p) => p.inout || p.rec.inout || p.rec.byRef)) return false;
  const l = codeOf(f), last = l[l.length - 1]; let ok = true;
  walk(l, (n) => { if (['Fn', 'Lambda', 'Old', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn'].includes(n.kind) || (n.kind === 'Return' && n !== last)) ok = false; }); return ok;
}
module.exports = (prog, count = { calls: 0 }) => {
  let room = ROOM;
  const copy = (x, k, as, within) => {
    if (Array.isArray(x)) return x.map((y) => copy(y, k, as, within)); if (!x || typeof x !== 'object') return x;
    if (k === 'rec' || k === 'recs') return (as && as.get(x)) || x; if (SHARED.has(k)) return x;
    if (x.kind === 'Call' && !x.callee.builtin) {
      const r = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec, f = r && r.kind === 'fn' && r.fn;
      if (f && f.body && !within.includes(f) && within.length < 4 && fits(f)) { const n = size(codeOf(f)); if (n < room) { room -= n; count.calls++; return inPlace(x, f, as, within); } }
    }
    const y = {}; for (const j in x) if (j !== 'stuck') y[j] = copy(x[j], j, as, within); return y;      // (stuck: what a backend found out about the original)
  };
  function inPlace(e, f, as, within) {
    const mine = new Map(), own = (r) => { if (r && !r.kind) mine.set(r, { ...r, param: undefined, packed: undefined, global: true }); }; for (const p of f.params) own(p.rec); walk(f.body, (n) => recsOf(n).forEach(own));
    const lets = f.params.map((p, i) => ({ kind: 'Let', name: p.name, mut: false, type: p.type, value: copy(e.args[i], 'args', as, within), rec: mine.get(p.rec), line: e.line }));
    const stmts = copy(codeOf(f), 'stmts', mine, [...within, f]), l = stmts[stmts.length - 1], none = !e.ty || e.ty.k === 'void';
    if (l && l.kind === 'Return') { if (l.value) stmts[stmts.length - 1] = { kind: 'ExprStmt', expr: l.value, line: l.line }; else stmts.pop(); }
    const b = { ...f.body, kind: 'Block', stmts: [...lets, ...stmts], ty: e.ty, line: e.line }; if (none && l && l.kind === 'ExprStmt') b.voidTail = true; return b;
  }
  return { ...prog, body: prog.body.map((s) => (['Fn', 'Struct', 'Enum', 'Import', 'Extern'].includes(s.kind) ? s : copy(s, 'body', null, []))) };
};
