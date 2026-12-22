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
const work = mkdtempSync(join(tmpdir(), 'wasi-bat-node-kernel-'));
try {
  execFileSync('tar', ['xzf', resolve(process.argv[at + 1]), '-C', work]);
  const nm = join(work, 'nm');
  mkdirSync(nm);
  execFileSync('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec], { stdio: ['ignore', 'pipe', 'inherit'] });
  const kernelDir = join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  const version = JSON.parse(readFileSync(join(kernelDir, 'package.json'), 'utf8')).version;
  const [major, minor] = version.split('.').map(Number);
  const knowsFlag = major > 1 || minor >= 30;
  const { createNodeKernel } = await import(pathToFileURL(join(kernelDir, 'dist/node.js')));
  const boot = async (asShipped) => {
    const kernel = await createNodeKernel({ users: 'enforce' });
    const manifest = JSON.parse(readFileSync(join(work, 'package/package.json'), 'utf8'));
    assert.equal(manifest.slicc.commands.bat.preopenRoot, true, 'the bat command asks for /');
    if (!asShipped) delete manifest.slicc.commands.bat.preopenRoot;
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
  const did = [];

  if (knowsFlag) {
    const kernel = await boot(true);
    await rootNames({ assert, run: (argv, o = {}) => kernel.run(argv, o), write: (path, text) => kernel.writeFile(path, text) });
    await kernel.terminate();
    did.push('root-names.mjs as root');
  }

  const closed = await boot(!knowsFlag);
  await closed.writeFile('/bnboth', 'root\n');
  await closed.writeFile('/tmp/bnboth', 'tmp\n');
  for (const [name, text] of [['bnboth', 'two'], ['bnhere', 'two here'], ['tmp/bnboth', 'two tmp']]) await closed.writeFile(`/bnames/sub/${name}`, `${text}\n`);
  for (const [cwd, path, want] of [
    ['/bnames/sub', '/bnboth', null],
    ['/bnames/sub', '/bnhere', null],
    ['/bnames/sub', '/tmp/../bnboth', null],
    ['/', '/bnboth', null],
    ['/bnames/sub', 'bnboth', 'two\n'],
    ['/bnames/sub', 'tmp/bnboth', 'two tmp\n'],
    ['/bnames/sub', '/tmp/bnboth', 'tmp\n'],
    ['/bnames/sub', '/bnames/sub/bnhere', 'two here\n'],
    ['/bnames/sub', '../../bnboth', 'root\n'],
    ['/', 'bnboth', 'root\n'],
  ]) {
    const r = await closed.run(['bat', path], { cwd });
    const what = `slicc-kernel ${version} without /: bat ${path} in ${cwd}: ${r.stderr}`;
    assert.equal(r.stdout, want ?? '', what);
    assert.equal(r.status, want === null ? 1 : 0, what);
    if (want === null) assert.match(r.stderr, new RegExp(`'${path.replaceAll('.', '\\.')}': Capabilities insufficient \\(os error 76\\)`), what);
  }
  await closed.terminate();
  did.push(knowsFlag ? 'without preopenRoot /name fails closed' : 'preopenRoot is unknown here: /name fails closed, relative names and existing top-level folders work');
  console.log(`wasi-bat node-kernel: PASS slicc-kernel ${version}: ${did.join('; ')}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
