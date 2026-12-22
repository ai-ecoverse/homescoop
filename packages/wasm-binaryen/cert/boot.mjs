import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const meta = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'meta.json'), 'utf8'));

export function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const sh = (cmd, argv) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();

export function unpack(spec, work) {
  let tgz = resolve(spec);
  if (!statSync(tgz, { throwIfNoEntry: false })) {
    tgz = join(work, sh('npm', ['pack', '--silent', '--pack-destination', work, spec]).trim().split('\n').pop());
  }
  sh('tar', ['xzf', tgz, '-C', work]);
  const pkg = join(work, 'package');
  return { pkg, manifest: JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) };
}

export async function boot({ pkg, manifest, kernelSpec, needs = [], work }) {
  const prefix = join(work, 'nm');
  mkdirSync(prefix, { recursive: true });
  sh('npm', ['install', '--prefix', prefix, '--no-fund', '--no-audit', '--silent', kernelSpec, ...needs]);
  const modules = join(prefix, 'node_modules');
  const kroot = join(modules, '@ai-ecoverse/slicc-kernel');
  const { createNodeKernel } = await import(pathToFileURL(join(kroot, 'dist/node.js')).href);
  const k = await createNodeKernel({ users: 'enforce' });
  try {
    const copy = async (src, dest) => {
      for (const e of readdirSync(src)) {
        const p = join(src, e);
        if (statSync(p).isDirectory()) await copy(p, `${dest}/${e}`);
        else await k.writeFile(`${dest}/${e}`, readFileSync(p));
      }
    };
    await copy(pkg, `/node_modules/${manifest.name}`);
    for (const need of needs) {
      const name = need.replace(/(.)@[^@]*$/, '$1');
      await copy(join(modules, name), `/node_modules/${name}`);
    }
    for (let i = 0; ; i++) {
      const r = await k.run(['wasm-opt', '--version'], { cwd: '/tmp', env: {} });
      if (r.status === 0) break;
      if (i >= 50) assert.fail(`wasm-opt --version: rc=${r.status}\n${r.stdout}${r.stderr}`);
      await new Promise((res) => setTimeout(res, 200));
    }
  } catch (err) {
    await k.terminate();
    throw err;
  }
  return { k, kver: JSON.parse(readFileSync(join(kroot, 'package.json'), 'utf8')).version };
}
