// Puts town.spr (as WebAssembly) and page.html together into one file: node examples/web/build.js [out.html]
const fs = require('fs'), path = require('path'), S = require('../../src/load.js');
const at = (f) => path.join(__dirname, f), src = fs.readFileSync(at('town.spr'), 'utf8');
const r = S.webModule(src, { name: 'town.spr' }); if (r.errors.length) { console.error(r.errors.map((e) => S.formatError(src, e, 'town.spr')).join('\n')); process.exit(1); }
const mod = r.text.replace('export default function open(', 'function openTown(').replace(/<\/(script)/gi, '<\\/$1');
const out = process.argv[2] || at('index.html');
fs.writeFileSync(out, fs.readFileSync(at('page.html'), 'utf8').replace('/*TOWN*/', () => mod));
console.log(`${out}: ${Math.round(fs.statSync(out).size / 1024)} KB, ${Math.round(r.text.length / 1024)} KB of it the program`);
