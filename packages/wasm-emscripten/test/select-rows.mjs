import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { emHost, link, root, sh } from './em-host.mjs';
import { CALLS, GOOD, HANGUP, HANGUP_WANT, LAYOUT, MORE, NOW, WAITS } from './select-programs.mjs';

const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'old'].includes(expect)) {
  console.error('usage: select-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|old] [--shim <slicc_select.c>]');
  process.exit(2);
}

const REFUSED = /cannot start: .* does not provide env\.__syscall_poll/;

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-select-rows-'));
let code = 1;
const kernels = [];
try {
  const host = emHost(spec, work);
  const { manifest, run } = host;
  writeFileSync(join(run, 'waits.c'), WAITS);
  writeFileSync(join(run, 'layout.c'), LAYOUT);
  for (const c of CALLS) link(host, c, ['-O2', `-DUSE_${c}`, 'waits.c', '-o', `w-${c}.js`]);
  console.log(`== ${manifest.name}@${manifest.version}: waits.c linked -O2 with the default link, once each with ${CALLS.join(', ')}; expect ${expect}`);

  const layouts = Object.fromEntries([['-O1'], ['-O2'], ['-O3'], ['-Os'], ['-O2', '-sASYNCIFY'], ['-O2', '-sMAIN_MODULE=1'], ['-O2', '-sGLOBAL_BASE=4096']].map((flags, i) => {
    link(host, `layout ${flags.join(' ')}`, [...flags, 'layout.c', '-o', `layout-${i}.js`]);
    const r = host.node([`layout-${i}.js`]);
    assert.equal(r.status, 0, `layout ${flags.join(' ')}: ${r.stderr}`);
    return [flags.join(' '), r.stdout.trim()];
  }));
  const order = expect === 'current' ? 'stack-first' : 'data-first';
  assert.deepEqual(layouts, Object.fromEntries(Object.keys(layouts).map((f) => [f, `${f.includes('GLOBAL_BASE') ? 'data-first' : order} 42`])), 'where the stack is');
  console.log(`   ok layout: ${order} with ${Object.keys(layouts).filter((f) => !f.includes('GLOBAL_BASE')).join('; ')}; a program that sets -sGLOBAL_BASE links as before`);

  if (expect === 'current') {
    writeFileSync(join(run, 'hangup.c'), HANGUP);
    const shim = arg('--shim') ?? join(root, 'shims/slicc/em6/slicc_select.c');
    link(host, 'slicc_select.c with a stand-in poll', ['-O2', '-Dpoll=stand_in_poll', '-Dselect=shim_select', '-c', shim, '-o', 'shim-select.o']);
    link(host, 'hangup', ['-O2', 'hangup.c', 'shim-select.o', '-o', 'hangup.js']);
    const r = host.node(['hangup.js']);
    assert.deepEqual([r.status, r.stdout.trim().split('\n')], [0, HANGUP_WANT], `a descriptor that only hangs up doesn't end select: ${r.stderr}`);
    console.log(`   ok hang-up: shims/slicc/em6/slicc_select.c on a poll that reports POLLHUP for a descriptor nobody reads takes it out and goes on waiting: ${HANGUP_WANT.join('; ')}`);
  }

  const meta = JSON.parse(readFileSync(join(root, 'packages/wasm-emscripten/cert/meta.json'), 'utf8'));
  const pinned = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@ai-ecoverse/slicc-kernel'];
  const floor = manifest.engines['slicc-kernel'].replace(/^>=/, '');
  assert.match(floor, /^\d+\.\d+\.\d+$/, 'engines.slicc-kernel is >=X.Y.Z');
  const modes = [
    ...(expect === 'current' ? [{ kernel: `@ai-ecoverse/slicc-kernel@${floor}`, name: "the program's glue", options: {}, want: () => GOOD }] : []),
    { kernel: meta.kernel, name: "the program's glue", options: {}, want: (c) => (expect === 'old' && c === 'select' ? NOW : GOOD) },
    { kernel: `@ai-ecoverse/slicc-kernel@${pinned}`, name: "the program's glue", options: {}, want: (c) => (expect === 'old' && c === 'select' ? NOW : GOOD) },
    { kernel: `@ai-ecoverse/slicc-kernel@${pinned}`, name: "the kernel's own Emscripten mode", options: { emscripten: 'kernel', blocking: 'async' }, want: (c) => (expect === 'old' && c.endsWith('select') ? null : GOOD) },
  ];
  for (const [i, { kernel, name, options, want }] of modes.entries()) {
    const nm = join(work, `nm${i}`);
    mkdirSync(nm);
    sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernel], { stdio: ['ignore', 'pipe', 'inherit'] });
    const listed = options.emscripten === 'kernel' && JSON.parse(readFileSync(join(nm, 'node_modules/@ai-ecoverse/slicc-kernel/dist/emscripten-imports.json'), 'utf8')).env.includes('__syscall_poll');
    const { createNodeKernel } = await import(pathToFileURL(join(nm, 'node_modules/@ai-ecoverse/slicc-kernel/dist/node.js')).href);
    const k = await createNodeKernel({ users: 'enforce', ...options });
    kernels.push(k);
    const commands = Object.fromEntries(CALLS.map((c) => [`w-${c}`, { glue: `bin/w-${c}`, wasm: `bin/w-${c}.wasm` }]));
    for (const c of CALLS) {
      await k.writeFile(`/node_modules/waits/bin/w-${c}`, readFileSync(join(run, `w-${c}.js`)));
      await k.writeFile(`/node_modules/waits/bin/w-${c}.wasm`, readFileSync(join(run, `w-${c}.wasm`)));
    }
    await k.writeFile('/node_modules/waits/package.json', JSON.stringify({ name: 'waits', version: '1.0.0', slicc: { abi: 'emscripten', commands } }));
    const go = (argv) => k.run(argv, { cwd: '/', env: { PATH: '/usr/local/bin:/usr/bin:/bin' } });
    for (let n = 0; n < 100 && (await go(['w-poll', 'child', 'x'])).status !== 0; n++) await new Promise((r) => setTimeout(r, 200));
    for (const c of CALLS) {
      const lines = want(c);
      if (!lines && listed) {
        console.log(`   -- ${c} on ${kernel}, ${name}: not run, this kernel has env.__syscall_poll`);
        continue;
      }
      const r = await go([`w-${c}`]);
      if (lines) assert.deepEqual([r.status, r.stdout.trim().split('\n')], [0, lines], `${c} on ${kernel}, ${name}: ${r.stderr}`);
      else {
        assert.equal(r.status, 126, `${c} on ${kernel}, ${name}: ${r.stdout}${r.stderr}`);
        assert.match(r.stderr, REFUSED, `${c} on ${kernel}, ${name}`);
      }
      console.log(`   ok ${c} on ${kernel}, ${name}: ${lines ? lines.join('; ') : r.stderr.trim()}`);
    }
    if (expect === 'current') {
      const r = await go(['w-select', 'more']);
      assert.deepEqual([r.status, r.stdout.trim().split('\n')], [0, MORE], `select's other cases on ${kernel}, ${name}: ${r.stderr}`);
      console.log(`   ok select's other cases on ${kernel}, ${name}: ${MORE.join('; ')}`);
    }
  }
  console.log(`PASS ${manifest.name}@${manifest.version}: ${expect === 'current' ? 'poll, ppoll, select and pselect wait for a timeout and for a child, with the glue and in kernel mode; the stack comes first in memory' : 'NEGATIVE: select returns at once with the glue, select and pselect programs do not start in kernel mode, and the data comes first'}`);
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr.slice(-2000)}` : ''}`);
} finally {
  for (const k of kernels) await Promise.race([k.terminate(), new Promise((r) => setTimeout(r, 3000))]);
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
