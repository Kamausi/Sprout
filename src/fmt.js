// sprout fmt: one canonical style. Only the space between things changes: every number, text and comment stays as it was written, and on its line.
(function (V) {
  const TIGHT = new Set([',', ')', ']', '.', ':', ';', '..']), OPEN = new Set(['(', '[', '{']), CLOSE = new Set([')', ']', '}']);
  const VALUE = new Set(['ident', 'int', 'float', 'string', 'true', 'false', 'null', ')', ']', '}']);      // what a value ends with: a `-` after it takes something away
  const EFFECTS = new Set(['fails', 'suspends', 'pure', 'unsafe']), CLAUSES = new Set(['requires', 'ensures', 'invariant', 'decreases']), WORDS = new Set([...CLAUSES, 'match', 'assert']);
  const JOINS = new Set(['|', '^', '&', '<<', '>>', '>>>', '==', '!=', '<', '<=', '>', '>=', '&&', '||', '+', '-', '*', '/', '%', 'or', '..', '=', '+=', '-=', '*=', '->', '=>', ':', '.']);

  const isValue = (t) => VALUE.has(t.type) && !(t.type === 'ident' && WORDS.has(t.value));
  // Does it belong to what comes after it (-x, !x, &x), and not to both sides (a - x)?
  const isSign = (toks, i) => toks[i].type === '!' || !!toks[i].starts || ((toks[i].type === '-' || toks[i].type === '&') && (i === 0 || !isValue(toks[i - 1])));

  function format(src) {
    const toks = V.lex(src), end = toks.length - 1, sign = (i) => isSign(toks, i);
    const effects = new Set(); toks.forEach((t, i) => { let j = i + 1; if (t.type !== '<') return; while (EFFECTS.has(toks[j].value) || (j > i + 1 && toks[j].type === ',')) j++; if (j > i + 1 && toks[j].type === '>') effects.add(i).add(j); });
    const space = (i) => {      // what goes between token i and the one before it, on the same line
      const a = toks[i - 1], b = toks[i];
      if (TIGHT.has(b.type) || ['(', '[', '.', '..'].includes(a.type) || sign(i - 1) || (effects.has(i - 1) && a.type === '<') || (effects.has(i) && b.type === '>')) return '';
      if (b.type === '(' || b.type === '[') return (['ident', ')', ']', 'string'].includes(a.type) && isValue(a)) || (a.type === 'fn' && b.type === '(') ? '' : ' ';
      return ' ';
    };

    // How far in a line stands: one step further than the line on which the bracket around it was opened. What goes on with the line before stands one step further than
    // that, and so do the clauses of a contract; two steps if the block's `{` comes at the end of the last one, to keep them apart from what's in the block.
    const out = [], open = [];      // open: for every bracket that's open, how far in the lines around it are
    let line = null, at = 0, further = false, clause = false, from = 0, first = '', ended = 0;      // of this line: further: it goes on with the one before; from: how many brackets were open where it starts; first: what it starts with. ended: how far in an `else` would stand
    const inside = () => (open.length ? open[open.length - 1].at + 1 : 0);
    const alone = (i) => { for (let j = i, deep = 0; j < end; j++) { const t = toks[j]; if (deep < 0) return false; if (j > i && t.nl && !deep && !CLAUSES.has(t.value) && !JOINS.has(t.type) && !JOINS.has(toks[j - 1].type)) return t.type === '{'; deep += OPEN.has(t.type) - CLOSE.has(t.type); } return false; };      // is the `{` after this clause on a line of its own?
    const begin = (i) => {
      const t = toks[i], b = toks[i - 1], block = !open.length || open[open.length - 1].type === '{', was = further && from === open.length ? at + clause : null; further = clause = false; from = open.length - CLOSE.has(t.type); first = t.type;
      if (CLOSE.has(t.type)) { at = open.length ? open[open.length - 1].at : 0; return; }
      if (t.type === 'else') { at = ended; return; }
      at = inside(); if (!block || !b || i === end) return;
      if (t.type === 'ident' && CLAUSES.has(t.value) && (toks[i + 1].type === '-' || !JOINS.has(toks[i + 1].type))) { at += alone(i) ? 1 : 2; further = clause = true; return; }
      if ((JOINS.has(t.type) && !sign(i)) || (JOINS.has(b.type) && !effects.has(i - 1))) { at = was === null ? at + 1 : was; further = true; }
    };
    const put = (n, text) => { if (text || (out.length && out[out.length - 1])) out.push(text && '  '.repeat(n) + text); };
    for (let i = 0; i <= end; i++) {
      const t = toks[i], gap = src.slice(i ? toks[i - 1].end : 0, i === end ? src.length : t.pos).split('\n');
      if (gap.length === 1 && line !== null && i < end) line += space(i);
      else {
        // the rest of the line before, with what's said after it; then blank lines and lines that only say something
        const said = line === null ? '' : gap.shift(), what = said.trim(); if (line !== null) put(at, line + (what && ' '.repeat(Math.max(2, said.length - said.trimStart().length)) + what));
        const all = i === end ? gap : gap.slice(0, -1), before = inside(); begin(i); for (const x of all) put(CLOSE.has(t.type) ? before : at, x.trim());
        line = '';
      }
      if (i === end) break;
      line += src.slice(t.pos, t.end);
      if (OPEN.has(t.type)) open.push({ type: t.type, at: open.length < from || (clause && t.type === '{') ? inside() : at, own: ['if', 'else', '}'].includes(first) });
      else if (CLOSE.has(t.type) && open.length) { const o = open.pop(); if (o.type === '{') ended = o.own ? o.at : o.at + 1; }
    }
    while (out.length && !out[out.length - 1]) out.pop();
    const text = out.map((l) => l + '\n').join('');
    // Never anything else than what was written: the same things, on lines of their own where they were
    const things = (s) => V.lex(s).slice(0, -1).map((t, i, ts) => [t.nl, s.slice(t.pos, t.end), isSign(ts, i)].join(' ')).join('\n');
    return things(text) === things(src) ? text : src;
  }
  V.format = format;
})(globalThis.Sprout = globalThis.Sprout || {});
