import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { probeContext } from '../../../scripts/wasix-lib-cert-context.mjs';

const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const tarball = arg('--tarball');
const kernelSpec = arg('--kernel');
assert.ok(tarball && kernelSpec, 'usage: floor.mjs --tarball <package.tgz> --kernel <npm spec>');
const cert = join(import.meta.dirname, '../cert');
const coreutils = JSON.parse(readFileSync(join(cert, 'meta.json'), 'utf8')).needsInstall.find((s) => s.startsWith('@ai-ecoverse/wasm-coreutils@'));
assert.ok(coreutils, 'cert/meta.json needsInstall pins @ai-ecoverse/wasm-coreutils');
const bash = '@ai-ecoverse/wasm-bash@5.3.0-20';

const work = mkdtempSync(join(tmpdir(), 'php-floor-'));
let kernel;
try {
  execFileSync('tar', ['xpzf', resolve(tarball), '-C', work]);
  const nm = join(work, 'nm');
  mkdirSync(nm);
  execFileSync('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec, bash, coreutils], { stdio: ['ignore', 'ignore', 'inherit'] });
  const scope = join(nm, 'node_modules/@ai-ecoverse');
  const version = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  assert.equal(`@ai-ecoverse/slicc-kernel@${version(join(scope, 'slicc-kernel'))}`, kernelSpec);
  const { createNodeKernel } = await import(pathToFileURL(join(scope, 'slicc-kernel/dist/node.js')).href);
  for (const spec of ['process.mjs', 'kill.mjs', 'users.mjs', 'legacy-encodings.mjs']) {
    kernel = await createNodeKernel({ users: 'enforce' });
    const copyTree = async (src, dest) => {
      for (const e of readdirSync(src)) {
        const p = join(src, e);
        const to = `${dest}/${e}`;
        if (statSync(p).isDirectory()) await copyTree(p, to);
        else await kernel.writeFile(to, readFileSync(p));
      }
    };
    await copyTree(join(scope, 'wasm-bash'), '/node_modules/@ai-ecoverse/wasm-bash');
    await copyTree(join(scope, 'wasm-coreutils'), '/node_modules/@ai-ecoverse/wasm-coreutils');
    await copyTree(join(work, 'package'), '/node_modules/@ai-ecoverse/wasix-php');
    const { default: run } = await import(pathToFileURL(join(cert, spec)).href);
    await run({ ...probeContext(kernel), write: (path, data) => kernel.writeFile(path, data) });
    kernel.terminate();
    kernel = undefined;
    console.log(`ok ${spec}`);
  }
  console.log(`wasix-php ${version(join(work, 'package'))} on ${kernelSpec} (users enforce): processes, users and legacy encodings work on the engines floor`);
} finally {
  kernel?.terminate();
  rmSync(work, { recursive: true, force: true });
}
