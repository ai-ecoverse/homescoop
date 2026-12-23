import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { emHost, link, root, sh } from './em-host.mjs';
import { NO_PAUSE, PAUSE, PAUSED } from './select-programs.mjs';

const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'old'].includes(expect)) {
  console.error('usage: pause-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|old]');
  process.exit(2);
}

const REFUSED = /cannot start: .* does not provide env\.__syscall_poll/;
const KERNEL = '@ai-ecoverse/slicc-kernel';

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-pause-rows-'));
let code = 1;
const kernels = [];
try {
  const host = emHost(spec, work);
  const { manifest, run } = host;
  writeFileSync(join(run, 'pause.c'), PAUSE);
  link(host, 'pause', ['-O2', 'pause.c', '-o', 'w-pause.js']);
  console.log(`== ${manifest.name}@${manifest.version}: pause.c linked -O2 with the default link; expect ${expect}`);
  const meta = JSON.parse(readFileSync(join(root, 'packages/wasm-emscripten/cert/meta.json'), 'utf8'));
  const pinned = `${KERNEL}@${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies[KERNEL]}`;
  const floor = `${KERNEL}@${manifest.engines['slicc-kernel'].replace(/^>=/, '')}`;
  const glue = { name: "the program's glue", options: {} };
  const modes = [
    { kernel: floor, ...glue },
    { kernel: meta.kernel, ...glue },
    { kernel: pinned, ...glue },
    { kernel: pinned, name: "the kernel's own Emscripten mode", options: { emscripten: 'kernel', blocking: 'async' } },
  ];
  for (const [i, { kernel, name, options }] of modes.entries()) {
    const nm = join(work, `nm${i}`);
    mkdirSync(nm);
    sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernel], { stdio: ['ignore', 'pipe', 'inherit'] });
    const dist = join(nm, 'node_modules', KERNEL, 'dist');
    const { createNodeKernel } = await import(pathToFileURL(join(dist, 'node.js')).href);
    const k = await createNodeKernel({ users: 'enforce', ...options });
    kernels.push(k);
    await k.writeFile('/node_modules/pause/bin/w-pause', readFileSync(join(run, 'w-pause.js')));
    await k.writeFile('/node_modules/pause/bin/w-pause.wasm', readFileSync(join(run, 'w-pause.wasm')));
    await k.writeFile('/node_modules/pause/package.json', JSON.stringify({ name: 'pause', version: '1.0.0', slicc: { abi: 'emscripten', commands: { 'w-pause': { glue: 'bin/w-pause', wasm: 'bin/w-pause.wasm' } } } }));
    const go = () => Promise.race([
      k.run(['w-pause'], { cwd: '/', env: { PATH: '/usr/local/bin:/usr/bin:/bin' } }),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`pause on ${kernel}, ${name}: still waiting after 30 s`)), 30000).unref()),
    ]);
    let r = await go();
    for (let n = 0; n < 100 && r.status === 127; n++) {
      await new Promise((done) => setTimeout(done, 200));
      r = await go();
    }
    const kernelMode = options.emscripten === 'kernel';
    const refused = expect === 'old' && kernelMode && !JSON.parse(readFileSync(join(dist, 'emscripten-imports.json'), 'utf8')).env.includes('__syscall_poll');
    if (refused) {
      assert.equal(r.status, 126, `pause on ${kernel}, ${name}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, REFUSED, `pause on ${kernel}, ${name}`);
    } else {
      assert.equal(r.status, 0, `pause on ${kernel}, ${name}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout, expect === 'old' && !kernelMode ? NO_PAUSE : PAUSED, `pause on ${kernel}, ${name}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
    }
    console.log(`   ok ${kernel}, ${name}: ${(refused ? r.stderr : r.stdout).trim()}`);
  }
  console.log(`PASS ${manifest.name}@${manifest.version}: ${expect === 'current' ? 'pause() waits for a signal, with the glue and in kernel mode' : 'NEGATIVE: pause() returns at once with the glue'}`);
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr.slice(-2000)}` : ''}`);
} finally {
  for (const k of kernels) await Promise.race([k.terminate(), new Promise((r) => setTimeout(r, 3000))]);
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
