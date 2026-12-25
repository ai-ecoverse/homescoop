import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const S = '@ai-ecoverse';
const meta = JSON.parse(readFileSync(new URL('../cert/meta.json', import.meta.url), 'utf8'));
const PEERS = [...meta.needsInstall, `${S}/wasm-clang@24.0.0-28`];
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const tarball = arg('--tarball');
const kernelSpec = arg('--kernel') ?? meta.kernel;
assert.ok(tarball, 'usage: c-project.mjs --tarball <package.tgz | npm spec> [--kernel <npm spec>]');

const PROJECT = {
  'CMakeLists.txt': `cmake_minimum_required(VERSION 3.20)
project(demo VERSION 1.2.3 LANGUAGES C CXX)
include(CheckCSourceCompiles)
include(CheckCSourceRuns)
include(CheckFunctionExists)
include(CheckIncludeFile)
include(CheckTypeSize)
check_include_file(stdint.h HAVE_STDINT_H)
check_include_file(no-such-header.h HAVE_NO_SUCH_HEADER_H)
check_function_exists(snprintf HAVE_SNPRINTF)
check_function_exists(no_such_function HAVE_NO_SUCH_FUNCTION)
check_type_size("void *" SIZE_OF_POINTER)
check_c_source_compiles("int main(void) { return 0; }" COMPILES)
check_c_source_compiles("int main(void) { return no_such_name; }" COMPILES_WRONG)
check_c_source_runs("int main(void) { return 0; }" RUNS)
check_c_source_runs("int main(void) { return 3; }" RUNS_AND_FAILS)
message(STATUS "checks [\${HAVE_STDINT_H}] [\${HAVE_NO_SUCH_HEADER_H}] [\${HAVE_SNPRINTF}] [\${HAVE_NO_SUCH_FUNCTION}] [\${SIZE_OF_POINTER}] [\${COMPILES}] [\${COMPILES_WRONG}] [\${RUNS}] [\${RUNS_AND_FAILS}]")
message(STATUS "platform \${CMAKE_SYSTEM_NAME} WASI=\${WASI} UNIX=\${UNIX} \${CMAKE_C_COMPILER_ID} \${CMAKE_CXX_COMPILER_ID}")
configure_file(version.h.in version.h)
add_library(greet STATIC lib/greet.c lib/count.cpp)
target_include_directories(greet PUBLIC lib PRIVATE \${CMAKE_CURRENT_BINARY_DIR})
target_compile_features(greet PRIVATE cxx_std_17)
add_executable(hello main.c)
target_link_libraries(hello PRIVATE greet)
install(TARGETS hello greet)
install(FILES lib/greet.h DESTINATION include)
`,
  'version.h.in': '#define DEMO_VERSION "@PROJECT_VERSION@"\n',
  'lib/greet.h': '#ifdef __cplusplus\nextern "C" {\n#endif\nconst char *greeting(void);\nint count_words(const char *text);\n#ifdef __cplusplus\n}\n#endif\n',
  'lib/greet.c': '#include "greet.h"\n#include "version.h"\nconst char *greeting(void) { return "hello from demo " DEMO_VERSION; }\n',
  'lib/count.cpp': '#include "greet.h"\n#include <sstream>\n#include <string>\nint count_words(const char *text) { std::istringstream in(text); std::string word; int n = 0; while (in >> word) n++; return n; }\n',
  'main.c': '#include <stdio.h>\n#include "greet.h"\nint main(int argc, char **argv) { printf("%s, %d words, %d arguments\\n", greeting(), count_words(argc > 1 ? argv[1] : ""), argc - 1); return argc > 2 ? 7 : 0; }\n',
};

const sh = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26, ...opts }).toString();
const work = mkdtempSync(join(tmpdir(), 'cmake-c-project-'));
let kernel;
try {
  const nm = join(work, 'nm');
  mkdirSync(nm);
  sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec, ...PEERS, statSync(tarball, { throwIfNoEntry: false }) ? resolve(tarball) : tarball]);
  const installed = join(nm, 'node_modules', S);
  const version = (name) => JSON.parse(readFileSync(join(installed, name, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(installed, 'slicc-kernel/dist/node.js')).href);
  kernel = await createNodeKernel({ users: 'enforce' });
  const copy = async (from, to) => {
    for (const name of readdirSync(from)) {
      const path = join(from, name);
      if (statSync(path).isDirectory()) await copy(path, `${to}/${name}`);
      else await kernel.writeFile(`${to}/${name}`, readFileSync(path));
    }
  };
  const packages = readdirSync(installed).filter((name) => name !== 'slicc-kernel');
  for (const name of packages) {
    if (name !== 'wasix-sysroot') await copy(join(installed, name), `/node_modules/${S}/${name}`);
    else for (const part of ['package.json', 'sysroot-exnref-eh']) {
      const path = join(installed, name, part);
      if (statSync(path).isDirectory()) await copy(path, `/node_modules/${S}/${name}/${part}`);
      else await kernel.writeFile(`/node_modules/${S}/${name}/${part}`, readFileSync(path));
    }
  }
  console.log(`c-project: slicc-kernel ${version('slicc-kernel')}, ${packages.map((name) => `${name} ${version(name)}`).join(', ')}`);

  await kernel.users.add({ name: 'builder' });
  const cwd = '/home/builder/demo';
  const run = (argv) => kernel.run(argv, { cwd, user: 'builder', env: { HOME: '/home/builder', USER: 'builder', PATH: '/usr/local/bin:/usr/bin:/bin' } });
  for (let i = 0; (await run(['cc', '--version'])).status !== 0; i++) {
    assert.ok(i < 100, 'cc --version works');
    await new Promise((done) => setTimeout(done, 200));
  }
  const put = async (name, text) => {
    await kernel.writeFile(`${cwd}/${name}`, Buffer.from(text));
    const r = await kernel.run(['chown', '-R', 'builder:', '/home/builder'], { cwd: '/' });
    assert.equal(r.status, 0, `chown: ${r.stderr}`);
  };
  for (const [name, text] of Object.entries(PROJECT)) await put(name, text);
  const ok = async (argv) => {
    const r = await run(argv);
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout;
  };

  const configured = await ok(['cmake', '-S', '.', '-B', 'b', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_INSTALL_PREFIX=/home/builder/out']);
  assert.match(configured, /^-- checks \[1\] \[\] \[1\] \[\] \[4\] \[1\] \[\] \[1\] \[\]$/m, `the compile, link and run checks tell what works from what doesn't: ${configured}`);
  assert.match(configured, /^-- platform WASI WASI=1 UNIX= Clang Clang$/m, `the platform is WASI, the compilers are Clang: ${configured}`);
  const built = await ok(['cmake', '--build', 'b', '--parallel', '2']);
  for (const target of ['greet', 'hello']) assert.equal(built.split(`Built target ${target}\n`).length, 2, `${target} is built and printed once: ${built}`);
  assert.equal(await ok(['b/hello', 'one two three']), 'hello from demo 1.2.3, 3 words, 1 arguments\n');
  assert.equal((await run(['b/hello', 'a', 'b'])).status, 7, "the program's exit status");
  assert.equal(await ok(['ar', 't', 'b/libgreet.a']), 'greet.c.obj\ncount.cpp.obj\n');

  await put('lib/greet.c', PROJECT['lib/greet.c'].replace('hello from', 'hi from'));
  const again = await ok(['cmake', '--build', 'b']);
  assert.match(again, /greet\.c\.obj/, again);
  assert.doesNotMatch(again, /count\.cpp\.obj|main\.c\.obj/, `only the changed file is compiled again: ${again}`);
  await ok(['cmake', '--install', 'b']);
  assert.equal(await ok(['/home/builder/out/bin/hello', 'x']), 'hi from demo 1.2.3, 1 words, 1 arguments\n');
  assert.equal(await ok(['ls', '/home/builder/out/bin', '/home/builder/out/include', '/home/builder/out/lib']), '/home/builder/out/bin:\nhello\n\n/home/builder/out/include:\ngreet.h\n\n/home/builder/out/lib:\nlibgreet.a\n');
  console.log(`c-project: PASS wasm-cmake ${version('wasm-cmake')} configures, builds, rebuilds and installs a C and C++ project with a static library as builder, and its program runs`);
} finally {
  if (kernel) await Promise.race([kernel.terminate(), new Promise((done) => setTimeout(done, 5000))]);
  rmSync(work, { recursive: true, force: true });
}
process.exit();
