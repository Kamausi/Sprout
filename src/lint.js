
// sprout lint: warnings about code that runs but is probably not what you meant.
// Runs after the checker (it uses the names the checker resolved). Each warning has a rule name,
// a line and column, a message and a fix, like errors do.
//   unused-variable   a let/var that's never read            (names starting with _ are skipped)
//   unused-parameter  a parameter the function never reads
//   unused-function   a function nothing calls
//   unused-import     a module that's imported but never used
//   needless-var      a var that never changes: let says so
//   unreachable       code after return, break, continue or fail
//   shadowed          a let that hides an earlier name in the same function
//   self-compare      x == x or x != x on a non-float, always the same answer
//   constant-if       if true / if false
(function (V) {
  const SKIP = new Set(['rec', 'ty', 'scope', 'module', 'sig', 'modRec', 'refs', 'fn', 'checked', 'wasm', 'shaken']);
  function lint(prog, src = '') {
    const lines = src.split('\n');
    const out = [];
    const warn = (rule, n, msg, hint, name) => {
      let col = n.col || 1;
      if (name && lines[n.line - 1]) { const i = lines[n.line - 1].indexOf(name, Math.max(0, col - 1)); if (i >= 0) col = i + 1; }
      const w = new V.SproutError(msg, n.line, col, hint); w.rule = rule; w.severity = 'warning'; out.push(w);
    };
    const reads = new Map(), writes = new Map(), decls = [];
    const bump = (m, r) => m.set(r, (m.get(r) || 0) + 1);
    const importUses = new Map();
    const rootIdent = (t) => { while (t && (t.kind === 'Field' || t.kind === 'Index')) t = t.obj; return t && t.kind === 'Ident' ? t : null; };

    function walk(n, scopes) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(x => walk(x, scopes)); return; }
      switch (n.kind) {
        case 'Ident':
          if (n.rec) bump(reads, n.rec);
          if (importUses.has(n.name)) importUses.set(n.name, importUses.get(n.name) + 1);
          return;
        case 'Assign': {
          const r = rootIdent(n.target);
          if (n.target.kind === 'Ident') { if (n.target.rec) bump(writes, n.target.rec); }
          else { if (r && r.rec) { bump(writes, r.rec); bump(reads, r.rec); } walk(n.target, scopes); }
          walk(n.value, scopes); return;
        }
        case 'Ref': { const r = rootIdent(n.e); if (r && r.rec) { bump(writes, r.rec); bump(reads, r.rec); } walk(n.e, scopes); return; }
        case 'Let':
          walk(n.value, scopes);
          if (n.rec) {
            decls.push({ kind: n.mut ? 'var' : 'let', rec: n.rec, node: n, name: n.name });
            const hit = scopes.find(s => s.has(n.name));
            if (hit && !n.name.startsWith('_')) warn('shadowed', n, `'${n.name}' hides an earlier '${n.name}'`, `rename one of them, or assign with \`${n.name} = ...\` if you meant to change the old one`, n.name);
            scopes[scopes.length - 1].add(n.name);
          }
          return;
        case 'Fn': case 'Lambda': {
          if (n.kind === 'Fn' && n.rec && scopes.length <= 2 && !n.inFn) decls.push({ kind: 'fn', rec: n.rec, node: n, name: n.name });
          const inner = [new Set(n.params.map(p => p.name))];
          for (const p of n.params) if (p.rec) decls.push({ kind: 'param', rec: p.rec, node: p, name: p.name, fn: n });
          block(n.body.stmts, inner); return;
        }
        case 'Block': block(n.stmts, scopes); return;
        case 'If':
          if (n.cond.kind === 'Bool' && !n.bind) warn('constant-if', n.cond, `this condition is always ${n.cond.value}`, n.cond.value ? 'drop the if and keep its body' : 'drop the if, or the dead branch');
          walk(n.cond, scopes);
          { const s = new Set(); if (n.bind) s.add(n.bind); block(n.then.stmts, [...scopes, s]); }
          if (n.else) walk(n.else, scopes); return;
        case 'For': walk(n.iter, scopes); block(n.body.stmts, [...scopes, new Set([n.name])]); return;
        case 'While': walk(n.cond, scopes); block(n.body.stmts, scopes); return;
        case 'Bin':
          if ((n.op === '==' || n.op === '!=') && n.l.kind === 'Ident' && n.r.kind === 'Ident' && n.l.rec && n.l.rec === n.r.rec && !(n.l.ty && n.l.ty.k === 'float'))
            warn('self-compare', n, `'${n.l.name} ${n.op} ${n.r.name}' is always ${n.op === '=='}`, 'did you mean to compare with another value?');
          break;
      }
      for (const k in n) if (!SKIP.has(k)) walk(n[k], scopes);
    }
    function block(stmts, scopes) {
      const s = [...scopes, new Set()];
      let ended = null;
      for (const st of stmts) {
        if (ended) { warn('unreachable', st, `this never runs: it comes after '${ended}'`, `remove it, or move it before the '${ended}'`); ended = null; }
        walk(st, s);
        if (['Return', 'Break', 'Continue', 'Fail'].includes(st.kind)) ended = st.kind.toLowerCase();
      }
    }
    for (const s of prog.body) if (s.kind === 'Import') importUses.set(s.name, 0);
    // A file of only declarations is a library: its public functions are for others to call.
    const isLibrary = prog.body.every(s => ['Fn', 'Struct', 'Import', 'Extern', 'Let'].includes(s.kind));
    block(prog.body, [new Set()]);
    for (const s of prog.body) if (s.kind === 'Import' && importUses.get(s.name) === 0 && !(prog.typesFrom && prog.typesFrom.has(s.name)))
      warn('unused-import', s, `'${s.name}' is imported but never used`, `remove \`import ${s.name}\``, s.name);
    for (const d of decls) {
      const r = reads.get(d.rec) || 0, w = writes.get(d.rec) || 0;
      if (d.name.startsWith('_') && d.kind !== 'fn') continue;
      if (d.kind === 'fn') { if (!r && !(prog.comptimeUses && prog.comptimeUses.has(d.name)) && !(isLibrary && !d.name.startsWith('_'))) warn('unused-function', d.node, `function '${d.name}' is never called`, 'remove it, or call it', d.name); continue; }
      if (d.kind === 'param') { if (!r && !d.rec.inout) warn('unused-parameter', d.node, `parameter '${d.name}' is never used`, `remove it, or name it _${d.name} if it has to stay`, d.name); continue; }
      if (!r) warn('unused-variable', d.node, `'${d.name}' is ${d.kind === 'var' && w ? 'changed but never read' : 'never used'}`, `remove it, or name it _${d.name} if you mean to keep it`, d.name);
      // arrays, maps and bytes are often var to say "this one gets filled in"; only flag plain values
      else if (d.kind === 'var' && !w && !(d.rec.type && ['arr', 'map', 'bytes', 'any'].includes(d.rec.type.k)))
        warn('needless-var', d.node, `'${d.name}' never changes`, `declare it with \`let ${d.name} = ...\``, d.name);
    }
    return out.sort((a, b) => a.line - b.line || a.col - b.col);
  }
  V.lint = lint;
})(globalThis.Sprout = globalThis.Sprout || {});
