import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PNPM = '12.31.0-2';
const s = (ms) => Math.round(ms / 100) / 10;

async function one([root, tools, tarballs, ...specs]) {
  const packs = new Map();
  for (const spec of specs) {
    const [name, version] = spec.split('@');
    packs.set(name, { version, meta: JSON.parse(readFileSync(join(tarballs, `${name}.json`), 'utf8')), tgz: readFileSync(join(tarballs, `${name}.tgz`)) });
  }
  let port;
  const server = createServer((req, res) => {
    const [, name, tgz] = req.url.split('/');
    const p = packs.get(name);
    if (!p) return res.writeHead(404).end('{}');
    if (tgz) return res.writeHead(200, { 'content-length': p.tgz.length }).end(p.tgz);
    const dist = { ...p.meta.dist, tarball: `http://host.slicc.internal:${port}/${name}/x.tgz` };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name, 'dist-tags': { latest: p.version }, versions: { [p.version]: { ...p.meta, dist } }, time: { [p.version]: '2020-01-01T00:00:00.000Z' } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  const { createNodeKernel, nodeTransport } = await import(pathToFileURL(join(root, 'dist/node.js')).href);
  const kernel = await createNodeKernel({ network: { transport: nodeTransport({ hostLoopback: true }) } });
  const copy = async (from, to) => {
    for (const e of readdirSync(from)) {
      const p = join(from, e);
      if (statSync(p).isDirectory()) await copy(p, `${to}/${e}`);
      else await kernel.writeFile(`${to}/${e}`, readFileSync(p));
    }
  };
  for (const n of readdirSync(join(tools, 'node_modules/@ai-ecoverse'))) if (n !== 'slicc-kernel') await copy(join(tools, 'node_modules/@ai-ecoverse', n), `/node_modules/@ai-ecoverse/${n}`);
  await kernel.writeFile('/home/app/package.json', '{"name":"app","version":"1.0.0"}');
  await kernel.writeFile('/home/app/.npmrc', `registry=http://host.slicc.internal:${port}/\n`);
  const [t0, thread, all, loop] = [performance.now(), process.threadCpuUsage(), process.cpuUsage(), performance.eventLoopUtilization()];
  const r = await kernel.run(['pnpm', 'add', '--reporter=append-only', ...specs], { cwd: '/home/app' });
  const [t, a] = [process.threadCpuUsage(thread), process.cpuUsage(all)];
  const got = { wall: s(performance.now() - t0), kernel: s((t.user + t.system) / 1000), all: s((a.user + a.system) / 1000), idle: s(performance.eventLoopUtilization(loop).idle) };
  if (r.status !== 0) throw new Error(`pnpm: ${r.status} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`);
  const count = async (dir) => { const c = await kernel.run(['bash', '-c', `shopt -s globstar dotglob; n=0; for f in ${dir}/**; do [ -f "$f" ] && n=$((n+1)); done; echo $n`], { cwd: '/' }); return Number(c.stdout); };
  got.files = 0;
  for (const name of packs.keys()) got.files += await count(`/home/app/node_modules/${name}`);
  console.log(`pnpm ${JSON.stringify(got)} end${globalThis.__walks ? ` WALKS ${JSON.stringify(globalThis.__walks)}` : ''}`);
  process.exit(0);
}

function all(kernels) {
  const dir = mkdtempSync(join(tmpdir(), 'pnpm-'));
  const specs = (process.env.SPECS ?? 'lodash@4.18.1 core-js@3.52.0 date-fns@4.4.0').split(' ');
  for (const spec of specs) {
    const [name] = spec.split('@');
    const meta = execFileSync('npm', ['view', spec, '--json', 'name', 'version', 'dist', 'bin', 'main', 'type'], { encoding: 'utf8' });
    const { writeFileSync } = process.getBuiltinModule('node:fs');
    writeFileSync(join(dir, `${name}.json`), meta);
    const tgz = execFileSync('npm', ['pack', '--silent', '--pack-destination', dir, spec], { encoding: 'utf8' }).trim();
    writeFileSync(join(dir, `${name}.tgz`), readFileSync(join(dir, tgz)));
  }
  const install = (at, ...what) => { mkdirSync(at); execFileSync('npm', ['install', '--prefix', at, '--no-fund', '--no-audit', '--silent', '--ignore-scripts', ...what]); };
  const tools = join(dir, 'tools');
  install(tools, `@ai-ecoverse/wasi-pnpm@${PNPM}`, '@ai-ecoverse/wasm-bash', '@ai-ecoverse/wasm-coreutils');
  const runs = kernels.map((kernel) => {
    const at = join(dir, `k-${kernel}`);
    install(at, /^\d/.test(kernel) ? `@ai-ecoverse/slicc-kernel@${kernel}` : resolve(`kernels/${kernel}.tgz`));
    return { kernel, root: join(at, 'node_modules/@ai-ecoverse/slicc-kernel'), got: [] };
  });
  let failed = false;
  for (let round = 0; round < Number(process.env.ROUNDS ?? 4); round++)
    for (const run of round % 2 ? runs.toReversed() : runs) {
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--one', run.root, tools, dir, ...specs], { encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 1 << 26 });
      const got = /pnpm (\{.*?\}) end(.*)/.exec(r.stdout);
      if (!got) { failed = true; console.log(`failed: ${run.kernel} ${r.status} ${r.signal} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`); continue; }
      run.got.push(JSON.parse(got[1]));
      console.log(`measured pnpm add on ${run.kernel}: ${got[1]}${got[2]}`);
    }
  const heads = ['wall', 'kernel', 'all', 'idle', 'files'];
  const table = [`| pnpm add, slicc-kernel | ${heads.join(' | ')} |`, `| --- |${' --- |'.repeat(heads.length)}`, ...runs.map((r) => `| ${r.kernel} | ${heads.map((h) => r.got.map((g) => g[h]).join(', ')).join(' | ')} |`)].join('\n');
  console.log(`\nTABLE (s)\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  rmSync(dir, { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}

const args = process.argv.slice(2);
if (args[0] === '--one') await one(args.slice(1));
else all(args);
