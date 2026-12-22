import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCb, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { bodyKind, isSourceBody } from '../source-tree.mjs';

const execFile = promisify(execFileCb);
const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', RECIPE_SHA_BASE: '', HOMESCOOP_FETCH_RETRY: '0' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env });

const SOURCE = gzipSync('the pinned source');
const OTHER = gzipSync('another archive');
const SECRET = 'nonce-7f3a91';
const page = (n) => `<!DOCTYPE html>\n<html><head><title>One moment</title></head><body>${SECRET} ${n}</body></html>\n`;
const LICENCE = 'Permission is granted.\n';

let server;
let origin;
let asked;
const count = (dir) => asked.filter((d) => d === dir).length;
before(async () => {
  server = createServer((req, res) => {
    const dir = req.url.split('/')[1];
    asked.push(dir);
    const html = () => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(asked.length));
    const archive = (b) => res.writeHead(200, { 'content-type': 'application/x-gzip' }).end(b);
    if (dir === 'page') html();
    else if (dir === 'once') count('once') === 1 ? html() : archive(SOURCE);
    else if (dir === 'then-other') count('then-other') === 1 ? html() : archive(OTHER);
    else if (dir === 'source') archive(SOURCE);
    else if (dir === 'other') archive(OTHER);
    else if (dir === 'text') res.writeHead(200, { 'content-type': 'text/plain' }).end(`${SECRET} try later\n`);
    else if (dir === 'empty') res.writeHead(200).end();
    else if (dir === 'licence') res.writeHead(200, { 'content-type': 'text/plain' }).end(LICENCE);
    else res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  asked = [];
});

const recipe = ({ version = '1.0', dir, file = 'fx-{{version}}.tar.gz', pin = sha(SOURCE), mirrors = [], extra = [] }) =>
  [
    'name: fx',
    'builder: host',
    `version: "${version}"`,
    'source:',
    `  url: "${origin}/${dir}/${file}"`,
    `  sha256: "${pin}"`,
    ...(mirrors.length ? ['  mirrors:', ...mirrors.map((m) => `    - "${origin}/${m}/${file}"`)] : []),
    ...extra,
    '',
  ].join('\n');

async function refresh({ base, head }, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-sha-page-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    for (const f of ['refresh-recipe-sha.mjs', 'read-recipe.mjs', 'source-tree.mjs']) copyFileSync(join(scripts, f), join(dir, 'scripts', f));
    mkdirSync(join(dir, 'packages/fx'), { recursive: true });
    const path = join(dir, 'packages/fx/recipe.yaml');
    git(dir, 'init', '-q');
    if (base) {
      writeFileSync(path, base);
      git(dir, 'add', '--', 'packages/fx/recipe.yaml');
    }
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
    git(dir, 'checkout', '-qb', 'pr');
    writeFileSync(path, head);
    git(dir, 'add', '--', 'packages/fx/recipe.yaml');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
    let r;
    try {
      r = { status: 0, ...(await execFile(process.execPath, [join(dir, 'scripts/refresh-recipe-sha.mjs'), 'fx', '--base', 'main', ...args], { cwd: dir, encoding: 'utf8', env })) };
    } catch (e) {
      r = { status: e.code ?? 1, stdout: e.stdout || '', stderr: e.stderr || '' };
    }
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET), 'the body is never printed');
    return { ...r, text: readFileSync(path, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const same = (o) => ({ base: recipe(o), head: recipe(o) });
const verdict = (r) => /^recipe-sha: .*$/m.exec(r.stdout)?.[0] ?? r.stdout + r.stderr;

test('an HTML page for an unchanged URL is tried again, then fails with its size, content type and kind', async () => {
  const job = same({ dir: 'page' });
  const r = await refresh(job);
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(
    verdict(r),
    /^recipe-sha: FAIL fx: \S+ changed bytes for an unchanged URL \(pinned [0-9a-f]{64}, got [0-9a-f]{64}\): \d+ bytes, content type text\/html; charset=utf-8, an HTML page, not an archive\. .*the server sent something other than the source, twice/
  );
  assert.ok(verdict(r).includes(`: ${Buffer.byteLength(page(2))} bytes,`), verdict(r));
  assert.equal(count('page'), 2);
  assert.equal(r.text, job.head);
});

test('a page once, then the pinned archive: PASS', async () => {
  const job = same({ dir: 'once' });
  const r = await refresh(job, '--verify-repack', '--verify-tree');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /not the source: \d+ bytes, content type text\/html/);
  assert.match(r.stdout, /sha256 unchanged/);
  assert.equal(count('once'), 2);
  assert.equal(r.text, job.head);
});

test('a page twice: a mirror with the pinned bytes stands in, any other mirror is rejected with its details', async () => {
  const job = same({ dir: 'page', mirrors: ['text', 'other', 'source'] });
  const r = await refresh(job);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /mirror \S+\/text\/\S+: sha256 .* does not match the pin [0-9a-f]{64} \(\d+ bytes, content type text\/plain, text, not an archive\); rejected/);
  assert.match(r.stdout, /mirror \S+\/other\/\S+: sha256 .* does not match the pin [0-9a-f]{64} \(\d+ bytes, content type application\/x-gzip, a gzip archive\); rejected/);
  assert.ok(r.stdout.includes(`source: fx from mirror ${origin}/source/fx-1.0.tar.gz (sha256 match)`), r.stdout);
  assert.doesNotMatch(r.stdout, /source: fx from url/);
  assert.equal(r.text, job.head);
});

test('a page twice and no mirror with the pinned bytes: FAIL, nothing written', async () => {
  const job = same({ dir: 'page', mirrors: ['other'] });
  const r = await refresh(job);
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(verdict(r), /changed bytes for an unchanged URL .* an HTML page, not an archive/);
  assert.equal(r.text, job.head);
});

test('a repack\'s source: a page is tried again, and the failure says what came', async () => {
  const job = same({ dir: 'page', extra: ['repack:', '  from: "1.0-1"'] });
  const r = await refresh(job, '--verify-repack');
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(verdict(r), /recipe sha256 [0-9a-f]{64} != downloaded [0-9a-f]{64} for \S+ \(\d+ bytes, content type text\/html; charset=utf-8, an HTML page, not an archive\)/);
  assert.equal(count('page'), 2);
});

test('a real archive with other bytes fails at once: no second try, no mirror', async () => {
  for (const mirrors of [[], ['source']]) {
    asked = [];
    const job = same({ dir: 'other', mirrors });
    const r = await refresh(job);
    assert.notEqual(r.status, 0, r.stdout);
    assert.ok(verdict(r).includes(`got ${sha(OTHER)}): ${OTHER.length} bytes, content type application/x-gzip, a gzip archive. `), verdict(r));
    assert.match(verdict(r), /the upstream bytes moved under the pin/);
    assert.deepEqual(asked, ['other']);
    assert.equal(r.text, job.head);
  }
});

test('a page, then a real archive with other bytes: FAIL, and the mirror is not asked', async () => {
  const job = same({ dir: 'then-other', mirrors: ['source'] });
  const r = await refresh(job);
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(verdict(r), /changed bytes for an unchanged URL .*a gzip archive\. .*the upstream bytes moved under the pin/);
  assert.deepEqual(asked, ['then-other', 'then-other']);
  assert.equal(r.text, job.head);
});

test('a version bump or a new package never pins what is not the source', async () => {
  for (const [dir, what] of [['page', 'an HTML page, not an archive'], ['text', 'text, not an archive'], ['empty', 'empty']]) {
    for (const [label, base, pin, mirrors] of [
      ['bump', recipe({ dir }), sha(SOURCE), []],
      ['bump with a mirror', recipe({ dir, mirrors: ['source'] }), sha(SOURCE), ['source']],
      ['new package', null, '', []],
    ]) {
      const head = recipe({ version: '1.1', dir, pin, mirrors });
      const r = await refresh({ base, head });
      assert.notEqual(r.status, 0, `${label} ${dir}: ${r.stdout}`);
      assert.match(verdict(r), new RegExp(`recipe-sha: FAIL fx: \\S+/${dir}/fx-1\\.1\\.tar\\.gz is not the source: .*${what}.*can't become the pin\\. Nothing was written`), `${label} ${dir}`);
      assert.equal(r.text, head, `${label} ${dir}`);
    }
  }
});

test('a text source: a page never becomes its pin, its own text still does', async () => {
  const file = 'LICENSE-{{version}}.txt';
  const bump = (dir) => ({ base: recipe({ dir, file, pin: 'a'.repeat(64) }), head: recipe({ version: '1.1', dir, file, pin: 'a'.repeat(64) }) });
  const bad = await refresh(bump('page'));
  assert.notEqual(bad.status, 0, bad.stdout);
  assert.match(verdict(bad), /LICENSE-1\.1\.txt is not the source: .*an HTML page/);
  const good = await refresh(bump('licence'));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.ok(good.text.includes(`sha256: "${sha(LICENCE)}"`), good.text);
  assert.equal(count('licence'), 1);
});

test('bodyKind and isSourceBody', () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-kind-'));
  try {
    const tar = Buffer.alloc(512);
    tar.write('fx/', 0);
    tar.write('ustar', 257);
    const long = Buffer.concat([Buffer.alloc(4095, 'a'), Buffer.from('é and more')]);
    for (const [bytes, what, archive, forTarball, forText] of [
      [SOURCE, 'a gzip archive', true, true, true],
      [Buffer.from('fd377a585a000004', 'hex'), 'an xz archive', true, true, true],
      [Buffer.from('BZh91AY'), 'a bzip2 archive', true, true, true],
      [Buffer.from('28b52ffd0000', 'hex'), 'a zstd archive', true, true, true],
      [Buffer.from('504b03041400', 'hex'), 'a zip archive', true, true, true],
      [Buffer.from('504b05060000', 'hex'), 'a zip archive', true, true, true],
      [Buffer.from('!<arch>\ndebian-binary'), 'a deb archive', true, true, true],
      [tar, 'a tar archive', true, true, true],
      [Buffer.from('\ufeff \n<!-- x -->\n<HTML lang="en">'), 'an HTML page, not an archive', false, false, false],
      [Buffer.from('<?xml version="1.0"?>\n<!DOCTYPE html>'), 'an HTML page, not an archive', false, false, false],
      [Buffer.from('{"error": "<html>"}'), 'text, not an archive', false, false, true],
      [long, 'text, not an archive', false, false, true],
      [Buffer.alloc(0), 'empty', false, false, true],
      [Buffer.from([1, 2, 3, 0, 4]), 'unrecognised binary data', null, true, true],
      [Buffer.from([0x61, 0xff, 0x62]), 'unrecognised binary data', null, true, true],
    ]) {
      const file = join(dir, 'body');
      writeFileSync(file, bytes);
      const body = bodyKind(file);
      assert.equal(body.what, what);
      assert.equal(body.archive, archive, what);
      assert.equal(body.size, bytes.length, what);
      for (const url of ['https://h/a.tar.gz', 'https://h/a.tgz?x=1', 'https://h/a.tar', 'https://h/a.whl', 'https://h/a.crate', 'https://h/a.deb', 'https://h/a.ZIP', `https://codeload.github.com/o/r/tar.gz/${'a'.repeat(40)}`]) {
        assert.equal(isSourceBody(url, body), forTarball, `${url}: ${what}`);
      }
      assert.equal(isSourceBody('https://h/LICENSE', body), forText, `LICENSE: ${what}`);
      if (body.html) assert.equal(isSourceBody('https://h/licence.html', body), true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
