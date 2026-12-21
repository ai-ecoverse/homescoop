import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { emHost, link, root, sh } from './em-host.mjs';

const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'negative'].includes(expect)) {
  console.error('usage: kernel-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|negative] [--kernel <npm spec>]');
  process.exit(2);
}
const meta = JSON.parse(readFileSync(join(root, 'packages/wasm-emscripten/cert/meta.json'), 'utf8'));
const kernelSpec = arg('--kernel') ?? meta.kernel;
const KEYS = ['FOO', 'USER', 'LOGNAME', 'HOME', 'PATH', 'PWD'];

const ENVI = `#include <stdio.h>
#include <stdlib.h>
static const char *keys[] = {${KEYS.map((k) => `"${k}"`).join(', ')}};
int main(void) {
  for (unsigned i = 0; i < sizeof keys / sizeof *keys; i++) {
    const char *v = getenv(keys[i]);
    printf("%s=%s\\n", keys[i], v ? v : "(unset)");
  }
  return 0;
}
`;

const SYMLOOP = `#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
static char base[PATH_MAX], target[PATH_MAX];
static const char *verdict(int err) { return err == 0 ? "ok" : err == ELOOP ? "ELOOP" : "other"; }
static int chain(const char *name, int follows, int relative) {
  char dir[PATH_MAX], from[PATH_MAX], to[PATH_MAX];
  snprintf(dir, sizeof dir, "%s/%s", base, name);
  if (mkdir(dir, 0755) != 0) return -1;
  for (int i = 0; i < follows - 1; i++) {
    snprintf(from, sizeof from, "%s/l%d", dir, i);
    if (relative) snprintf(to, sizeof to, "l%d", i + 1);
    else snprintf(to, sizeof to, "%s/l%d", dir, i + 1);
    if (symlink(to, from) != 0) return -1;
  }
  snprintf(from, sizeof from, "%s/l%d", dir, follows - 1);
  return symlink(target, from);
}
static void row(const char *name, const char *path) {
  struct stat st;
  char buf[PATH_MAX];
  int fd = open(path, O_RDONLY);
  int eo = fd < 0 ? errno : 0;
  if (fd >= 0) close(fd);
  int es = stat(path, &st) == 0 ? 0 : errno;
  char *r = realpath(path, buf);
  int er = r ? (strcmp(r, target) == 0 ? 0 : -1) : errno;
  printf("%s open %s stat %s realpath %s\\n", name, verdict(eo), verdict(es), verdict(er));
}
int main(int argc, char **argv) {
  if (argc < 2 || !realpath(argv[1], base)) return 2;
  snprintf(target, sizeof target, "%s/target", base);
  int fd = open(target, O_WRONLY | O_CREAT, 0644);
  if (fd < 0) return 3;
  close(fd);
  if (chain("a40", 40, 0) || chain("a41", 41, 0) || chain("r40", 40, 1) || chain("r41", 41, 1)) return 4;
  if (chdir(base) != 0) return 5;
  char p[PATH_MAX];
  snprintf(p, sizeof p, "%s/a40/l0", base);
  row("abs40", p);
  snprintf(p, sizeof p, "%s/a41/l0", base);
  row("abs41", p);
  row("rel40", "r40/l0");
  row("rel41", "r41/l0");
  return 0;
}
`;

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-kernel-rows-'));
let k;
let code = 1;
try {
  const host = emHost(spec, work);
  const { em, manifest, run } = host;
  writeFileSync(join(run, 'envi.c'), ENVI);
  writeFileSync(join(run, 'symloop.c'), SYMLOOP);
  writeFileSync(join(run, 'hello.c'), '#include <stdio.h>\nint main(void) { puts("hello"); return 0; }\n');
  const build = (name, out, extra = [], env = {}) => link(host, `${name}.c`, ['-O2', ...extra, `${name}.c`, '-o', `${out}.js`], { env });
  const variants = {};
  build('envi', 'envi');
  build('symloop', 'symloop');
  build('hello', 'hello');
  if (expect === 'negative') {
    const noEnv = join(work, 'lib-no-slicc-env');
    cpSync(join(em, 'lib/slicc'), noEnv, { recursive: true });
    rmSync(join(noEnv, 'slicc-env.js'));
    build('envi', 'envi-no-slicc-env', [], { SLICC_EM_LIBDIR: noEnv });
    const noRp = join(work, 'lib-no-realpath');
    cpSync(join(em, 'lib/slicc'), noRp, { recursive: true });
    rmSync(join(noRp, 'libslicc_realpath.a'));
    build('symloop', 'symloop-no-realpath', [], { SLICC_EM_LIBDIR: noRp });
    const p14 = join(root, 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch');
    sh('patch', ['-R', '-p1', '--batch', '--no-backup-if-mismatch', '-s', '-d', em, '-i', p14]);
    rmSync(join(host.cache, 'js_output'), { recursive: true, force: true });
    build('symloop', 'symloop-no-0014');
    sh('patch', ['-p1', '--batch', '--no-backup-if-mismatch', '-s', '-d', em, '-i', p14]);
    Object.assign(variants, { noEnv: { envi: 'envi-no-slicc-env' }, noRp: { symloop: 'symloop-no-realpath' }, no14: { symloop: 'symloop-no-0014' } });
  }
  console.log(`== ${manifest.name}@${manifest.version}: envi.c, symloop.c and hello.c linked -O2 on the host with the package's emcc and default link, against its pinned emscripten-cache ${host.pin}; run on ${kernelSpec} (Node entry, users enforce), expect ${expect}`);

  const nmRoot = join(work, 'nm');
  mkdirSync(nmRoot, { recursive: true });
  sh('npm', ['install', '--prefix', nmRoot, '--no-fund', '--no-audit', '--silent', kernelSpec, ...meta.needsInstall.filter((n) => /wasm-(bash|coreutils)@/.test(n))], { stdio: ['ignore', 'pipe', 'inherit'] });
  const nm = join(nmRoot, 'node_modules');
  const kroot = join(nm, '@ai-ecoverse/slicc-kernel');
  const kver = JSON.parse(readFileSync(join(kroot, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(kroot, 'dist/node.js')).href);
  k = await createNodeKernel({ users: 'enforce' });
  const copyTree = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copyTree(p, `${dest}/${e}`);
      else await k.writeFile(`${dest}/${e}`, readFileSync(p));
    }
  };
  for (const n of ['wasm-bash', 'wasm-coreutils']) await copyTree(join(nm, '@ai-ecoverse', n), `/node_modules/@ai-ecoverse/${n}`);
  const outs = [...new Set(Object.values(variants).flatMap((v) => Object.values(v)).concat(['envi', 'symloop', 'hello']))];
  const commands = Object.fromEntries(outs.map((o) => [o, { glue: `bin/${o}`, wasm: `bin/${o}.wasm` }]));
  for (const o of outs) {
    await k.writeFile(`/node_modules/emcc-probe/bin/${o}`, readFileSync(join(run, `${o}.js`)));
    await k.writeFile(`/node_modules/emcc-probe/bin/${o}.wasm`, readFileSync(join(run, `${o}.wasm`)));
  }
  await k.writeFile('/node_modules/emcc-probe/package.json', JSON.stringify({ name: 'emcc-probe', version: '1.0.0', slicc: { abi: 'emscripten', commands } }));
  const alice = await k.users.add({ name: 'alice' });
  const run1 = (argv, o = {}) => k.run(argv, { cwd: o.cwd ?? '/home/alice', env: o.env ?? { HOME: '/home/alice', USER: 'alice', LOGNAME: 'alice', PATH: '/usr/local/bin:/usr/bin:/bin', TMPDIR: '/tmp' }, ...(o.user && { user: o.user }) });
  let r;
  for (let i = 0; ; i++) {
    r = await run1(['envi'], { cwd: '/', env: {} });
    if (r.status === 0 || i >= 100) break;
    await new Promise((res) => setTimeout(res, 200));
  }
  assert.equal(r.status, 0, `envi is no command on ${kver}: rc=${r.status} ${r.stderr}`);
  const setup = await run1(['bash', '-c', [
    `install -d -o ${alice.uid} -g ${alice.gid} /home/alice/bin`,
    'cp /node_modules/emcc-probe/bin/hello /home/alice/bin/hello.js',
    'cp /node_modules/emcc-probe/bin/hello.wasm /home/alice/bin/hello.wasm',
    `chown ${alice.uid}:${alice.gid} /home/alice/bin/hello.js /home/alice/bin/hello.wasm`,
    'chmod 755 /home/alice/bin/hello.js',
  ].join(' && ')], { cwd: '/' });
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);

  const lines = (s) => s.trim().split('\n');
  const checks = {
    envi: async (bin = 'envi') => {
      const a = await run1(['bash', '-c', `FOO=bar ${bin}`], { user: 'alice' });
      assert.equal(a.status, 0, `FOO=bar ${bin}: rc=${a.status} ${a.stderr}`);
      const got = Object.fromEntries(lines(a.stdout).map((l) => l.split(/=(.*)/s).slice(0, 2)));
      assert.equal(got.FOO, 'bar', `FOO=bar ${bin} as alice: ${a.stdout}`);
      assert.equal(got.USER, 'alice', `FOO=bar ${bin} as alice: ${a.stdout}`);
      assert.equal(got.HOME, '/home/alice', `FOO=bar ${bin} as alice: ${a.stdout}`);
      const b = await run1(['env', '-i', bin], { user: 'alice' });
      assert.equal(b.status, 0, `env -i ${bin}: rc=${b.status} ${b.stderr}`);
      assert.deepEqual(lines(b.stdout), KEYS.map((x) => `${x}=(unset)`), `env -i ${bin} as alice shows placeholders: ${b.stdout.trim().split('\n').join(' ')}`);
      return `FOO=bar envi as alice sees FOO=bar, USER=alice and HOME=/home/alice; env -i envi sees FOO, USER, LOGNAME, HOME, PATH and PWD unset (no web_user, /home/web_user or PATH=/)`;
    },
    symloop: async (bin = 'symloop') => {
      const s = await run1(['bash', '-c', `rm -rf sl-${bin} && mkdir sl-${bin} && ${bin} sl-${bin}`], { user: 'alice' });
      assert.equal(s.status, 0, `${bin}: rc=${s.status} ${s.stdout}${s.stderr}`);
      assert.deepEqual(lines(s.stdout), ['abs40 open ok stat ok realpath ok', 'abs41 open ELOOP stat ELOOP realpath ELOOP', 'rel40 open ok stat ok realpath ok', 'rel41 open ELOOP stat ELOOP realpath ELOOP'], `${bin} as alice on ${kver}: ${s.stdout.trim().split('\n').join(' | ')}`);
      return 'as alice, chains of 40 symlink follows (absolute and relative) open, stat and realpath on the kernel\'s file system, and 41 are ELOOP for all three';
    },
    hello: async () => {
      const h = await run1(['bash', '-c', 'cd bin && ./hello.js'], { user: 'alice' });
      assert.equal(h.status, 0, `./hello.js as alice: rc=${h.status} ${h.stderr}`);
      assert.equal(h.stdout, 'hello\n');
      return 'a default-linked hello.js runs by path as alice (./hello.js)';
    },
  };
  if (expect === 'current') {
    for (const [id, f] of Object.entries(checks)) console.log(`   ok ${id}: ${await f()}`);
    console.log(`PASS ${manifest.name}@${manifest.version} on slicc-kernel ${kver}: programs linked with the default link run as a normal user under users enforce; the environment is only what the kernel passes (#1531, 0015) and the symlink bound is 40 follows for open, stat (0014) and realpath (0016, libc/0017)`);
  } else {
    const fails = async (id, f, re) => {
      let err;
      try {
        await f();
      } catch (e) {
        err = e;
      }
      assert.ok(err, `${id}: the row passes on the broken build, so it no longer tests it`);
      assert.match(err.message, re, `${id} fails, but not as expected: ${err.message}`);
      console.log(`   negative ${id}: ${err.message.split('\n').slice(0, 2).join(' | ').slice(0, 300)}`);
    };
    await fails('envi without lib/slicc/slicc-env.js (6.0.9-26\'s default link)', () => checks.envi('envi-no-slicc-env'), /web_user|PATH=\//);
    await fails('symloop without lib/slicc/libslicc_realpath.a (musl\'s realpath)', () => checks.symloop('symloop-no-realpath'), /abs40 open ok stat ok realpath ELOOP/);
    await fails('symloop with package patch 0014 reversed', () => checks.symloop('symloop-no-0014'), /abs40 open ELOOP/);
    console.log(`PASS negative: on slicc-kernel ${kver} each kernel row fails on its deliberately broken build`);
  }
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr.slice(-2000)}` : ''}`);
} finally {
  if (k) await k.terminate();
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
