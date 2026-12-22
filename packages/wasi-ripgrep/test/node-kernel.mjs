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
const work = mkdtempSync(join(tmpdir(), 'wasi-ripgrep-node-kernel-'));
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
    assert.equal(manifest.slicc.commands.rg.preopenRoot, true, 'the rg command asks for /');
    if (!granted) delete manifest.slicc.commands.rg.preopenRoot;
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
  await rootNames({
    assert,
    run: (argv, o = {}) => kernel.run(argv, o),
    write: (path, text) => kernel.writeFile(path, text),
  });
  await kernel.terminate();

  const closed = await boot(false);
  await closed.writeFile('/.ignore', 'rgtop.txt\n');
  await closed.writeFile('/rgboth.txt', 'marker root\n');
  for (const name of ['rgboth.txt', 'rghere.txt', 'rgtop.txt', 'tmp/rgt.txt']) await closed.writeFile(`/rgnames/sub/${name}`, 'marker two\n');
  for (const path of ['/rgboth.txt', '/rghere.txt', '/', '/tmp/../rgboth.txt', '/rgnames/../rgboth.txt', '/../rgboth.txt']) {
    const r = await closed.run(['rg', 'marker', path], { cwd: '/rgnames/sub' });
    assert.deepEqual(
      { status: r.status, stdout: r.stdout, stderr: r.stderr },
      { status: 2, stdout: '', stderr: `rg: ${path}: IO error for operation on ${path}: Capabilities insufficient (os error 76)\n` },
      `without preopenRoot: rg marker ${path}`,
    );
  }
  for (const [path, text] of [['/rgnames/sub/../sub/rgboth.txt', 'marker two\n'], ['/../rgnames/sub/rgboth.txt', 'marker two\n'], ['../../rgboth.txt', 'marker root\n']]) {
    const r = await closed.run(['rg', 'marker', path], { cwd: '/rgnames/sub' });
    assert.deepEqual({ status: r.status, stdout: r.stdout, stderr: r.stderr }, { status: 0, stdout: text, stderr: '' }, `without preopenRoot: rg marker ${path}`);
  }
  const up = await closed.run(['rg', '--files', '--sort=path'], { cwd: '/rgnames/sub' });
  assert.deepEqual(
    { status: up.status, stdout: up.stdout, stderr: up.stderr },
    { status: 0, stdout: 'rgboth.txt\nrghere.txt\nrgtop.txt\ntmp/rgt.txt\n', stderr: '' },
    'without preopenRoot: the search for ignore files stops below /',
  );
  await closed.terminate();
  console.log(`wasi-ripgrep node-kernel: PASS slicc-kernel ${version}: root-names.mjs as root; without preopenRoot /name fails closed`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
