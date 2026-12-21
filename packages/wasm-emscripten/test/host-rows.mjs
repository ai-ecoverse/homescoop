import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { emHost, link, nmGlobals, root, sh } from './em-host.mjs';

const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'old', 'negative'].includes(expect)) {
  console.error('usage: host-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|old|negative] [--only <row,…>]');
  process.exit(2);
}

const FIVE = ['clock_nanosleep', 'flock', 'setgroups', 'posix_spawn', 'execve'];
const OBJS = ['slicc_spawn.o', 'slicc_exec.o', 'slicc_signals.o', 'slicc_select.o', 'slicc_libc_gaps.o', 'slicc_jobs.o'];
const reserved = (s) => /^_[_A-Z]/.test(s);

const OWN5 = `#define _GNU_SOURCE
#include <errno.h>
#include <grp.h>
#include <spawn.h>
#include <stdio.h>
#include <sys/file.h>
#include <time.h>
#include <unistd.h>
extern char **environ;
static int own_execve;
#ifdef OWN_clock_nanosleep
int clock_nanosleep(clockid_t c, int f, const struct timespec *r, struct timespec *m) { (void)c; (void)f; (void)r; (void)m; return 77; }
#endif
#ifdef OWN_flock
int flock(int fd, int op) { (void)fd; (void)op; return 77; }
#endif
#ifdef OWN_setgroups
int setgroups(size_t n, const gid_t *g) { (void)n; (void)g; return 77; }
#endif
#ifdef OWN_posix_spawn
int posix_spawn(pid_t *restrict p, const char *restrict path, const posix_spawn_file_actions_t *fa, const posix_spawnattr_t *restrict at, char *const av[restrict], char *const ev[restrict]) { (void)p; (void)path; (void)fa; (void)at; (void)av; (void)ev; return 77; }
#endif
#ifdef OWN_execve
int execve(const char *p, char *const a[], char *const e[]) { (void)p; (void)a; (void)e; own_execve = 1; errno = E2BIG; return -1; }
#endif
static void row(const char *name, const char *who) { printf("%s %s\\n", name, who); fflush(stdout); }
int main(int argc, char **argv) {
  (void)argv;
  if (argc > 99) {
    FILE *p = popen("true", "r");
    if (p) pclose(p);
  }
  struct timespec req = {0, 1000}, rem = {9, 9};
  int c = clock_nanosleep(CLOCK_REALTIME, 0, &req, &rem);
  row("clock_nanosleep", c == 77 ? "own" : rem.tv_sec == 0 ? "slicc" : "libc");
  errno = 0;
  int f = flock(0, LOCK_EX | LOCK_NB);
  row("flock", f == 77 ? "own" : f == -1 && errno == EWOULDBLOCK ? "slicc" : "libc");
  gid_t want[2] = {5, 6}, got[4] = {0, 0, 0, 0};
  int s = setgroups(2, want);
  int n = s == 77 ? -1 : getgroups(4, got);
  row("setgroups", s == 77 ? "own" : s == 0 && n == 2 && got[0] == 5 && got[1] == 6 ? "slicc" : "libc");
  pid_t pid = 0;
  char *sargv[] = {"spawned", "x", NULL};
  int ps = posix_spawn(&pid, "/bin/spawned", NULL, NULL, sargv, environ);
  row("posix_spawn", ps == 77 ? "own" : ps == 0 && pid == 4242 ? "slicc" : "libc");
  char *eargv[] = {"execed", "y", NULL};
  execvp("execed", eargv);
  row("execve", own_execve ? "own" : "libc");
  return 0;
}
`;

const KERNEL_JS = `const sliccCred = { ruid: 0, euid: 0, suid: 0, rgid: 0, egid: 0, sgid: 0, groups: [] };
Module['sliccKernel'] = {
  cred: () => ({ ...sliccCred, groups: [...sliccCred.groups] }),
  setcred: (change) => { Object.assign(sliccCred, change); return 0; },
  spawn: (file, argv) => (argv[0] === 'spawned' ? 4242 : -44),
  execve: (file, argv) => { console.log('execve slicc'); return argv[0] === 'execed' ? 7 << 8 : 1 << 8; },
};
Module['instantiateWasm'] = (info, done) => {
  info.env.__syscall_flock = () => -6;
  const path = require('path');
  const bytes = require('fs').readFileSync(path.join(__dirname, path.basename(__filename, '.js') + '.wasm'));
  WebAssembly.instantiate(bytes, info).then((r) => done(r.instance, r.module));
  return {};
};
`;

const CN_ON_NS = `#include <errno.h>
#include <stdio.h>
#include <time.h>
static int calls;
int clock_nanosleep(clockid_t c, int f, const struct timespec *r, struct timespec *m) { (void)c; (void)f; calls++; return nanosleep(r, m) ? errno : 0; }
int main(void) {
  struct timespec req = {0, 1000}, rem = {9, 9};
  int n = nanosleep(&req, &rem);
  printf("nanosleep %d rem %ld calls %d\\n", n, (long)rem.tv_sec, calls);
  rem.tv_sec = 9;
  int c = clock_nanosleep(CLOCK_MONOTONIC, 0, &req, &rem);
  printf("clock_nanosleep %d rem %ld calls %d\\n", c, (long)rem.tv_sec, calls);
  return 0;
}
`;

const GETPW = `#include <grp.h>
#include <pwd.h>
#include <stdio.h>
int main(void) {
  struct passwd *a = getpwnam("alice");
  if (a) printf("getpwnam alice %u %u %s %s\\n", (unsigned)a->pw_uid, (unsigned)a->pw_gid, a->pw_dir, a->pw_shell);
  else printf("getpwnam alice (null)\\n");
  struct passwd *r = getpwuid(0);
  printf("getpwuid 0 %s\\n", r ? r->pw_name : "(null)");
  printf("getpwnam nobody-here %s\\n", getpwnam("nobody-here") ? "found" : "(null)");
  struct group *g = getgrnam("staff");
  if (g) printf("getgrnam staff %u %s\\n", (unsigned)g->gr_gid, g->gr_mem[0] ? g->gr_mem[0] : "-");
  else printf("getgrnam staff (null)\\n");
  return 0;
}
`;

const ETC_JS = `Module['preRun'] = [].concat(Module['preRun'] || [], () => {
  try { FS.mkdir('/etc'); } catch (e) {}
  FS.writeFile('/etc/passwd', 'root:x:0:0:root:/root:/bin/sh\\nalice:x:1000:1000:Alice:/home/alice:/bin/bash\\n');
  FS.writeFile('/etc/group', 'root:x:0:\\nstaff:x:50:alice\\n');
});
`;

const PIPE = `#include <stdio.h>
#include <unistd.h>
int main(void) {
  int p[2];
  char b[8];
  if (pipe(p)) return 1;
  if (write(p[1], "hi", 2) != 2) return 1;
  close(p[1]);
  ssize_t a = read(p[0], b, sizeof b);
  ssize_t c = read(p[0], b, sizeof b);
  printf("read %zd %zd\\n", a, c);
  return 0;
}
`;

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-host-rows-'));
let code = 1;
try {
  const host = emHost(spec, work);
  const { em, manifest, run } = host;
  console.log(`== ${manifest.name}@${manifest.version} with its pinned emscripten-cache ${host.pin} (${host.cacheSpec}) read-only, expect ${expect}`);
  writeFileSync(join(run, 'own5.c'), OWN5);
  writeFileSync(join(run, 'kernel.js'), KERNEL_JS);
  writeFileSync(join(run, 'cn-on-ns.c'), CN_ON_NS);
  writeFileSync(join(run, 'getpw.c'), GETPW);
  writeFileSync(join(run, 'etc.js'), ETC_JS);
  writeFileSync(join(run, 'pipe.c'), PIPE);
  writeFileSync(join(run, 'hello.c'), '#include <stdio.h>\nint main(void) { puts("hello"); return 0; }\n');
  writeFileSync(join(run, 'package.json'), '{"type":"commonjs"}\n');

  const want5 = (who) => `${FIVE.map((s) => (s === 'execve' && who(s) === 'slicc' ? 'execve slicc' : `${s} ${who(s)}`)).join('\n')}\n`;
  const status5 = (who) => (who('execve') === 'slicc' ? 7 : 0);
  const own5 = (what, out, flags, env = {}) => {
    link(host, what, [...flags, '--pre-js', 'kernel.js', 'own5.c', '-o', `${out}.js`], { env });
    return host.node([`${out}.js`]);
  };
  const expect5 = (what, r, who) => {
    assert.equal(r.stdout, want5(who), `${what}: ${r.stderr.split('\n').slice(-4).join(' | ')}`);
    assert.equal(r.status, status5(who), `${what}: exit ${r.status}`);
  };

  const intersection = () => {
    const libdir = join(host.cachePkg, 'sysroot/lib/wasm32-emscripten');
    const libs = ['libc.a', 'libstubs.a'].map((l) => join(libdir, l));
    const libcAll = new Set(nmGlobals(host, libs).filter((s) => !reserved(s)));
    const libcStrong = new Set(nmGlobals(host, libs, { weak: false }).filter((s) => !reserved(s)));
    const out = {};
    for (const dir of ['lib/slicc', 'lib/slicc/linkable']) {
      const files = OBJS.map((o) => join(em, dir, o)).filter((f) => existsSync(f));
      const all = nmGlobals(host, files).filter((s) => !reserved(s));
      const strong = new Set(nmGlobals(host, files, { weak: false }).filter((s) => !reserved(s)));
      out[dir] = {
        clash: all.filter((s) => strong.has(s) && libcAll.has(s)),
        weakOverStrong: all.filter((s) => !strong.has(s) && libcStrong.has(s)),
        weak: all.filter((s) => !strong.has(s) && libcAll.has(s)),
      };
    }
    return out;
  };

  const rows = {
    'derived LIBC_OWN': () => {
      const x = intersection();
      for (const [dir, r] of Object.entries(x)) {
        assert.deepEqual(r.clash, [], `${dir}: the always-linked objects strongly define libc.a/libstubs.a's ${r.clash.join(', ')}, so a program that defines one gets duplicate symbol (homescoop#1743)`);
        assert.deepEqual(r.weakOverStrong, [], `${dir}: the objects define ${r.weakOverStrong.join(', ')} weak, but libc.a/libstubs.a define them strong, which replaces slicc's whenever that member is pulled`);
      }
      return `the six always-linked objects and lib/slicc/linkable strongly define none of the non-reserved libc.a/libstubs.a globals; they define ${x['lib/slicc'].weak.join(', ')} weak, which libc.a/libstubs.a define only weak`;
    },
    'own: none': () => {
      expect5('default link, no own definition', own5('default link', 'own-none', []), () => 'slicc');
      return 'a default link that pulls emscripten_libc_stubs.o (popen) gets slicc\'s clock_nanosleep, flock, setgroups and posix_spawn, and execvp reaches slicc\'s execve (exit 7 from the stand-in kernel)';
    },
    'own: SLICC_EMCC_PLAIN': () => {
      expect5('SLICC_EMCC_PLAIN=1 link', own5('SLICC_EMCC_PLAIN=1 link', 'own-plain', ['-sFORCE_FILESYSTEM=1'], { SLICC_EMCC_PLAIN: '1' }), () => 'libc');
      return 'without the slicc defaults the same program prints libc for all five, so each row tells the versions apart';
    },
    ...Object.fromEntries(FIVE.map((s) => [`own: ${s}`, () => {
      expect5(`own ${s}`, own5(`a program that defines its own ${s}`, `own-${s}`, [`-DOWN_${s}`]), (x) => (x === s ? 'own' : 'slicc'));
      return `a program that defines its own ${s} links with the default link and runs its own; the other four stay slicc's`;
    }])),
    'own: -sMAIN_MODULE=1': () => {
      expect5('-sMAIN_MODULE=1', own5('-sMAIN_MODULE=1', 'own-main', ['-sMAIN_MODULE=1']), (x) => (x === 'clock_nanosleep' ? 'libc' : 'slicc'));
      expect5('-sMAIN_MODULE=1 with its own execve and flock', own5('-sMAIN_MODULE=1 own execve and flock', 'own-main-own', ['-sMAIN_MODULE=1', '-DOWN_execve', '-DOWN_flock']), (x) => (x === 'execve' || x === 'flock' ? 'own' : x === 'clock_nanosleep' ? 'libc' : 'slicc'));
      return '-sMAIN_MODULE=1 keeps slicc\'s flock, setgroups, posix_spawn and execve (lib/slicc/linkable), takes libc\'s clock_nanosleep as it takes libc\'s nanosleep, and a program\'s own execve and flock win there too';
    },
    'own: clock_nanosleep on nanosleep': (env = {}) => {
      link(host, 'clock_nanosleep on top of nanosleep', ['cn-on-ns.c', '-o', 'cn-on-ns.js'], { env });
      const r = host.node(['cn-on-ns.js']);
      assert.equal(r.status, 0, `a program whose own clock_nanosleep calls nanosleep: exit ${r.status}, ${r.stderr.split('\n').filter(Boolean).slice(0, 3).join(' | ')}`);
      assert.equal(r.stdout, 'nanosleep 0 rem 0 calls 0\nclock_nanosleep 0 rem 0 calls 1\n', 'the shim\'s nanosleep keeps calling its own clock_nanosleep');
      return 'a program whose own clock_nanosleep calls nanosleep links and runs: slicc\'s nanosleep never calls the program\'s clock_nanosleep, so there is no recursion';
    },
    '0003': () => {
      const r = spawnSync('python3', ['-I', '-c', [
        'import os, runpy, sys',
        "sys.modules['_ctypes'] = None",
        'sys.path.insert(0, os.getcwd())',
        'import tools.colored_logger as c, tools.file_packager as f',
        "assert c.ctypes is None and f.ctypes is None, 'ctypes imported'",
        'c.enable()',
        "sys.argv = ['emcc.py', '--version']",
        "runpy.run_path('emcc.py', run_name='__main__')",
      ].join('\n')], { cwd: em, env: host.env, encoding: 'utf8' });
      assert.equal(r.status, 0, `0003: with _ctypes blocked, importing tools.colored_logger and tools.file_packager or emcc --version fails: ${r.stderr.trim().split('\n').slice(-2).join(' | ')}`);
      assert.match(r.stdout, /^emcc \(Emscripten gcc\/clang-like replacement/, r.stdout);
      return 'with _ctypes blocked (wasix-python has none), tools.colored_logger and tools.file_packager import with ctypes None and emcc --version runs';
    },
    '0004': () => {
      const r = spawnSync('python3', ['-I', '-c', [
        'import os, sys',
        'sys.path.insert(0, os.getcwd())',
        'from tools import utils',
        'os.putenv = lambda k, v: None',
        "os.environ['SLICC_EXECVPE_PROBE'] = 'kept'",
        "utils.exec(['sh', '-c', 'echo probe=${SLICC_EXECVPE_PROBE:-unset}'])",
      ].join('\n')], { cwd: em, env: host.env, encoding: 'utf8' });
      assert.equal(r.stdout, 'probe=kept\n', `0004: tools/utils.py exec() drops an os.environ update the C environ never saw: ${r.stdout}${r.stderr}`);
      return 'tools/utils.py exec() passes os.environ, so an update that never reached the C environ (wasix-python\'s case, os.putenv a no-op here) reaches the program';
    },
    '0006': (cc = host.emcc) => {
      const l = cc(['-sFORCE_FILESYSTEM=1', '--pre-js', 'etc.js', 'getpw.c', '-o', 'getpw.js']);
      assert.equal(l.status, 0, `getpw.c: ${l.stderr.slice(-600)}`);
      const r = host.node(['getpw.js']);
      assert.equal(r.stdout, 'getpwnam alice 1000 1000 /home/alice /bin/bash\ngetpwuid 0 root\ngetpwnam nobody-here (null)\ngetgrnam staff 50 alice\n', `0006: getpw*/getgr* do not read /etc/passwd and /etc/group: ${r.stdout}${r.stderr}`);
      return 'getpwnam, getpwuid and getgrnam read /etc/passwd and /etc/group written into the program\'s file system (musl passwd/ in the pinned libc.a)';
    },
    '0008': () => {
      const bin = join(run, 'fake-bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, 'cmake'), '#!/bin/sh\nprintf "%s\\n" "$@"\n');
      writeFileSync(join(bin, 'make'), '#!/bin/sh\nexit 0\n');
      chmodSync(join(bin, 'cmake'), 0o755);
      chmodSync(join(bin, 'make'), 0o755);
      const emcmake = (extra, env = {}) => {
        const e = { ...host.env, PATH: `${bin}:${host.env.PATH}`, ...env };
        for (const v of ['CMAKE_MAKE_PROGRAM', 'CMAKE_GENERATOR']) if (!env[v]) delete e[v];
        const r = spawnSync('python3', [join(em, 'emcmake.py'), 'cmake', '-S', '.', '-B', 'build', ...extra], { cwd: run, env: e, encoding: 'utf8' });
        assert.equal(r.status, 0, `emcmake: ${r.stderr}`);
        return r.stdout.split('\n').filter((l) => l.startsWith('-DCMAKE_MAKE_PROGRAM'));
      };
      const make = [`-DCMAKE_MAKE_PROGRAM=${bin}/make`];
      for (const [what, extra, env, want] of [
        ['no -G', [], {}, make],
        ['-G "Unix Makefiles"', ['-G', 'Unix Makefiles'], {}, make],
        ['CMAKE_GENERATOR="Unix Makefiles"', [], { CMAKE_GENERATOR: 'Unix Makefiles' }, make],
        ['-G Ninja', ['-G', 'Ninja'], {}, []],
        ['-GNinja', ['-GNinja'], {}, []],
        ['-G "Ninja Multi-Config"', ['-G', 'Ninja Multi-Config'], {}, []],
        ['CMAKE_GENERATOR=Ninja', [], { CMAKE_GENERATOR: 'Ninja' }, []],
        ['CMAKE_MAKE_PROGRAM=/opt/make in the environment', [], { CMAKE_MAKE_PROGRAM: '/opt/make' }, []],
        ['the caller\'s -DCMAKE_MAKE_PROGRAM=/x/make', ['-DCMAKE_MAKE_PROGRAM=/x/make'], {}, ['-DCMAKE_MAKE_PROGRAM=/x/make']],
        ['the caller\'s -DCMAKE_MAKE_PROGRAM=/x/make with -G "Unix Makefiles"', ['-G', 'Unix Makefiles', '-DCMAKE_MAKE_PROGRAM=/x/make'], {}, ['-DCMAKE_MAKE_PROGRAM=/x/make']],
      ]) {
        assert.deepEqual(emcmake(extra, env), want, `0008/0020: emcmake cmake with ${what} passes ${want.length ? want[0] : 'no -DCMAKE_MAKE_PROGRAM'}`);
      }
      let e2e = 'host cmake or ninja not on PATH: no end-to-end configure';
      const which = (n) => spawnSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' }).stdout.trim();
      if (which('cmake') && which('ninja')) {
        const proj = join(run, 'ninja-proj');
        mkdirSync(proj, { recursive: true });
        writeFileSync(join(proj, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.10)\nproject(p C)\nadd_executable(p p.c)\n');
        writeFileSync(join(proj, 'p.c'), 'int main(void) { return 0; }\n');
        const e = { ...host.env, PATH: `${dirname(which('ninja'))}:${bin.replace('fake-bin', 'make-bin')}:${host.env.PATH}` };
        mkdirSync(bin.replace('fake-bin', 'make-bin'), { recursive: true });
        writeFileSync(join(bin.replace('fake-bin', 'make-bin'), 'make'), '#!/bin/sh\nexit 2\n');
        chmodSync(join(bin.replace('fake-bin', 'make-bin'), 'make'), 0o755);
        for (const v of ['CMAKE_MAKE_PROGRAM', 'CMAKE_GENERATOR']) delete e[v];
        const r = spawnSync('python3', [join(em, 'emcmake.py'), which('cmake'), '-G', 'Ninja', '-S', proj, '-B', join(proj, 'build')], { cwd: proj, env: e, encoding: 'utf8' });
        assert.equal(r.status, 0, `0008/0020: emcmake cmake -G Ninja does not configure a trivial project with make on PATH: ${`${r.stdout}${r.stderr}`.split('\n').filter((l) => /error|Error|make/i.test(l)).slice(0, 4).join(' | ')}`);
        e2e = `emcmake ${which('cmake')} -G Ninja configures a trivial C project with make on PATH`;
      }
      return `emcmake cmake adds -DCMAKE_MAKE_PROGRAM=<make on PATH> with no -G, -G "Unix Makefiles" and CMAKE_GENERATOR="Unix Makefiles"; none with -G Ninja, -GNinja, -G "Ninja Multi-Config", CMAKE_GENERATOR=Ninja or CMAKE_MAKE_PROGRAM in the environment; the caller's own -DCMAKE_MAKE_PROGRAM stays the only one; ${e2e}`;
    },
    '0009': () => {
      link(host, 'pipe.c', ['pipe.c', '-o', 'pipe.js']);
      const r = host.node(['pipe.js']);
      assert.equal(r.stdout, 'read 2 0\n', `0009: a drained pipe with every writer closed does not read as end of file: ${r.stdout}${r.stderr}`);
      return 'pipe(), write 2, close the write end: read gives 2, then 0 (end of file), not -1 (EAGAIN)';
    },
    '0010': () => {
      const { cache } = host;
      mkdirSync(join(cache, 'symbol_lists'), { recursive: true });
      writeFileSync(join(cache, 'symbol_lists', 'planted'), 'x');
      const clear = host.emcc(['--clear-cache']);
      assert.equal(clear.status, 0, `0010: emcc --clear-cache fails with a symlinked sysroot: ${clear.stderr.trim().split('\n').slice(-1)[0]}`);
      const link0 = lstatSync(join(cache, 'sysroot'), { throwIfNoEntry: false });
      assert.ok(link0?.isSymbolicLink(), `0010: emcc --clear-cache removed the sysroot symlink into emscripten-cache: ${readdirSync(cache).join(', ')}`);
      assert.equal(readlinkSync(join(cache, 'sysroot')), join(host.cachePkg, 'sysroot'));
      assert.ok(existsSync(join(cache, 'sysroot_install.stamp')), '0010: emcc --clear-cache removed sysroot_install.stamp');
      assert.ok(!existsSync(join(cache, 'symbol_lists', 'planted')), 'emcc --clear-cache left the rest of the cache');
      rmSync(join(cache, 'sysroot_install.stamp'));
      const c = host.emcc(['-c', 'hello.c', '-o', 'hello.o']);
      assert.notEqual(c.status, 0, '0010: without the stamp emcc -c went on through the package symlink');
      assert.match(c.stderr, /sysroot_install\.stamp missing while sysroot is a package symlink/, `0010: ${c.stderr.split('\n').slice(-3).join(' | ')}`);
      sh('sh', [join(em, 'bin/em-ensure-cache')], { env: host.env });
      return 'emcc --clear-cache keeps the sysroot symlink into emscripten-cache and sysroot_install.stamp and empties the rest; without the stamp emcc refuses to install headers through the symlink';
    },
    '0013': () => {
      const r = spawnSync('python3', ['-I', '-c', [
        'import json, os, sys',
        'sys.path.insert(0, os.getcwd())',
        'from tools import system_libs',
        'walk = os.walk',
        'def backwards(top, *a, **k):',
        '  for d, dirs, files in walk(top, *a, **k):',
        '    dirs.reverse()',
        '    files.reverse()',
        '    yield d, dirs, files',
        'lib = system_libs.libc.get_default_variation()',
        'first = lib.get_files()',
        'os.walk = backwards',
        'second = lib.get_files()',
        "musl = [f for f in first if '/libc/musl/src/' in f]",
        "print(json.dumps({'same': first == second, 'n': len(first), 'exit': musl.index(next(f for f in musl if f.endswith('/exit/_Exit.c'))), 'unistd': musl.index(next(f for f in musl if f.endswith('/unistd/_exit.c')))}))",
      ].join('\n')], { cwd: em, env: host.env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const j = JSON.parse(r.stdout);
      assert.ok(j.same, `0013: libc.get_files() follows the file system's walk order (${j.n} files differ in order when os.walk lists them backwards)`);
      assert.ok(j.exit < j.unistd, '0013: exit/_Exit.c does not come before unistd/_exit.c');
      return `the shipped tools/system_libs.py's libc.get_files() returns its ${j.n} files in the same order when os.walk lists directories and files backwards, exit/_Exit.c before unistd/_exit.c`;
    },
  };

  const pass = (id, f) => {
    const detail = f();
    console.log(`   ok ${id}: ${detail}`);
  };
  const fails = (id, f, re) => {
    let err;
    try {
      f();
    } catch (e) {
      err = e;
    }
    assert.ok(err, `${id}: the row passes on the broken build, so it no longer tests it`);
    const msg = `${err.message}${typeof err.actual === 'string' ? `\n${err.actual}` : ''}${err.stderr ? `\n${err.stderr}` : ''}`;
    if (re) assert.match(msg, re, `${id} fails, but not as expected: ${msg.slice(0, 400)}`);
    console.log(`   negative ${id}: ${msg.split('\n').filter(Boolean).join(' | ').slice(0, 400)}`);
  };
  const patchFile = (id) => {
    for (const d of ['patches', 'package-patches']) {
      const dir = join(root, 'packages/wasm-emscripten', d);
      const f = readdirSync(dir).find((p) => p.startsWith(`${id}-`));
      if (f) return join(dir, f);
    }
    throw new Error(`no patch ${id}`);
  };
  const reverse = (ids, f) => {
    const files = ids.map(patchFile);
    for (const file of files) sh('patch', ['-R', '-p1', '--batch', '--no-backup-if-mismatch', '-s', '-d', em, '-i', file]);
    try {
      f();
    } finally {
      for (const file of [...files].reverse()) sh('patch', ['-p1', '--batch', '--no-backup-if-mismatch', '-s', '-d', em, '-i', file]);
      rmSync(join(host.cache, 'js_output'), { recursive: true, force: true });
      rmSync(join(host.cache, 'symbol_lists'), { recursive: true, force: true });
      sh('sh', [join(em, 'bin/em-ensure-cache')], { env: host.env });
    }
  };

  if (expect === 'current') {
    const only = arg('--only')?.split(',');
    for (const [id, f] of Object.entries(rows).filter(([id]) => !only || only.includes(id))) pass(id, f);
    console.log(`PASS ${manifest.name}@${manifest.version}: a program's own clock_nanosleep, flock, setgroups, execve and posix_spawn win, the rest stay slicc's (default link, -sMAIN_MODULE=1, emscripten_libc_stubs.o pulled), and patches 0003, 0004, 0006, 0008, 0009, 0010 and 0013 behave on the host`);
  } else if (expect === 'old') {
    const x = intersection();
    assert.deepEqual(x['lib/slicc'].clash, [...FIVE].sort(), `the derived LIBC_OWN of ${manifest.version}`);
    console.log(`   derived LIBC_OWN (always-linked strong ∩ libc.a/libstubs.a): ${x['lib/slicc'].clash.join(', ')}`);
    for (const s of FIVE) {
      const r = host.emcc([`-DOWN_${s}`, '--pre-js', 'kernel.js', 'own5.c', '-o', `old-${s}.js`]);
      assert.notEqual(r.status, 0, `a program defining its own ${s} links with ${manifest.version}; this row no longer tests homescoop#1743`);
      assert.match(r.stderr, new RegExp(`duplicate symbol: ${s}\\n`), `own ${s} fails, but not with duplicate symbol: ${r.stderr.slice(-400)}`);
      console.log(`   own ${s}: ${r.stderr.split('\n').find((l) => /duplicate symbol/.test(l))}`);
    }
    let e8;
    try {
      rows['0008']();
    } catch (e) {
      e8 = e;
    }
    assert.match(e8?.message ?? 'passes', /with -G Ninja passes no -DCMAKE_MAKE_PROGRAM/, `emcmake -G Ninja on ${manifest.version}`);
    console.log(`   emcmake: ${e8.message.split('\n')[0]}`);
    const cn = host.emcc(['cn-on-ns.c', '-o', 'old-cn.js']);
    assert.match(cn.stderr, /duplicate symbol: clock_nanosleep\n/, 'clock_nanosleep on nanosleep links');
    console.log(`PASS negative: ${manifest.name}@${manifest.version}'s always-linked objects strongly define ${FIVE.join(', ')}, and a program defining any one of them gets duplicate symbol; emcmake cmake -G Ninja passes make as the make program`);
  } else {
    const variant = (name, build) => {
      const dir = join(work, name);
      cpSync(join(em, 'lib/slicc'), dir, { recursive: true });
      build(dir);
      return dir;
    };
    const cc = (argv) => link(host, 'variant', ['-O2', ...argv]);
    const shim = (f) => join(root, 'shims/slicc', f);
    const archive = variant('lib-archive-forwarders', (dir) => {
      cc(['-Dexecve=slicc_exec_execve', '-c', shim('slicc_exec.c'), '-o', join(dir, 'slicc_exec.o')]);
      cc(['-Dposix_spawn=slicc_spawn_posix_spawn', '-c', shim('slicc_spawn.c'), '-o', join(dir, 'slicc_spawn.o')]);
      cc(['-fPIC', '-Dexecve=slicc_linkable_execve', '-c', shim('slicc_exec.c'), '-o', join(dir, 'linkable/slicc_exec.o')]);
      cc(['-fPIC', '-Dposix_spawn=slicc_linkable_posix_spawn', '-c', shim('slicc_spawn.c'), '-o', join(dir, 'linkable/slicc_spawn.o')]);
      writeFileSync(join(dir, 'slicc_execve.c'), '#include <unistd.h>\nint slicc_exec_execve(const char *p, char *const a[], char *const e[]);\nint execve(const char *p, char *const a[], char *const e[]) { return slicc_exec_execve(p, a, e); }\n');
      writeFileSync(join(dir, 'slicc_posix_spawn.c'), '#include <spawn.h>\nint slicc_spawn_posix_spawn(pid_t *restrict p, const char *restrict path, const posix_spawn_file_actions_t *fa, const posix_spawnattr_t *restrict at, char *const av[restrict], char *const ev[restrict]);\nint posix_spawn(pid_t *restrict p, const char *restrict path, const posix_spawn_file_actions_t *fa, const posix_spawnattr_t *restrict at, char *const av[restrict], char *const ev[restrict]) { return slicc_spawn_posix_spawn(p, path, fa, at, av, ev); }\n');
      for (const m of ['slicc_execve', 'slicc_posix_spawn']) cc(['-c', join(dir, `${m}.c`), '-o', join(dir, `${m}.o`)]);
      sh('python3', [join(em, 'emar.py'), 'rsD', join(dir, 'libslicc_libc_gaps.a'), join(dir, 'slicc_execve.o'), join(dir, 'slicc_posix_spawn.o')], { cwd: dir, env: host.env });
    });
    fails('own: none, execve and posix_spawn as plain archive forwarders', () => expect5('archive forwarders', own5('archive forwarders', 'neg-archive', [], { SLICC_EM_LIBDIR: archive }), () => 'slicc'), /execve libc/);
    fails('own: -sMAIN_MODULE=1, execve and posix_spawn as plain archive forwarders', () => expect5('archive forwarders, -sMAIN_MODULE=1', own5('archive forwarders, -sMAIN_MODULE=1', 'neg-archive-main', ['-sMAIN_MODULE=1'], { SLICC_EM_LIBDIR: archive }), (x) => (x === 'clock_nanosleep' ? 'libc' : 'slicc')), /posix_spawn libc\n[^]*execve libc/);
    const weakCn = variant('lib-weak-clock_nanosleep', (dir) => {
      writeFileSync(join(dir, 'weak.h'), '#pragma weak clock_nanosleep\n#pragma weak flock\n#pragma weak setgroups\n');
      const renames = ['nanosleep', 'setuid', 'setgid', 'seteuid', 'setegid', 'setreuid', 'setregid', 'setresuid', 'setresgid'].map((s) => `-D${s}=slicc_libc_gaps_${s}`);
      cc([...renames, '-include', join(dir, 'weak.h'), '-c', shim('slicc_libc_gaps.c'), '-o', join(dir, 'slicc_libc_gaps.o')]);
    });
    fails('own: clock_nanosleep on nanosleep, clock_nanosleep weak but not renamed', () => rows['own: clock_nanosleep on nanosleep']({ SLICC_EM_LIBDIR: weakCn }), /exit (?!0,)/);
    for (const [id, patches, re] of [['0010', ['0010'], /0010/], ['0003', ['0003'], /ImportError|_ctypes/], ['0004', ['0004'], /probe=unset/], ['0008', ['0020'], /with -G Ninja passes no/], ['0008', ['0020', '0008'], /with no -G passes -DCMAKE_MAKE_PROGRAM/], ['0009', ['0009'], /read 2 -1/], ['0013', ['0013'], /walk order/]]) {
      reverse(patches, () => fails(`${id}, patch ${patches.join(' and ')} reversed`, rows[id], re));
    }
    fails('0006, emsdk 6.0.9\'s own emscripten and its cache (no 0006)', () => {
      const up = join(dirname(host.tree.EMSDK_RELEASE_LLVM), 'emscripten');
      const cfg = join(work, 'upstream-config.py');
      writeFileSync(cfg, `LLVM_ROOT = ${JSON.stringify(host.tree.EMSDK_RELEASE_LLVM)}\nBINARYEN_ROOT = ${JSON.stringify(dirname(host.tree.EMSDK_RELEASE_LLVM))}\nNODE_JS = ${JSON.stringify(process.execPath)}\nCACHE = ${JSON.stringify(join(up, 'cache'))}\n`);
      const env = { ...host.env, EM_CONFIG: cfg, EM_CACHE: join(up, 'cache') };
      rows['0006']((argv) => spawnSync('python3', [join(up, 'emcc.py'), ...argv], { cwd: run, env, encoding: 'utf8', maxBuffer: 1 << 26 }));
    }, /getpwnam alice \(null\)/);
    console.log(`PASS negative: each row fails on its deliberately broken build`);
  }
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr.slice(-2000)}` : ''}`);
} finally {
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
