// Programs that run in Node: what they get from it (printing and files), and `sprout build --js`, which makes one
// JavaScript file of a program, with no compiler in it. Node only, like native.js.
'use strict';

// Copied as text into every file that's built, so it can use nothing from outside itself. fs: Node's
function outside(fs) {
  // Starting Node's console takes 3 ms, which a file or a pipe doesn't need: lines go there directly. From the hundredth
  // line within 10 ms on, they go together
  let print = (s) => console.log(s), flush = () => {}, plain = false;
  try { const to = fs.fstatSync(1); plain = to.isFile() || to.isFIFO() || to.isSocket(); } catch {}
  if (plain) {
    let held = '', since = 0, lines = 0, soon = false;
    flush = () => {
      const b = Buffer.from(held); held = '';
      for (let at = 0; at < b.length;) {
        try { at += fs.writeSync(1, b, at); }
        catch (e) {
          if (e.code === 'EAGAIN') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);   // full: the other side is still reading
          else if (e.code === 'EPIPE') process.exit(141);                                            // it stopped reading: what a signal does to a native program
          else throw e;
        }
      }
    };
    print = (s) => {
      held += s + '\n';
      const t = Date.now(); if (Math.abs(t - since) > 10) { since = t; lines = 0; }         // (performance.now would take 1 ms to start)
      if (++lines < 100 || held.length > 16384) flush();
      else if (!soon) { soon = true; setImmediate(() => { soon = false; flush(); }); }
    };
    process.on('exit', flush);
  }
  const files = {
    read(p) { try { return new Uint8Array(fs.readFileSync(p)); } catch { return null; } },
    write: (p, d) => fs.writeFileSync(p, d), exists: (p) => fs.existsSync(p),
    open(p) {
      let fd; try { fd = fs.openSync(p, 'r'); } catch { return null; }
      return { read: (n) => new Promise((ok, no) => { const b = new Uint8Array(n); fs.read(fd, b, 0, n, null, (e, k) => (e ? no(e) : ok(b.subarray(0, k)))); }), close() { if (fd !== null) { fs.closeSync(fd); fd = null; } } };
    },
  };
  return { print, flush, files };
}

// One JavaScript file for Node, or for a page (its lines go to the console there, and its files stay in memory): { errors, text }
function script(S, src, { name = 'main.spr', ...opts } = {}) {
  const r = S.compile(src, opts); if (r.errors.length) return { errors: r.errors };
  const js = S.shrink(r.js, (r.wasm && r.wasm.imports) || []), uses = (w) => js.includes(w);
  return { errors: [], ast: r.ast, text: `// Made by sprout ${S.version} from ${name}. Don't edit: change that file and build again.
(() => {
  const node = typeof process === 'object' && process.versions && process.versions.node, fs = !node ? null : typeof require === 'function' ? require('fs') : process.getBuiltinModule('fs');
  const { print, flush, files } = fs ? (${outside})(fs) : { print: (s) => console.log(s), files: ${uses('$fs') ? `(${S.memoryFS})()` : 'null'} };
  const host = Object.create(null);${uses('$host') ? ' for (const k of Object.getOwnPropertyNames(Math)) if (typeof Math[k] === \'function\') host[k] = Math[k];' : ''}
  (function ($out, $host, $fs) {${js}
})(print, host, files).catch((e) => { if (!fs) throw e; flush(); console.error(String((e && e.message) || e)); process.exit(3); });
})();
` };
}

module.exports = { outside, script };
