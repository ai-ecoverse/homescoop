import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const EMULATED = String.raw`#include <errno.h>
#include <fts.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/times.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t seen;
static void handler(int sig) { seen = sig; }

int main(int argc, char **argv) {
  FILE *f = fopen("tree/a.txt", "r");
  char *text = f ? mmap(NULL, 6, PROT_READ, MAP_PRIVATE, fileno(f), 0) : MAP_FAILED;
  if (text == MAP_FAILED) return 1;
  printf("mman %.5s %d\n", text, munmap(text, 6));
  signal(SIGUSR1, handler);
  raise(SIGUSR1);
  printf("signal %d %s\n", seen == SIGUSR1, strsignal(SIGUSR1));
  printf("getpid %d\n", getpid() > 0);
  struct tms t;
  printf("clocks %d %d\n", clock() != (clock_t)-1, times(&t) != (clock_t)-1);
  char *roots[] = {"tree", NULL};
  FTS *fts = fts_open(roots, FTS_PHYSICAL | FTS_NOCHDIR, NULL);
  if (!fts) return 2;
  int dirs = 0, files = 0;
  for (FTSENT *e; (e = fts_read(fts));) {
    if (e->fts_info == FTS_D) dirs++;
    if (e->fts_info == FTS_F) files++;
  }
  printf("fts %d %d %d\n", dirs, files, fts_close(fts));
  return 0;
}
`;
const JUMP = String.raw`#include <setjmp.h>
#include <stdio.h>
static jmp_buf env;
static void leave(int n) { if (n > 3) longjmp(env, n); leave(n + 1); }
int main(void) { volatile int k = 1; int r = setjmp(env); if (!r) { k = 2; leave(0); } printf("setjmp %d %d\n", r, k); return 0; }
`;

const NAMES = String.raw`#include <stdio.h>
#include <unistd.h>
int main(void) {
  const char *names[] = {"/name", "name", "tmp/name", "/tmp/name"};
  for (int i = 0; i < 4; i++) {
    char text[20] = "none";
    FILE *f = fopen(names[i], "r");
    if (f) fscanf(f, "%19s", text);
    printf("%s %s\n", names[i], text);
  }
  return chdir("tmp") || !fopen("only", "r");
}
`;

const { values } = parseArgs({ options: { tarball: { type: 'string' } } });
const root = new URL('../../../', import.meta.url).pathname;
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasi-zig-libc-src', '--json'], { encoding: 'utf8' }));
const v = recipe.version;
const host = { 'linux-x64': ['x86_64-linux', 'linux_x64'], 'darwin-arm64': ['aarch64-macos', 'macos_arm64'] }[`${process.platform}-${process.arch}`];
if (!host) throw new Error(`no host zig pin for ${process.platform}-${process.arch}`);
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const fetch = (url, want, out) => {
  execFileSync('curl', ['-fsSL', '--retry', '3', url, '-o', out]);
  if (sha(out) !== want) throw new Error(`${url}: sha256 ${sha(out)}, want ${want}`);
};
mkdirSync(join(root, '.homescoop-out'), { recursive: true });
const work = mkdtempSync(join(root, '.homescoop-out', 'zls-host-'));
try {
  fetch(`https://ziglang.org/download/${v}/zig-${host[0]}-${v}.tar.xz`, recipe.toolchain[`zig_sha256_${host[1]}`], join(work, 'host.tar.xz'));
  fetch(recipe.source.url.replaceAll('{{version}}', v), recipe.source.sha256, join(work, 'src.tar.xz'));
  mkdirSync(join(work, 'host'));
  execFileSync('tar', ['-xJf', join(work, 'host.tar.xz'), '-C', join(work, 'host'), '--strip-components=1']);
  mkdirSync(join(work, 'src'));
  execFileSync('tar', ['-xJf', join(work, 'src.tar.xz'), '-C', join(work, 'src'), '--strip-components=1', `zig-${v}/lib`]);
  rmSync(join(work, 'src/lib/libc/wasi'), { recursive: true });
  rmSync(join(work, 'src/lib/libc/musl'), { recursive: true });
  mkdirSync(join(work, 'pkg'));
  execFileSync('tar', ['-xzf', values.tarball, '-C', join(work, 'pkg')]);
  cpSync(join(work, 'pkg/package/lib/libc/wasi'), join(work, 'src/lib/libc/wasi'), { recursive: true });
  cpSync(join(work, 'pkg/package/lib/libc/musl'), join(work, 'src/lib/libc/musl'), { recursive: true });
  writeFileSync(join(work, 'm.c'), '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(int argc, char **argv) { char *s = malloc(32); strcpy(s, "simd128 libc"); printf("%s %zu argc=%d\\n", s, strlen(s), argc); free(s); return 0; }\n');
  const zig = (args) => spawnSync(join(work, 'host/zig'), ['cc', '-target', 'wasm32-wasi', ...args],
    { cwd: work, encoding: 'utf8', env: { ...process.env, ZIG_LIB_DIR: join(work, 'src/lib'), ZIG_GLOBAL_CACHE_DIR: join(work, 'gc'), ZIG_LOCAL_CACHE_DIR: join(work, 'lc') } });
  writeFileSync(join(work, 'r.c'), 'int sq(int x) { return x * x; }\n');
  writeFileSync(join(work, 'emulated.c'), EMULATED);
  writeFileSync(join(work, 'dl.c'), '#include <dlfcn.h>\n#include <stdio.h>\nint main(void) { void *h = dlopen("nothing.so", RTLD_NOW); printf("dlopen %d %s\\n", h != NULL, dlerror()); return 0; }\n');
  writeFileSync(join(work, 'jump.c'), JUMP);
  writeFileSync(join(work, 'names.c'), NAMES);
  writeFileSync(join(work, 'tag.s'), '.globl __c_longjmp\n.tagtype __c_longjmp i32\n__c_longjmp:\n');
  const sjlj = ['-mcpu=generic+simd128+exception_handling', '-O2', '-mllvm', '-wasm-enable-sjlj', 'jump.c'];
  const emulated = ['mman', 'signal', 'getpid', 'process-clocks'];
  const builds = {
    'simd128': ['-mcpu=generic+simd128', '-O2', 'm.c', '-o', 'm.wasm'],
    'simd128, a reactor': ['-mcpu=generic+simd128', '-O2', '-mexec-model=reactor', '-Wl,--export=sq', 'r.c', '-o', 'r.wasm'],
    'threads': ['-mcpu=generic+atomics+bulk_memory', '-pthread', '-O2', 'm.c', '-o', 't.wasm'],
    'simd128, -fPIC': ['-mcpu=generic+simd128', '-fPIC', '-O2', 'm.c', '-o', 'p.wasm'],
    'simd128, -O0': ['-mcpu=generic+simd128', '-O0', 'm.c', '-o', 'd.wasm'],
    'simd128, the emulated libraries and fts': ['-mcpu=generic+simd128', '-O2', ...emulated.map((n) => `-D_WASI_EMULATED_${n.toUpperCase().replace('-', '_')}`), 'emulated.c', ...emulated.map((n) => `-lwasi-emulated-${n}`), '-o', 'emulated.wasm'],
    'simd128, names': ['-mcpu=generic+simd128', '-O2', 'names.c', '-o', 'names.wasm'],
    'simd128, libdl': ['-mcpu=generic+simd128', '-O2', 'dl.c', '-ldl', '-o', 'dl.wasm'],
    'simd128, setjmp with the __c_longjmp tag': [...sjlj, 'tag.s', '-lsetjmp', '-o', 'jump.wasm'],
  };
  for (const [name, args] of Object.entries(builds)) {
    const t0 = Date.now();
    const cc = zig(args);
    if (cc.status !== 0) {
      console.error(cc.stderr);
      throw new Error(`host zig cc against the package's wasi-libc sources (${name}): rc ${cc.status}`);
    }
    console.log(`host zig ${v} built wasi-libc (${name}) from the package's sources and linked ${args.at(-1)} in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  const untagged = zig([...sjlj, '-lsetjmp', '-o', 'untagged.wasm']);
  if (untagged.status === 0 || !/undefined symbol: __c_longjmp/.test(untagged.stderr)) {
    throw new Error(`setjmp without tag.s: rc ${untagged.status}, not an undefined __c_longjmp; if Zig brings the tag now, drop tag.s here and in cert/meta.json\n${untagged.stderr}`);
  }
  mkdirSync(join(work, 'tree/b'), { recursive: true });
  writeFileSync(join(work, 'tree/a.txt'), 'hello\n');
  writeFileSync(join(work, 'tree/b/c.txt'), 'c\n');
  for (const [file, text] of Object.entries({ 'guest/name': 'root', 'guest/tmp/name': 'roottmp', name: 'here', 'tmp/name': 'heretmp', 'tmp/only': 'here' })) {
    mkdirSync(join(work, file, '..'), { recursive: true });
    writeFileSync(join(work, file), `${text}\n`);
  }
  const programs = {
    'm.wasm': 'simd128 libc 12 argc=2\n',
    'emulated.wasm': 'mman hello 0\nsignal 1 User defined signal 1\ngetpid 1\nclocks 1 1\nfts 2 2 0\n',
    'dl.wasm': 'dlopen 0 dlopen not implemented\n',
    'jump.wasm': 'setjmp 4 2\n',
    'names.wasm': '/name root\nname here\ntmp/name heretmp\n/tmp/name roottmp\n',
  };
  for (const [file, want] of Object.entries(programs)) {
    const bad = WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(join(work, file)))).filter((i) => i.module !== 'wasi_snapshot_preview1');
    if (bad.length) throw new Error(`${file} imports ${JSON.stringify(bad)}`);
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { readFileSync } from 'node:fs';
      import { WASI } from 'node:wasi';
      const wasi = new WASI({ version: 'preview1', args: ['m', 'x'], preopens: ${file === 'names.wasm' ? "{ '/': 'guest', '.': '.' }" : "{ '.': '.' }"}, returnOnExit: true });
      const inst = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('${file}')), wasi.getImportObject());
      process.exitCode = wasi.start(inst);
    `], { cwd: work, encoding: 'utf8' });
    if (run.status !== 0 || run.stdout !== want) throw new Error(`${file} under node:wasi: rc ${run.status} stdout ${JSON.stringify(run.stdout)} stderr ${run.stderr}`);
    console.log(`${file} runs under node:wasi: ${run.stdout.trim().replaceAll('\n', ', ')}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
