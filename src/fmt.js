

// sprout fmt: one canonical style. Token-based, so comments and blank lines survive.
(function (V) {
  const BIN = new Set(['&', '|', '^', '<<', '>>', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '+', '-', '*', '/', '%', '<', '>', '=', '->', 'or', 'in']);
  const EFFECTS = new Set(['fails', 'suspends', 'pure', 'unsafe']);
  const tokText = (t) => t.type === 'string' ? JSON.stringify(t.value) : t.type === 'float' && Number.isInteger(t.value) ? t.value.toFixed(1) : String(t.value);

  function formatLine(code) {
    const toks = V.lex(code).filter(t => t.type !== 'eof');
    let out = '';
    toks.forEach((t, i) => {
      const prev = toks[i - 1], next = toks[i + 1];
      const txt = tokText(t);
      if (!prev) { out = txt; return; }
      // effect list: <fails, suspends>
      const inEffect = (k) => toks[k] && toks[k].type === '<' && toks[k + 1] && EFFECTS.has(toks[k + 1].value);
      let sp = ' ';
      const unaryMinus = (t.type === '-' || t.type === '!') && (!prev || BIN.has(prev.type) || ['(', '[', ',', '{', 'return', ':'].includes(prev.type));
      if ([',', ')', ']', '.', ':', ';'].includes(t.type)) sp = '';
      else if (t.type === '..' || prev.type === '..' || prev.type === '.') sp = '';
      else if ((t.type === '(' || t.type === '[') && ['ident', ')', ']', 'string'].includes(prev.type)) sp = '';
      else if (t.type === '(' && prev.type === 'fn') sp = '';
      else if (['(', '['].includes(prev.type)) sp = '';
      else if (prev.type === '&') {   // &x (inout argument, for &x) vs a & b (bitwise and)
        const pp = toks[i - 2];
        if (!pp || BIN.has(pp.type) || ['(', '[', ',', '{', 'return', ':', 'for'].includes(pp.type)) sp = '';
      }
      else if (prev.type === '-' || prev.type === '!') {
        const pp = toks[i - 2];
        if (!pp || BIN.has(pp.type) || ['(', '[', ',', '{', 'return', ':'].includes(pp.type)) sp = '';
      }
      if (inEffect(i - 1) || (t.type === '>' && toks.slice(0, i).reverse().find(x => x.type === '<' || x.type === '>')?.type === '<' && EFFECTS.has(prev.value))) sp = '';
      if (t.type === '<' && next && EFFECTS.has(next.value) && prev.type !== 'ident') sp = ' ';
      if (unaryMinus && prev && ['(', '['].includes(prev.type)) sp = '';
      out += sp + txt;
    });
    // one space after each comma, but never inside a string literal
    return out.split(/("(?:[^"\\]|\\.)*")/).map((part, i) => i % 2 ? part : part.replace(/\s*,\s*(?=\S)/g, ', ')).join('');
  }

  function format(src) {
    const out = []; let depth = 0, blank = 0;
    for (const raw of src.split('\n')) {
      let line = raw.trim();
      if (!line) { if (++blank <= 1 && out.length) out.push(''); continue; }
      blank = 0;
      // split trailing comment (not inside a string)
      let code = line, comment = '';
      let inStr = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"' && line[i - 1] !== '\\') inStr = !inStr;
        if (line[i] === '#' && !inStr) { code = line.slice(0, i).trim(); comment = line.slice(i); break; }
      }
      let pretty = code;
      try { if (code) pretty = formatLine(code); } catch (e) { pretty = code; }
      const opens = (pretty.match(/[{([]/g) || []).length, closes = (pretty.match(/[})\]]/g) || []).length;
      const leadClose = /^[})\]]/.test(pretty) ? 1 : 0;
      const indent = Math.max(0, depth - leadClose);
      out.push('  '.repeat(indent) + [pretty, comment].filter(Boolean).join(pretty ? '  ' : ''));
      depth = Math.max(0, depth + opens - closes);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out.join('\n') + '\n';
  }
  V.format = format;
})(globalThis.Sprout = globalThis.Sprout || {});
