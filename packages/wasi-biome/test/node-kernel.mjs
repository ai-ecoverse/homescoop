import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import rootNames from '../cert/root-names.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const at = process.argv.indexOf('--tarball');
assert.ok(at > 0 && process.argv[at + 1], 'usage: node-kernel.mjs --tarball <package.tgz>');
const devKernel = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@ai-ecoverse/slicc-kernel'];
const kernelSpec = process.env.HOMESCOOP_CERT_KERNEL ?? `@ai-ecoverse/slicc-kernel@${devKernel}`;
const work = mkdtempSync(join(tmpdir(), 'wasi-biome-node-kernel-'));
try {
  execFileSync('tar', ['xzf', resolve(process.argv[at + 1]), '-C', work]);
  const nm = join(work, 'nm');
  mkdirSync(nm);
  execFileSync('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec], { stdio: ['ignore', 'pipe', 'inherit'] });
  const kernelDir = join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  const version = JSON.parse(readFileSync(join(kernelDir, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(kernelDir, 'dist/node.js')));
  const boot = async (granted) => {
    const kernel = await createNodeKernel({ users: 'enforce' });
    const manifest = JSON.parse(readFileSync(join(work, 'package/package.json'), 'utf8'));
    assert.equal(manifest.slicc.commands.biome.preopenRoot, true, 'the biome command asks for /');
    if (!granted) delete manifest.slicc.commands.biome.preopenRoot;
    const copy = async (from, to) => {
      for (const entry of readdirSync(from)) {
        const path = join(from, entry);
        if (statSync(path).isDirectory()) await copy(path, `${to}/${entry}`);
        else await kernel.writeFile(`${to}/${entry}`, entry === 'package.json' ? JSON.stringify(manifest) : readFileSync(path));
      }
    };
    await copy(join(work, 'package'), `/node_modules/${manifest.name}`);
    await kernel.writeFile('/tmp/.keep', '');
    return kernel;
  };

  const kernel = await boot(true);
  await rootNames({ assert, run: (argv, o = {}) => kernel.run(argv, o), write: (path, text) => kernel.writeFile(path, text), read: (path) => kernel.readFile(path).then((b) => new TextDecoder().decode(b)) });
  await kernel.terminate();

  const closed = await boot(false);
  for (const [path, who] of [['/bion.json', 'root'], ['/tmp/bion.json', 'tmp'], ['/bionames/a/b/bion.json', 'b'], ['/bionames/a/b/bionhere.json', 'bhere'], ['/bionames/a/b/tmp/bion.json', 'btmp']]) await closed.writeFile(path, `{"who":"${who}"  }`);
  for (const [cwd, path, want] of [
    ['/bionames/a/b', '/bion.json', null],
    ['/bionames/a/b', '/bionhere.json', null],
    ['/bionames/a/b', '/tmp/../bion.json', null],
    ['/bionames/a/b', '../../../bion.json', null],
    ['/', '/bion.json', null],
    ['/bionames/a/b', 'bion.json', 'b'],
    ['/bionames/a/b', 'tmp/bion.json', 'btmp'],
    ['/bionames/a/b', '/tmp/bion.json', 'tmp'],
    ['/bionames/a/b', '/bionames/a/b/bionhere.json', 'bhere'],
  ]) {
    const r = await closed.run(['biome', 'format', path], { cwd, env: { NO_COLOR: '1' } });
    const text = r.stdout + r.stderr;
    const got = /"who":"(\w+)"/.exec(text)?.[1] ?? `errno ${/\(os error (\d+)\)/.exec(text)?.[1]}`;
    assert.equal(got, want ?? 'errno 76', `slicc-kernel ${version} without /: biome format ${path} in ${cwd}: ${text}`);
  }
  await closed.terminate();
  console.log(`wasi-biome node-kernel: PASS slicc-kernel ${version}: root-names.mjs as root; without preopenRoot /name fails closed`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
