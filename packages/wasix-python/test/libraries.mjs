import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PREVIOUS = {
  version: '3.15.3-7',
  sha256: '6a8f5de2b86f88750dbd280f390cc3e3db070e7f5895e8b9658404617f5987e9',
  libraries: ['3.54.0', '1.3.1'],
};
const LIBRARIES = ['3.55.0', '1.4'];
const SUITES = { test_sqlite3: 500, test_zlib: 80, test_lzma: 120, test_gzip: 75 };
const STREAMS = 36;

const here = import.meta.dirname;
const root = resolve(here, '../../..');
const at = process.argv.indexOf('--tarball');
const tarball = at > 0 ? process.argv[at + 1] : undefined;
assert.ok(tarball, 'usage: libraries.mjs --tarball <package.tgz>');
const meta = JSON.parse(readFileSync(join(here, '../cert/meta.json'), 'utf8'));
const pin = (name) => {
  const spec = meta.needsInstall.find((s) => s.startsWith(`@ai-ecoverse/${name}@`));
  assert.ok(spec, `cert/meta.json needsInstall pins @ai-ecoverse/${name}`);
  return spec;
};
const recipe = (field) => execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasix-python', '--field', field], { encoding: 'utf8' }).trim();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const said = (r) => `rc=${r.status}\n${r.stdout.slice(-3000)}\n${r.stderr.slice(-6000)}`;

const work = mkdtempSync(join(tmpdir(), 'wasix-python-libraries-'));
const kernels = [];

function fetched(url, sha, file) {
  const to = join(work, file);
  execFileSync('curl', ['-fsSL', '--retry', '3', url, '-o', to], { stdio: ['ignore', 'ignore', 'inherit'] });
  assert.equal(sha256(readFileSync(to)), sha, `sha256 of ${url}`);
  return to;
}

function unpacked(tgz, dir, ...members) {
  mkdirSync(join(work, dir));
  execFileSync('tar', ['xzf', resolve(tgz), '-C', join(work, dir), '--strip-components=1', ...members]);
  return join(work, dir);
}

async function copy(kernel, from, to) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) await copy(kernel, p, `${to}/${name}`);
    else await kernel.writeFile(`${to}/${name}`, readFileSync(p));
  }
}

async function boot(scope, python) {
  const { createNodeKernel } = await import(pathToFileURL(join(scope, 'slicc-kernel/dist/node.js')).href);
  const kernel = await createNodeKernel({ users: 'enforce' });
  kernels.push(kernel);
  for (const name of ['wasm-bash', 'wasm-coreutils']) await copy(kernel, join(scope, name), `/node_modules/@ai-ecoverse/${name}`);
  await copy(kernel, python, '/node_modules/@ai-ecoverse/wasix-python');
  const { version } = JSON.parse(readFileSync(join(python, 'package.json'), 'utf8'));
  return { kernel, version };
}

async function step(side, name, dir, status = 0) {
  const r = await side.kernel.run(['python3', '/tmp/library-data.py', name, dir], { cwd: '/tmp' });
  assert.equal(r.status, status, `${side.version}: ${name} ${dir}: ${said(r)}`);
  return status ? undefined : r.stdout.trim() && JSON.parse(r.stdout);
}

async function files(side, dir) {
  const r = await side.kernel.run(['ls', '-A', dir], { cwd: '/tmp' });
  assert.equal(r.status, 0, said(r));
  return r.stdout.trim().split('\n');
}

async function hand(from, to, dir, names) {
  const made = await to.kernel.run(['mkdir', '-p', dir], { cwd: '/tmp' });
  assert.equal(made.status, 0, said(made));
  for (const name of names) await to.kernel.writeFile(`${dir}/${name}`, await from.kernel.readFile(`${dir}/${name}`));
}

function sound(notes, count, message) {
  const { integrity, quick, foreign, rtree, user_version: user, journal, wal } = notes;
  assert.deepEqual(
    { integrity, quick, foreign, rtree, user, journal, wal, notes: notes.notes },
    { integrity: 'ok', quick: 'ok', foreign: [], rtree: 'ok', user: 7, journal: 'delete', wal: 'delete', notes: count },
    message,
  );
}

async function exchange(writer, reader, libraries) {
  const dir = `/tmp/by-${writer.version}`;
  const what = `${reader.version} reading what ${writer.version} wrote`;
  const made = await writer.kernel.run(['mkdir', '-p', dir], { cwd: '/tmp' });
  assert.equal(made.status, 0, said(made));
  assert.deepEqual((await step(writer, 'write', dir)).versions, libraries.writer, `${writer.version}'s SQLite and zlib`);
  const { notes: written } = await step(writer, 'look', dir);
  sound(written, 300, `${writer.version}'s own database`);
  assert.deepEqual([written.jsonb[0], written.tree, ...written.words.slice(0, 3)], [300, 300, 200, 300, [[7, 'note-006 <python> größe 36']]], `${writer.version}'s JSON and FTS5 rows`);
  await step(writer, 'crash', dir, 9);
  const names = await files(writer, dir);
  assert.ok(names.includes('hot.db-journal'), `${writer.version} killed in a transaction leaves a journal: ${names.join(' ')}`);
  await hand(writer, reader, dir, names);
  const read = await step(reader, 'read', dir);
  assert.deepEqual(read.versions, libraries.reader, `${reader.version}'s SQLite and zlib`);
  assert.deepEqual(Object.entries(read.streams).filter(([, ok]) => !ok), [], `${what}: compressed streams`);
  assert.equal(Object.keys(read.streams).length, STREAMS, `${what}: compressed streams checked`);
  assert.deepEqual(read.hot, { 'journal before': true, rows: true, integrity: 'ok', 'journal after': false }, `${what}: the interrupted transaction is rolled back`);
  assert.equal(read['wal file'], 'SQLITE_NOTADB: file is not a database', `${what}: a database in WAL mode (SQLite is built without WAL)`);
  assert.deepEqual(read.notes, written, `${what}: the database`);
  await step(reader, 'change', dir);
  const { notes: changed } = await step(reader, 'look', dir);
  sound(changed, 300, `${reader.version} after changing ${writer.version}'s database`);
  assert.notDeepEqual(changed, written);
  await hand(reader, writer, dir, ['notes.db']);
  assert.deepEqual((await step(writer, 'look', dir)).notes, changed, `${writer.version} reading its database after ${reader.version} changed it`);
  console.log(`ok ${what}: ${STREAMS} zlib, gzip, xz, bzip2, zip and tar streams, an interrupted transaction, and a database with FTS5, JSON, JSONB and R*Tree, changed and read back`);
}

try {
  const scope = join(work, 'npm/node_modules/@ai-ecoverse');
  mkdirSync(join(work, 'npm'));
  execFileSync('npm', ['install', '--prefix', join(work, 'npm'), '--no-fund', '--no-audit', '--silent', meta.kernel, pin('wasm-bash'), pin('wasm-coreutils')], { stdio: ['ignore', 'ignore', 'inherit'] });
  const previous = fetched(`https://registry.npmjs.org/@ai-ecoverse/wasix-python/-/wasix-python-${PREVIOUS.version}.tgz`, PREVIOUS.sha256, 'previous.tgz');
  const old = await boot(scope, unpacked(previous, 'previous'));
  const now = await boot(scope, unpacked(tarball, 'package'));
  const script = readFileSync(join(here, 'library-data.py'));
  for (const { kernel } of [old, now]) await kernel.writeFile('/tmp/library-data.py', script);
  await exchange(old, now, { writer: PREVIOUS.libraries, reader: LIBRARIES });
  await exchange(now, old, { writer: LIBRARIES, reader: PREVIOUS.libraries });

  const release = recipe('version');
  const source = fetched(recipe('source.url').replaceAll('{{version}}', release), recipe('source.sha256'), 'cpython.tgz');
  const tests = unpacked(source, 'cpython', `Python-${release}/Lib/test`);
  await copy(now.kernel, join(tests, 'Lib/test'), '/tmp/cpython/test');
  for (const fork of ['', 'true']) {
    const binary = fork ? 'python-fork.wasm' : 'python.wasm';
    for (const [suite, least] of Object.entries(SUITES)) {
      const r = await now.kernel.run(['python3', '-m', 'unittest', `test.${suite}`], { cwd: '/tmp', env: { PYTHONPATH: '/tmp/cpython', ...(fork && { PYTHON_FORK: fork }) } });
      const [, ran] = /^Ran (\d+) tests in /m.exec(r.stderr) ?? [];
      assert.ok(r.status === 0 && Number(ran) >= least && /^OK\b/m.test(r.stderr), `CPython ${release}'s ${suite} on ${binary}: ${said(r)}`);
      if (suite === 'test_sqlite3') assert.match(r.stdout + r.stderr, new RegExp(`testing with SQLite version ${LIBRARIES[0].replaceAll('.', '\\.')}$`, 'm'));
      console.log(`ok CPython ${release}'s ${suite} on ${binary}: ${ran} tests, ${/^OK.*$/m.exec(r.stderr)[0]}`);
    }
  }
  console.log(`wasix-python ${now.version} on ${meta.kernel}: data moves to and from ${old.version}, and CPython's own tests of the libraries pass`);
} finally {
  for (const kernel of kernels) kernel.terminate();
  rmSync(work, { recursive: true, force: true });
}
