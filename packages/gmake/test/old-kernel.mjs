import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ptySession } from '../../../scripts/browser-cert/context.mjs';
import { failing, included, interrupt, parallel, repro, unchanged, workspace } from '../cert/restart.mjs';

const PEERS = ['@ai-ecoverse/wasm-bash@5.3.0-7', '@ai-ecoverse/wasm-coreutils@9.12.0-2'];
const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const tarball = arg('--tarball');
const kernelSpec = arg('--kernel') ?? '@ai-ecoverse/slicc-kernel@1.17.0';
assert.ok(tarball, 'usage: old-kernel.mjs --tarball <package.tgz> [--kernel <spec>]');
const sh = (cmd, argv) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();

const work = mkdtempSync(join(tmpdir(), 'gmake-old-kernel-'));
let kernel;
try {
  const pkg = join(work, 'pkg');
  mkdirSync(pkg);
  sh('tar', ['xzf', resolve(tarball), '-C', pkg]);
  const nm = join(work, 'nm');
  mkdirSync(nm);
  sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec, ...PEERS]);
  const scope = join(nm, 'node_modules/@ai-ecoverse');
  const worker = readFileSync(join(scope, 'slicc-kernel/dist/node-process-worker.js'), 'utf8');
  assert.doesNotMatch(worker, /execve/, `${kernelSpec} has an execve of its own; this test needs a kernel without one (before 1.17.1)`);
  const version = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(scope, 'slicc-kernel/dist/node.js')).href);
  kernel = await createNodeKernel();
  const copy = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copy(p, `${dest}/${e}`);
      else await kernel.writeFile(`${dest}/${e}`, readFileSync(p));
    }
  };
  await copy(join(pkg, 'package'), '/node_modules/@ai-ecoverse/wasm-gmake');
  for (const name of ['wasm-bash', 'wasm-coreutils']) await copy(join(scope, name), `/node_modules/@ai-ecoverse/${name}`);

  const ctx = { assert, run: (argv, o) => kernel.run(argv, o) };
  const home = '/home/restart';
  const made = await kernel.run(['mkdir', '-p', home], { cwd: '/' });
  assert.equal(made.status, 0, made.stderr);
  const w = workspace(ctx, { home, who: 'no execve' });
  const spawned = { samePid: false };
  await repro(w);
  await included(w, spawned);
  await parallel(w, { ...spawned, styles: ['pipe'] });
  await failing(w);
  await unchanged(w);
  await interrupt(w, (argv, o) => ptySession(kernel, argv, o), { report: 'Error 130' });
  console.log(`gmake old-kernel: PASS wasm-gmake ${version(join(pkg, 'package'))} on slicc-kernel ${version(join(scope, 'slicc-kernel'))}, which has no execve: make restarts through the shim's spawn and wait`);
} finally {
  kernel?.terminate();
  rmSync(work, { recursive: true, force: true });
}
