// Sprout lexer: source text -> tokens. Tokens remember whether a newline preceded them,
// so the parser can treat `f\n(x)` as two statements instead of a call.
(function (V) {
  const KEYWORDS = new Set([
    'fn', 'let', 'var', 'if', 'else', 'while', 'for', 'in', 'return', 'break', 'continue',
    'struct', 'extern', 'true', 'false', 'fail', 'try', 'or', 'spawn', 'sync', 'race', 'unsafe', 'import', 'null', 'comptime',
  ]);
  const OPS = ['->', '..', '==', '!=', '<<', '>>>', '>>', '<=', '>=', '=>', '&&', '||', '+=', '-=', '*=', '&', '|', '^',
    '+', '-', '*', '/', '%', '<', '>', '=', '!', '(', ')', '{', '}', '[', ']', ',', ':', '.', ';'];

  class SproutError extends Error {
    constructor(msg, line, col, hint) { super(msg); this.line = line; this.col = col; this.hint = hint; }
    toString() { return `line ${this.line}:${this.col}: ${this.message}`; }
  }

  // Rust/Elm-style report: where, what, why, and how to fix it.
  function formatError(src, e, file = 'main.spr') {
    const lines = src.split('\n');
    const n = e.line || 1, text = lines[n - 1] ?? '';
    const w = String(n + 1).length;
    const pad = ' '.repeat(w);
    const out = [`error: ${e.message}`, `${pad}--> ${file}:${n}${e.col ? ':' + e.col : ''}`, `${pad} |`];
    if (n > 1 && lines[n - 2] && lines[n - 2].trim()) out.push(`${String(n - 1).padStart(w)} | ${lines[n - 2]}`);
    out.push(`${String(n).padStart(w)} | ${text}`);
    const start = Math.max(0, (e.col || 1) - 1);
    const m = /^[A-Za-z_0-9.]+|^"[^"]*"|^./.exec(text.slice(start));
    out.push(`${pad} | ${' '.repeat(start)}${'^'.repeat(Math.max(1, m ? m[0].length : 1))}`);
    if (e.hint) out.push(`${pad} = help: ${e.hint}`);
    return out.join('\n');
  }
  V.formatError = formatError;

  function lex(src) {
    const toks = [];
    let i = 0, line = 1, col = 1, nl = true;
    const adv = (n = 1) => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
    while (i < src.length) {
      const c = src[i];
      if (c === '\n') { nl = true; adv(); continue; }
      if (c === ' ' || c === '\t' || c === '\r') { adv(); continue; }
      if (c === '#') { while (i < src.length && src[i] !== '\n') adv(); continue; }
      const L = line, C = col;
      const P0 = i;
      const push = (type, value) => { toks.push({ type, value, line: L, col: C, nl, pos: P0, end: i }); nl = false; };
      if (c === '0' && /[xXbB]/.test(src[i + 1] || '')) {
        const hex = /[xX]/.test(src[i + 1]); let j = i + 2;
        while ((hex ? /[0-9a-fA-F_]/ : /[01_]/).test(src[j] || '')) j++;
        const text = src.slice(i + 2, j).replace(/_/g, '');
        adv(j - i); push('int', parseInt(text, hex ? 16 : 2)); continue;
      }
      if (/[0-9]/.test(c)) {
        let j = i; while (/[0-9_]/.test(src[j])) j++;
        let isFloat = false;
        if (src[j] === '.' && /[0-9]/.test(src[j + 1] || '')) { isFloat = true; j++; while (/[0-9_]/.test(src[j])) j++; }
        if (/[eE]/.test(src[j] || '') && /[-+0-9]/.test(src[j + 1] || '')) { isFloat = true; j += 2; while (/[0-9]/.test(src[j])) j++; }
        const text = src.slice(i, j).replace(/_/g, '');
        adv(j - i); push(isFloat ? 'float' : 'int', Number(text)); toks[toks.length - 1].raw = text; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i; while (/[A-Za-z0-9_]/.test(src[j] || '')) j++;
        const w = src.slice(i, j); adv(j - i);
        push(KEYWORDS.has(w) ? w : 'ident', w); continue;
      }
      if (c === '"') {
        adv(); let s = '';
        while (i < src.length && src[i] !== '"') {
          if (src[i] === '\\') {
            adv(); const e = src[i];
            if (e === 'u' && src[i + 1] === '{') {
              const end = src.indexOf('}', i); s += String.fromCodePoint(parseInt(src.slice(i + 2, end), 16)); adv(end - i + 1); continue;
            }
            s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e === '0' ? '\0' : e; adv();
          }
          else { s += src[i]; adv(); }
        }
        if (i >= src.length) throw new SproutError('unterminated string', L, C);
        adv(); push('string', s); continue;
      }
      const op = OPS.find(o => src.startsWith(o, i));
      if (!op) throw new SproutError(`unexpected character '${c}'`, L, C);
      adv(op.length); push(op, op);
    }
    toks.push({ type: 'eof', value: null, line, col, nl: true });
    // A line that starts with `-x` is a value of its own (`if n < 0 { return 0 }`, and then `-n`); one with `- x` goes on with the line before. Within ( ) or [ ],
    // and between the fields of a struct, nothing new can start.
    const open = []; toks.forEach((t, k) => {
      if (t.type === '(' || t.type === '[') open.push(true);
      else if (t.type === '{') open.push(k > 0 && toks[k - 1].type === 'ident' && toks[k + 1].type === 'ident' && toks[k + 2].type === ':');
      else if (t.type === ')' || t.type === ']' || t.type === '}') open.pop();
      else if (t.type === '-' && t.nl && toks[k + 1].pos === t.end && !open[open.length - 1]) t.starts = true;
    });
    return toks;
  }

  V.lex = lex; V.SproutError = SproutError;
})(globalThis.Sprout = globalThis.Sprout || {});
