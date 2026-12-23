// Memory that turns to garbage as soon as a native program gives it back, and is never used again: whatever still looks at it prints
// nonsense or crashes. Quicker than valgrind by far, but it says nothing about memory that's never given back. Linux only.
//   const { gone } = require('./gone.js'); spawnSync(exe, { env: gone() })        for a program built with { portable: true, check: true }
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const C = `#define _GNU_SOURCE
#include <stdlib.h>
#include <string.h>
#include <malloc.h>
void free(void *p) { if (p) memset(p, 0xDB, malloc_usable_size(p)); }
void *realloc(void *p, size_t n) {
  void *q = malloc(n); if (!p || !q) return q;
  size_t m = malloc_usable_size(p); memcpy(q, p, m < n ? m : n); free(p); return q;
}`;
let env = null;
function gone() {
  if (env) return env;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gone-')), so = path.join(dir, 'gone.so'); fs.writeFileSync(path.join(dir, 'gone.c'), C);
  const r = spawnSync('clang', ['-O1', '-fno-builtin', '-shared', '-fPIC', '-o', so, path.join(dir, 'gone.c')], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr);
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return (env = { ...process.env, LD_PRELOAD: so });
}
module.exports = { gone };
