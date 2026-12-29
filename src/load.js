// Load the Sprout compiler in Node: the same modules, in the same order, as the playground page.
//   const Sprout = require('./src/load.js')
const fs = require('fs'), path = require('path');
delete globalThis.Sprout;
for (const m of ['lexer', 'parser', 'names', 'checker', 'sines', 'jsgen', 'comptime', 'ranges', 'calls', 'undo', 'lent', 'places', 'lanes', 'abreast', 'rows', 'small', 'stretch', 'vectors', 'inline', 'fields', 'middle', 'longer', 'fastloops', 'low', 'tidy', 'text', 'slim', 'wasm', 'shrink', 'live', 'page', 'flat', 'boxes', 'llvm', 'floatfacts', 'verify', 'smt', 'fmt', 'lint', 'index'])
  (0, eval)(fs.readFileSync(path.join(__dirname, m + '.js'), 'utf8'));
(0, eval)(fs.readFileSync(path.join(__dirname, 'stdlib_bundle.js'), 'utf8'));
// standard modules written as files (std/*.spr), each proven by the test suite
const S = globalThis.Sprout, stdDir = path.join(__dirname, '..', 'std');
S.PROVEN_STD = S.PROVEN_STD || new Set();
for (const f of fs.existsSync(stdDir) ? fs.readdirSync(stdDir).filter((f) => f.endsWith('.spr')) : []) {
  const name = f.slice(0, -4);
  S.STDLIB[name] = fs.readFileSync(path.join(stdDir, f), 'utf8');
  S.PROVEN_STD.add(name);
}
// ...and ones that use something the prover can't prove completely: their contracts are checked as they run
const checkedDir = path.join(stdDir, 'checked');
for (const f of fs.existsSync(checkedDir) ? fs.readdirSync(checkedDir).filter((f) => f.endsWith('.spr')) : []) S.STDLIB[f.slice(0, -4)] = fs.readFileSync(path.join(checkedDir, f), 'utf8');
// The other Sprout files in a program's folder, by the names that `import` uses, and the libraries of the project it's in (sprout.json).
// (Programs ended in .sp once; those still count.)
S.beside = (file) => {
  const dir = path.dirname(path.resolve(file)), project = (d) => fs.existsSync(path.join(d, 'sprout.json')) || (path.dirname(d) !== d && project(path.dirname(d))), found = project(dir) ? { ...require('./packages.js').modules(file).texts } : {};
  for (const end of ['.sp', '.spr']) for (const n of fs.readdirSync(dir)) if (n.endsWith(end) && n !== path.basename(file)) { try { found[n.slice(0, -end.length)] = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { /* a folder */ } }
  return found;
};
module.exports = S;
