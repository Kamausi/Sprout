// Load the Sprout compiler in Node: the same modules, in the same order, as the playground page.
//   const Sprout = require('./src/load.js')
const fs = require('fs'), path = require('path');
delete globalThis.Sprout;
for (const m of ['lexer', 'parser', 'names', 'checker', 'sines', 'jsgen', 'comptime', 'ranges', 'calls', 'undo', 'lent', 'places', 'lanes', 'abreast', 'rows', 'small', 'stretch', 'vectors', 'inline', 'fields', 'middle', 'longer', 'fastloops', 'low', 'tidy', 'text', 'slim', 'wasm', 'shrink', 'live', 'page', 'flat', 'boxes', 'llvm', 'floatfacts', 'verify', 'smt', 'fmt', 'lint', 'index'])
  (0, eval)(fs.readFileSync(path.join(__dirname, m + '.js'), 'utf8'));
(0, eval)(fs.readFileSync(path.join(__dirname, 'stdlib_bundle.js'), 'utf8'));
// standard modules written as files (std/*.sp), each proven by the test suite
const S = globalThis.Sprout, stdDir = path.join(__dirname, '..', 'std');
S.PROVEN_STD = S.PROVEN_STD || new Set();
for (const f of fs.existsSync(stdDir) ? fs.readdirSync(stdDir).filter((f) => f.endsWith('.sp')) : []) {
  const name = f.slice(0, -3);
  S.STDLIB[name] = fs.readFileSync(path.join(stdDir, f), 'utf8');
  S.PROVEN_STD.add(name);
}
// ...and ones that use something the prover can't prove completely: their contracts are checked as they run
const checkedDir = path.join(stdDir, 'checked');
for (const f of fs.existsSync(checkedDir) ? fs.readdirSync(checkedDir).filter((f) => f.endsWith('.sp')) : []) S.STDLIB[f.slice(0, -3)] = fs.readFileSync(path.join(checkedDir, f), 'utf8');
module.exports = S;
