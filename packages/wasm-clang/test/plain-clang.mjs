import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(readFileSync(join(here, '../cert/meta.json'), 'utf8'));
const { values } = parseArgs({ options: { tarball: { type: 'string' }, kernel: { type: 'string' }, expect: { type: 'string', default: 'current' } } });
const old = values.expect === 'old';
const S = '@ai-ecoverse';
const TOOLS = [`${S}/wasm-gmake@4.4.1-12`, `${S}/wasm-cmake@4.5.2-3`, `${S}/wasi-pnpm@12.9.1-23`];
const REGISTRY = 'http://registry.test/';
const TREES = ['sysroot', 'sysroot-exnref-eh'];
const TARGET = '--target=wasm32-wasip1';

const MAIN = `#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
extern "C" double work(double);
int main(int argc, char **) {
  std::map<std::string, double> m{{"sixteen", 16.0}};
  try {
    if (argc < 9) throw std::out_of_range("none");
  } catch (const std::exception &e) {
    std::cout << "caught " << e.what() << "\\n";
  }
  std::cout << "work " << work(m["sixteen"]) << std::endl;
}
`;
const WORK = `#include <math.h>
#include <pthread.h>
#include <setjmp.h>
#include <signal.h>
static jmp_buf back;
static volatile sig_atomic_t rang;
static void ring(int s) { (void)s; rang++; }
static void *root(void *p) { double *d = p; *d = sqrt(*d); return 0; }
double work(double x) {
  pthread_t t;
  signal(SIGALRM, ring);
  raise(SIGALRM);
  if (setjmp(back) == 0) longjmp(back, 1);
  if (pthread_create(&t, 0, root, &x)) return -1;
  pthread_join(t, 0);
  return x + 100 * rang;
}
`;
const WANT = 'caught none\nwork 104\n';
const MAKEFILE = `CC = clang
CXX = clang++
CFLAGS = ${TARGET} -O2 -Wall -Wextra -Werror
CXXFLAGS = $(CFLAGS)
LDFLAGS = ${TARGET}
prog: main.o work.o
	$(CXX) $(LDFLAGS) $^ -o $@ -lm
`;
const CMAKELISTS = `cmake_minimum_required(VERSION 3.20)
project(demo LANGUAGES C CXX)
find_package(Threads REQUIRED)
include(CheckIncludeFile)
check_include_file(semaphore.h HAVE_SEMAPHORE_H)
if(NOT HAVE_SEMAPHORE_H)
  message(FATAL_ERROR "no semaphore.h")
endif()
add_library(work STATIC work.c)
target_link_libraries(work PUBLIC Threads::Threads m)
add_executable(demo main.cpp)
target_link_libraries(demo PRIVATE work)
`;
const FORK = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
int main(void) {
  unsigned char mine[16], childs[16];
  int p[2], status;
  arc4random_buf(mine, 16);
  if (pipe(p)) return 1;
  if (!fork()) {
    arc4random_buf(childs, 16);
    return write(p[1], childs, 16) != 16;
  }
  arc4random_buf(mine, 16);
  if (read(p[0], childs, 16) != 16 || wait(&status) < 0) return 1;
  puts(memcmp(mine, childs, 16) ? "different numbers" : "the same numbers");
  return WEXITSTATUS(status);
}
`;
const HELLO = '#include <stdio.h>\nint main(void) { puts("hello"); return 0; }\n';

const work = mkdtempSync(join(tmpdir(), 'plain-clang-'));
const npm = (args) => execFileSync('npm', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const manifestOf = (tgz) => JSON.parse(execFileSync('tar', ['-xzOf', tgz, 'package/package.json'], { encoding: 'utf8' }));
const fetched = (spec) => (existsSync(spec) ? resolve(spec) : join(work, npm(['pack', '--silent', spec]).trim()));
const kernels = [];

async function boot({ transport } = {}) {
  const { createNodeKernel, fetchTransport } = await import(pathToFileURL(join(work, `nm/node_modules/${S}/slicc-kernel/dist/node.js`)).href);
  const kernel = await createNodeKernel({ users: 'enforce', ...(transport && { network: { transport: fetchTransport({ fetch: transport }) } }) });
  kernels.push(kernel);
  const copy = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copy(p, `${dest}/${e}`);
      else {
        await kernel.writeFile(`${dest}/${e}`, readFileSync(p));
        if (statSync(p).mode & 0o111) await kernel.chmod(`${dest}/${e}`, 0o755);
      }
    }
  };
  for (const name of readdirSync(join(work, `nm/node_modules/${S}`)).filter((n) => n !== 'slicc-kernel')) await copy(join(work, `nm/node_modules/${S}/${name}`), `/node_modules/${S}/${name}`);
  return { kernel, copy };
}

async function projects(kernel, home, sh, who) {
  for (const [name, files] of Object.entries({ mk: { Makefile: MAKEFILE }, cm: { 'CMakeLists.txt': CMAKELISTS } })) {
    for (const [file, text] of Object.entries({ ...files, 'main.cpp': MAIN, 'work.c': WORK })) await kernel.writeFile(`${home}/${name}/${file}`, text);
  }
  await kernel.run(['bash', '-c', `chown -R $(stat -c %u:%g ${home}) ${home}/mk ${home}/cm`], { cwd: '/' });
  let r = await sh('cd mk && make');
  if (old) {
    assert.notEqual(r.status, 0, `${who}: make: ${r.out}`);
    assert.match(r.out, /fatal error: '(iostream|math\.h)' file not found/);
    return;
  }
  assert.equal(r.status, 0, `${who}: make: ${r.out}`);
  assert.equal((await sh('mk/prog')).out, WANT, `${who}: make's program`);
  const compiler = `-DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DCMAKE_C_COMPILER_TARGET=wasm32-wasip1 -DCMAKE_CXX_COMPILER_TARGET=wasm32-wasip1`;
  r = await sh(`cmake -S cm -B build ${compiler} && cmake --build build`);
  assert.equal(r.status, 0, `${who}: cmake: ${r.out}`);
  assert.equal((await sh('build/demo')).out, WANT, `${who}: CMake's program`);
  console.log(`plain-clang: ${who}: a make and a CMake project build with clang and clang++ ${TARGET}: C++ exceptions, a thread, a signal handler, setjmp`);
}

async function asRoot(tarballs) {
  const { kernel, copy } = await boot();
  for (const [name, tgz] of Object.entries(tarballs)) {
    const dir = join(work, 'root', name);
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', tgz, '-C', dir]);
    const from = join(dir, 'package');
    if (name !== 'wasix-sysroot') await copy(from, `/node_modules/${S}/${name}`);
    else for (const tree of TREES) await copy(join(from, tree), `/node_modules/${S}/${name}/${tree}`);
  }
  const sh = async (line) => {
    const r = await kernel.run(['bash', '-c', line], { cwd: '/root/w', env: { HOME: '/root' } });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  await kernel.writeFile('/root/w/h.c', HELLO);
  await projects(kernel, '/root/w', sh, 'root');
  if (old) return;

  const names = async (file) => {
    const module = new WebAssembly.Module(await kernel.readFile(`/root/w/${file}`));
    return WebAssembly.Module.imports(module).map((i) => `${i.module}.${i.name}`).sort();
  };
  let r = await sh(`clang ${TARGET} -O2 h.c -o plain.wasm && ./plain.wasm && cc -O2 h.c -o cc.wasm && ./cc.wasm`);
  assert.equal(r.out, 'hello\nhello\n', r.out);
  assert.deepEqual(await names('plain.wasm'), await names('cc.wasm'), 'clang and cc build programs with the same imports');

  await kernel.writeFile('/root/w/f.c', 'int f(int x) { return x + 1; }\n');
  r = await sh(`clang ${TARGET} -O2 -nostdlib -Wl,--no-entry -Wl,--export=f f.c -o f.wasm`);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(await names('f.wasm'), [], 'with -nostdlib nothing is added');

  await kernel.writeFile('/root/w/own/include/stdio.h', '#define puts(x) own(x)\nint own(const char *);\n');
  r = await sh(`clang ${TARGET} --sysroot=/root/w/own -E -P h.c`);
  assert.match(r.out, /int main\(void\) \{ own\("hello"\); return 0; \}/, `a sysroot of one's own is used: ${r.out}`);
  for (const call of [`clang ${TARGET} --sysroot=/root/w/own`, `clang ${TARGET} --no-default-config`, `cc`]) {
    r = await sh(`${call} -v -c h.c -o h.o`);
    assert.doesNotMatch(r.out, /Configuration file/, `${call}: ${r.out}`);
  }
  r = await sh(`clang ${TARGET} --version`);
  assert.match(r.out, /^Configuration file: .*\/lib\/config\/wasm32-unknown-wasip1\.cfg$/m);
  r = await sh('clang --target=wasm32-unknown-emscripten --version');
  assert.doesNotMatch(r.out, /Configuration file/);
  console.log("plain-clang: clang's programs have the same imports as cc's; -nostdlib, --sysroot, --no-default-config, cc and other targets don't read lib/config");
}

async function asUser(tarballs) {
  const packages = Object.fromEntries(Object.values(tarballs).map((tgz) => {
    const bytes = readFileSync(tgz);
    const manifest = manifestOf(tgz);
    return [manifest.name, { manifest, bytes, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` }];
  }));
  const transport = async (request) => {
    const url = String(request.url ?? request);
    const path = decodeURIComponent(new URL(url).pathname.slice(1));
    const file = Object.entries(packages).find(([name]) => path === `${name}.tgz`);
    if (file) return new Response(file[1].bytes, { headers: { 'content-type': 'application/octet-stream' } });
    const p = packages[path];
    if (!url.startsWith(REGISTRY) || !p) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    const v = p.manifest.version;
    return Response.json({ name: path, 'dist-tags': { latest: v }, versions: { [v]: { ...p.manifest, dist: { integrity: p.integrity, tarball: `${REGISTRY}${path}.tgz` } } }, time: { [v]: '2026-01-01T00:00:00.000Z' } });
  };
  const { kernel } = await boot({ transport });
  await kernel.users.add({ name: 'zoe' });
  const sh = async (line) => {
    const r = await kernel.run(['bash', '-c', line], { cwd: '/home/zoe', user: 'zoe', signal: AbortSignal.timeout(900000) });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const clang = packages[`${S}/wasm-clang`].manifest;
  const added = await sh(`pnpm add -g --config.minimum-release-age=0 --registry ${REGISTRY} ${clang.name}@${clang.version}`);
  assert.equal(added.status, 0, added.out);
  await projects(kernel, '/home/zoe', sh, 'a user, after pnpm add -g');
  await kernel.writeFile('/home/zoe/fork.c', FORK);
  const forked = await sh('cc -O2 fork.c -o /home/zoe/fork && ./fork');
  assert.equal(forked.out, 'different numbers\n', `cc finds wasm-opt in the user's installation, and fork works: ${forked.out}`);
  console.log('plain-clang: a user, after pnpm add -g: cc builds a program that forks');
}

try {
  const clang = fetched(values.tarball);
  const { name, version, dependencies } = manifestOf(clang);
  const tarballs = { 'wasm-clang': clang };
  for (const dep of ['wasix-sysroot', 'wasm-binaryen']) tarballs[dep] = fetched(`${S}/${dep}@${dependencies[`${S}/${dep}`]}`);
  const kernel = values.kernel ?? meta.kernel;
  mkdirSync(join(work, 'nm'));
  npm(['install', '--prefix', join(work, 'nm'), '--no-fund', '--no-audit', '--silent', '--legacy-peer-deps', kernel, ...meta.needsInstall, ...TOOLS]);
  console.log(`plain-clang: ${name}@${version}, ${kernel}, expect ${values.expect}`);
  await asRoot(tarballs);
  if (!old) await asUser(tarballs);
  console.log(`plain-clang: PASS${old ? ` negative: ${name}@${version} finds no headers with clang ${TARGET}` : ''}`);
} catch (error) {
  console.log(`plain-clang: FAIL ${error.stack}`);
  process.exitCode = 1;
} finally {
  for (const kernel of kernels) await kernel.terminate?.();
  rmSync(work, { recursive: true, force: true });
}
process.exit();
