// Native builds: Sprout -> LLVM IR -> clang -> an executable. The C runtime is the same for every
// program and takes most of a build, so its object file is compiled once and kept in a cache; so are the last programs built.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
// tuned for this machine's CPU, or (portable) for any CPU of the same family
const flags = (portable) => ['-O3', '-w', '-Wno-override-module', ...(portable ? [] : ['-march=native'])];
const fail = (what, r) => { throw new Error(r.error && r.error.code === 'ENOENT' ? 'native builds need clang, which isn\'t installed (sprout run works without it)' : `${what}: ${(r.stderr || String(r.error || '')).trim()}`); };
const cacheDir = () => process.env.SPROUT_CACHE || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'sprout');

function runtimeObject(runtime, portable, check) {
  const FLAGS = [...flags(portable), ...(check ? ['-DSPROUT_NO_POOL'] : [])];
  const v = cp.spawnSync('clang', ['--version'], { encoding: 'utf8' });
  if (v.status !== 0) fail('clang', v);
  // -march=native means the object only suits this kind of CPU: the CPU is part of the key, and on Linux also what it can do, because in a cloud many call themselves the same
  const can = () => { try { return (/^(flags|Features)\s*:.*$/m.exec(fs.readFileSync('/proc/cpuinfo', 'latin1')) || [''])[0]; } catch { return ''; } };
  const key = crypto.createHash('sha256').update([runtime, v.stdout, FLAGS.join(' '), os.arch(), portable ? '' : ((os.cpus()[0] || {}).model || '') + can()].join('\0')).digest('hex').slice(0, 24);
  let dir = cacheDir();
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.accessSync(dir, fs.constants.W_OK); } catch { dir = null; }
  const obj = dir && path.join(dir, `runtime-${key}.o`);
  if (obj && fs.existsSync(obj)) return { obj, kept: true, done() {} };
  const tmp = fs.mkdtempSync(path.join(dir || os.tmpdir(), 'build-'));
  const drop = () => fs.rmSync(tmp, { recursive: true, force: true });
  fs.writeFileSync(path.join(tmp, 'rt.c'), runtime);
  const r = cp.spawnSync('clang', [...FLAGS, '-c', path.join(tmp, 'rt.c'), '-o', path.join(tmp, 'rt.o')], { encoding: 'utf8' });
  if (r.status !== 0) { drop(); fail('building the runtime', r); }
  if (!obj) return { obj: path.join(tmp, 'rt.o'), done: drop };
  fs.renameSync(path.join(tmp, 'rt.o'), obj);   // atomic, so builds running side by side never see half a file
  drop();
  return { obj, kept: true, done() {} };
}

// Keeps a built program for the next time, and forgets the ones that weren't asked for in the longest time.
const KEEP = 40;
function keep(exe, as) {
  const dir = path.dirname(as), half = `${as}.${process.pid}`;
  fs.copyFileSync(exe, half); fs.renameSync(half, as);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith('program-')).map((f) => { try { return [path.join(dir, f), fs.statSync(path.join(dir, f)).mtimeMs]; } catch { return null; } }).filter(Boolean).sort((a, b) => b[1] - a[1]);
  for (const [f] of old.slice(KEEP)) fs.rmSync(f, { force: true });
}

// Build a compiled program's native report ({ir, libs}) into the executable `out`. `check` is for valgrind:
// every struct gets its own malloc, so that using one after it's freed shows.
function buildNative(S, report, out, { portable = false, check = false } = {}) {
  const FLAGS = flags(portable), rt = runtimeObject(S.C_RUNTIME, portable, check), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-'));
  const ir = check ? report.ir.replace('@sprout_.pools = internal constant i1 1', '@sprout_.pools = internal constant i1 0') : report.ir;
  try {
    fs.writeFileSync(path.join(tmp, 'p.ll'), ir);
    // clang pairs up sums that stand next to each other. With floats that's often worth it (vectors, matrices), but a program that mixes the bits
    // of a few whole numbers all the time (SHA-256) loses more by carrying them to and fro than it gains, and takes half as long again.
    const count = (what) => (report.ir.match(what) || []).length, pairs = count(/ f(add|sub|mul|div) /g) * 9 > count(/ (add|sub|mul|and|or|xor|shl|lshr|ashr|[us]rem|[us]div) |with\.overflow\.i64\(/g) ? [] : ['-fno-slp-vectorize'];
    const libs = (report.libs || []).map((l) => '-l' + l);
    // A program that was built before, and hasn't changed since, is there already. The name of the runtime's file says which clang and which
    // CPU it was for. With libraries of the system it's always built again: those may have changed.
    const kept = rt.kept && !libs.length && path.join(path.dirname(rt.obj), `program-${crypto.createHash('sha256').update([path.basename(rt.obj), ...pairs, ir].join('\0')).digest('hex').slice(0, 24)}`);
    if (kept) try { fs.copyFileSync(kept, out); if (fs.statSync(out).isFile()) fs.chmodSync(out, fs.statSync(kept).mode & 0o777); const now = new Date(); fs.utimesSync(kept, now, now); return; } catch {}
    const r = cp.spawnSync('clang', [...FLAGS, ...pairs, '-o', out, path.join(tmp, 'p.ll'), rt.obj, '-lm', ...libs], { encoding: 'utf8' });
    if (r.status !== 0) fail('building the program', r);
    if (kept) try { fs.copyFileSync(out, path.join(tmp, 'exe')); keep(path.join(tmp, 'exe'), kept); } catch {}   // no room, say: then it's not kept
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); rt.done(); }
}
module.exports = { buildNative, cacheDir };
