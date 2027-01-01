import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HARNESS = { '@ai-ecoverse/slicc-kernel': '1.195.3', '@ai-ecoverse/wasi-pnpm': '12.9.1-23', '@ai-ecoverse/wasm-bash': '5.3.0-19', '@ai-ecoverse/wasm-coreutils': '9.12.0-8' };
const ZIG = '@ai-ecoverse/wasi-zig';
const SOURCES = '@ai-ecoverse/wasi-zig-libc-src';
const REGISTRY = 'http://registry.test/';
const LIMIT_S = 1500;

const { values } = parseArgs({ options: { tarball: { type: 'string' }, sources: { type: 'string' } } });
const work = mkdtempSync(join(tmpdir(), 'zig-global-'));
const npm = (args) => execFileSync('npm', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const manifestOf = (tgz) => JSON.parse(execFileSync('tar', ['-xzOf', tgz, 'package/package.json'], { encoding: 'utf8' }));

let kernel;
try {
  const zig = resolve(values.tarball);
  const { version, dependencies = {} } = manifestOf(zig);
  const want = dependencies[SOURCES] ?? version;
  const peers = resolve('.homescoop-out/peers');
  const peer = existsSync(peers) && readdirSync(peers).find((d) => d.startsWith('host-wasi-zig-libc-src-pr'));
  const sources = values.sources ? resolve(values.sources) : peer ? join(peers, peer, 'package.tgz') : join(work, npm(['pack', '--silent', `${SOURCES}@${want}`]).trim());
  const packages = Object.fromEntries([zig, sources].map((tgz) => {
    const bytes = readFileSync(tgz);
    const manifest = manifestOf(tgz);
    return [manifest.name, { manifest, bytes, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` }];
  }));
  const registry = async (request, init) => {
    const { pathname } = new URL(request.url ?? request);
    const path = decodeURIComponent(pathname.slice(1));
    const file = Object.entries(packages).find(([name]) => path === `${name}.tgz`);
    if (file) return new Response(file[1].bytes, { headers: { 'content-type': 'application/octet-stream' } });
    const p = packages[path];
    if (!String(request.url ?? request).startsWith(REGISTRY) || !p) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    const v = p.manifest.version;
    return Response.json({ name: path, 'dist-tags': { latest: v }, versions: { [v]: { ...p.manifest, dist: { integrity: p.integrity, tarball: `${REGISTRY}${path}.tgz` } } }, time: { [v]: '2026-01-01T00:00:00.000Z' } });
  };

  mkdirSync(join(work, 'nm'));
  npm(['install', '--prefix', join(work, 'nm'), '--no-fund', '--no-audit', '--silent', ...Object.entries(HARNESS).map(([n, v]) => `${n}@${v}`)]);
  const nm = join(work, 'nm/node_modules');
  const { createNodeKernel, fetchTransport } = await import(pathToFileURL(join(nm, '@ai-ecoverse/slicc-kernel/dist/node.js')).href);
  kernel = await createNodeKernel({ users: 'enforce', network: { transport: fetchTransport({ fetch: registry }) } });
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
  for (const name of Object.keys(HARNESS).slice(1)) await copy(join(nm, name), `/node_modules/${name}`);
  await kernel.users.add({ name: 'zoe' });
  const sh = async (line) => {
    const t0 = Date.now();
    const r = await kernel.run(['bash', '-c', line], { cwd: '/home/zoe', user: 'zoe', signal: AbortSignal.timeout(LIMIT_S * 1000) });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, s: (Date.now() - t0) / 1000 };
  };
  const step = (what, r) => console.log(`global-install: ${what} in ${r.s.toFixed(1)} s`);
  const flags = `--config.minimum-release-age=0 --registry ${REGISTRY}`;
  const scope = '$PNPM_HOME/global/v11/*-*/node_modules/@ai-ecoverse';
  const compile = 'rm -f h.wasm; zig cc -target wasm32-wasi -mcpu=generic+simd128 h.c -o h.wasm && ./h.wasm';
  await kernel.writeFile('/home/zoe/h.c', '#include <stdio.h>\nint main(void) { puts("simd128, installed globally"); return 0; }\n');

  let r = await sh(`pnpm add -g ${flags} ${ZIG}@${version}`);
  assert.equal(r.status, 0, r.out);
  step(`pnpm add -g ${ZIG}@${version}`, r);
  r = await sh(`cd ${scope} && ls`);
  assert.equal(r.out, 'wasi-zig\nwasi-zig-libc-src\n', `one pnpm add -g of zig puts it and the libc sources side by side: ${r.out}`);
  r = await sh(`cat ${scope}/wasi-zig-libc-src/package.json`);
  assert.equal(JSON.parse(r.out).version, want, 'the sources are the version zig asks for');

  r = await sh(`mv ${scope}/wasi-zig-libc-src lost && ${compile}`);
  assert.notEqual(r.status, 0, `without the sources, a libc for another CPU can't be built: ${r.out}`);
  const advice = /install it again: (pnpm add -g @ai-ecoverse\/wasi-zig@\S+)\n/.exec(r.out)?.[1];
  assert.equal(advice, `pnpm add -g ${ZIG}@${version}`, `zig says what to run: ${r.out}`);

  r = await sh(`${advice} ${flags}`);
  assert.equal(r.status, 0, r.out);
  step('the command from the error message', r);
  const first = await sh(compile);
  assert.equal(first.status, 0, `and then it builds: ${first.out}`);
  assert.equal(first.out, 'simd128, installed globally\n');
  step('zig cc -mcpu=generic+simd128, with the libc', first);
  const second = await sh(compile);
  assert.equal(second.out, 'simd128, installed globally\n', second.out);
  step('the same again', second);
  assert.ok(second.s < first.s / 5, `the second build reuses the libc, also after a reinstall (0033): ${second.s} s after ${first.s} s`);
  console.log(`global-install: PASS ${ZIG}@${version} finds its libc sources after pnpm add -g, and its error message helps`);
} finally {
  kernel?.terminate?.();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
