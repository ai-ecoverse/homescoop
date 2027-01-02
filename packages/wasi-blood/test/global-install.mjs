// node packages/wasi-blood/test/global-install.mjs --tarball <package.tgz>
//
// A user's pnpm add -g of the tarball in slicc-kernel, with its dependencies
// from npm; then blood runs, tests and builds a new package.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HARNESS = {
  '@ai-ecoverse/slicc-kernel': '1.232.1',
  '@ai-ecoverse/wasi-pnpm': '12.31.0-2',
  '@ai-ecoverse/wasm-bash': '5.3.0-30',
  '@ai-ecoverse/wasm-coreutils': '9.13.0-1',
};
const REGISTRY = 'https://registry.npmjs.org/';
const LIMIT_S = 1500;

const { values } = parseArgs({ options: { tarball: { type: 'string' } } });
const tarball = resolve(values.tarball);
const manifest = JSON.parse(execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }));
const { name, version } = manifest;
const work = mkdtempSync(join(tmpdir(), 'blood-global-'));
let kernel;
try {
  const bytes = readFileSync(tarball);
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  const registry = async (request, init) => {
    const url = decodeURIComponent(String(request.url ?? request));
    if (url === `${REGISTRY}wasi-blood.tgz`) return new Response(bytes);
    if (url !== REGISTRY + name) return fetch(request, init);
    return Response.json({
      name,
      'dist-tags': { latest: version },
      versions: { [version]: { ...manifest, dist: { integrity, tarball: `${REGISTRY}wasi-blood.tgz` } } },
      time: { [version]: '2026-01-01T00:00:00.000Z' },
    });
  };

  execFileSync('npm', ['install', '--prefix', work, '--no-fund', '--no-audit', '--silent', ...Object.entries(HARNESS).map((e) => e.join('@'))], { stdio: 'inherit' });
  const nm = join(work, 'node_modules');
  const { createNodeKernel, fetchTransport } = await import(pathToFileURL(join(nm, '@ai-ecoverse/slicc-kernel/dist/node.js')).href);
  kernel = await createNodeKernel({ users: 'enforce', network: { transport: fetchTransport({ fetch: registry }) } });
  const copy = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copy(p, `${dest}/${e}`);
      else await kernel.writeFile(`${dest}/${e}`, readFileSync(p), { mode: statSync(p).mode & 0o777 });
    }
  };
  for (const pkg of Object.keys(HARNESS).slice(1)) await copy(join(nm, pkg), `/node_modules/${pkg}`);
  await kernel.users.add({ name: 'zoe' });
  const sh = async (line, cwd = '/home/zoe') => {
    const started = Date.now();
    const r = await kernel.run(['bash', '-c', line], { cwd, user: 'zoe', signal: AbortSignal.timeout(LIMIT_S * 1000) });
    console.log(`global-install: ${line}: rc ${r.status}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
    assert.equal(r.status, 0, `${line}\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  };

  await sh(`pnpm add -g --config.minimum-release-age=0 ${name}@${version}`);
  assert.match(await sh('command -v blood clang wasm-ld'), /blood\n.*clang\n.*wasm-ld\n/);
  await sh('blood new hello');
  const ran = await sh('blood run', '/home/zoe/hello');
  assert.equal(ran, 'hello from hello\n');
  await sh('blood test', '/home/zoe/hello');
  await sh('blood build --release -o hello.wasm', '/home/zoe/hello');
  assert.equal(await sh('./hello.wasm', '/home/zoe/hello'), ran);
  assert.match(await sh('blood guide list'), /^ {2}upgrading +\S/m);
  assert.match(await sh('blood guide upgrading', '/home/zoe/hello'), /^# Upgrading Blood\n/);
  console.log(`global-install: PASS ${name}@${version}`);
} finally {
  await kernel?.terminate?.();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
