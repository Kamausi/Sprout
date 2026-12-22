// Which struct or enum a name means. Each file has its own types: a name means the file's own type first,
// then one from a module it imports, and `shapes.Point` always means the one in shapes. The rest of the
// compiler keeps types in one table by name, so where two files share a name, a module's type is renamed
// Point$shapes here, before anything else looks. Programs without such a clash are left exactly as they are.
(function (V) {
  'use strict';
  const isNode = (n) => n && typeof n === 'object';
  const SKIP = new Set(['module', 'rec', 'scope', 'embedded']);
  // the name as written where it was declared, and as another file would write it
  V.plainName = (s) => { const i = s.indexOf('$'); return i < 0 ? s : s.slice(0, i); };
  V.fullName = (s) => { const i = s.indexOf('$'); return i < 0 ? s : `${s.slice(i + 1)}.${s.slice(0, i)}`; };

  function names(ast) {
    const errors = [], files = [], seen = new Set();
    ast.typesFrom = new Set();   // the modules whose types the program itself names (for src/lint.js)
    // what one file declares, what it imports, and which names stand for values in it
    const scan = (name, body) => {
      const f = { name, body, types: new Map(), imports: new Map(), values: new Set() };
      files.push(f); seen.add(body);
      (function walk(n) {
        if (!isNode(n)) return;
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if ((n.kind === 'Struct' || n.kind === 'Enum') && !f.types.has(n.name)) f.types.set(n.name, n.name);
        if (n.kind === 'Import') { if (n.module) f.imports.set(n.name, n.module.body); return; }
        if (['Fn', 'Let', 'For', 'Quant', 'Extern'].includes(n.kind)) f.values.add(n.name);
        if (n.kind === 'If' && n.bind) f.values.add(n.bind);
        if (Array.isArray(n.params)) n.params.forEach((p) => { if (p.name) f.values.add(p.name); });
        if (n.pat && n.pat.binds) n.pat.binds.forEach((b) => f.values.add(b.name));
        for (const k in n) if (!SKIP.has(k)) walk(n[k]);
      })(body);
      for (const [m, b] of f.imports) if (!seen.has(b)) scan(m, b);
    };
    scan(null, ast.body);
    const owners = new Map();
    for (const f of files) for (const t of f.types.keys()) owners.set(t, [...(owners.get(t) || []), f]);
    // two files with the same type, or a type called what another file calls a variable
    for (const [t, fs] of owners) for (const f of fs) if (f.name && (fs.length > 1 || files.some((o) => o !== f && o.values.has(t)))) f.types.set(t, `${t}$${f.name}`);
    const byBody = new Map(files.map((f) => [f.body, f]));

    for (const f of files) {
      const say = (n, msg, hint) => { const e = new V.SproutError(msg, n.line || 1, n.col || 1, hint); if (f.name) e.file = f.name; errors.push(e); };
      const from = (mod) => byBody.get(f.imports.get(mod));
      // `mod.name`, as the name the compiler knows it by
      const inModule = (mod, name, n) => {
        const m = from(mod);
        if (!m) { say(n, `no module named '${mod}' is imported here`, `import it first: \`import ${mod}\``); return name; }
        if (!m.types.has(name)) { say(n, `${mod} has no type called '${name}'`, m.types.size ? `its types: ${[...m.types.keys()].join(', ')}` : undefined); return name; }
        if (!f.name) ast.typesFrom.add(mod);
        return m.types.get(name);
      };
      const lookup = (name, n) => {
        if (f.types.has(name)) return f.types.get(name);
        const all = [...f.imports.keys()].filter((m) => from(m).types.has(name));
        if (all.length > 1) { say(n, `'${name}' could be ${all.map((m) => `${m}.${name}`).join(' or ')}`, `write \`${all[0]}.${name}\` to say which`); return name; }
        if (all.length) { if (!f.name) ast.typesFrom.add(all[0]); return from(all[0]).types.get(name); }
        const o = owners.get(name); return o ? o[0].types.get(name) : name;   // from a module's module
      };
      // the type named by o[key], perhaps with a module in o.mod
      const settle = (o, key, shadow) => {
        if (o.mod) { o[key] = inModule(o.mod, o[key], o); o.mod = undefined; }
        else if (!shadow.has(o[key])) o[key] = lookup(o[key], o);
      };
      const done = new Set();
      (function walk(n, shadow) {
        if (!isNode(n) || done.has(n)) return;
        done.add(n);
        if (Array.isArray(n)) { n.forEach((x) => walk(x, shadow)); return; }
        if (n.kind === 'Import') return;
        // T in `fn f(T: type, ...)` is that type, whatever else is called T
        if (n.kind === 'Fn') { const ts = n.params.filter((p) => p.type && p.type.k === 'type').map((p) => p.name); if (ts.length) shadow = new Set([...shadow, ...ts]); }
        if (n.k === 'struct') { settle(n, 'name', shadow); return; }
        if (n.kind === 'StructLit') settle(n, 'name', shadow);
        if (n.pat && n.pat.en) settle(n.pat, 'en', shadow);
        if ((n.kind === 'Struct' || n.kind === 'Enum') && f.types.has(n.name)) n.name = f.types.get(n.name);
        if (n.kind === 'Field' && n.obj.kind === 'Ident') {
          const m = from(n.obj.name);   // shapes.Kind in shapes.Kind.Big(3), or a type passed to a function
          if (m && m.types.has(n.name) && !m.body.some((s) => ['Fn', 'Let'].includes(s.kind) && s.name === n.name)) { n.name = inModule(n.obj.name, n.name, n); n.kind = 'Ident'; n.obj = undefined; return; }
        }
        if (n.kind === 'Ident' && owners.has(n.name) && !f.values.has(n.name)) { n.name = lookup(n.name, n); return; }
        for (const k in n) if (!SKIP.has(k)) walk(n[k], shadow);
      })(f.body, new Set());
    }
    return errors;
  }
  V.names = names;
})(globalThis.Sprout = globalThis.Sprout || {});
