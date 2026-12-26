import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCb, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { basename, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const execFile = promisify(execFileCb);
const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(scripts, '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const good = (file) => `pinned bytes of ${file}\n`;
const BAD = 'other bytes\n';
const KERNEL = 'https://mirrors.kernel.org/gnu/';
const FTPMIRROR = 'https://ftpmirror.gnu.org/gnu/';
const FTP = 'https://ftp.gnu.org/gnu/';
const DEADLINE = 20000;
const COPIED = ['refresh-recipe-sha.mjs', 'read-recipe.mjs', 'source-tree.mjs', 'recipe-env.mjs', 'build-common.sh'];

let server;
let silent;
let dialed = 0;
const held = new Set();
let home;
let env;
let hosts = {};
let hits = [];
before(async () => {
  server = createServer((req, res) => {
    const [, host, ...rest] = req.url.split('/');
    hits.push(host);
    const mode = hosts[host];
    if (mode === 'dead') req.socket.destroy();
    else if (mode === 'good') res.writeHead(200).end(good(rest.at(-1)));
    else if (mode === 'bad') res.writeHead(200).end(BAD);
    else if (mode === 'slow') trickle(res, good(rest.at(-1)));
    else res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  silent = createTcpServer((socket) => {
    dialed++;
    held.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => held.delete(socket));
  });
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  home = mkdtempSync(join(tmpdir(), 'gnu-mirrors-home-'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const curl = execFileSync('bash', ['-c', 'command -v curl'], { encoding: 'utf8' }).trim();
  writeFileSync(
    join(bin, 'curl'),
    [
      '#!/usr/bin/env bash',
      '[[ -z "${CURL_LOG:-}" ]] || echo "$*" >>"$CURL_LOG"',
      'a=()',
      'for x in "$@"; do',
      '  h="$(cut -d/ -f3 <<<"$x")"',
      '  case "$x" in',
      `    https://*) if [[ " \${CURL_SILENT:-} " == *" $h "* ]]; then a+=("https://127.0.0.1:${silent.address().port}/"); elif [[ " \${CURL_STALLED:-} " == *" $h "* ]]; then a+=("http://127.0.0.1:${silent.address().port}/"); else a+=("http://127.0.0.1:${server.address().port}/\${x#https://}"); fi ;;`,
      '    *) a+=("$x") ;;',
      '  esac',
      'done',
      `exec ${JSON.stringify(curl)} "\${a[@]}"`,
      '',
    ].join('\n')
  );
  chmodSync(join(bin, 'curl'), 0o755);
  env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    RECIPE_SHA_BASE: '',
    HOMESCOOP_FETCH_RETRY: '0',
  };
});
after(() => {
  for (const socket of held) socket.destroy();
  silent.close();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

function serve(map) {
  hosts = map;
  hits = [];
  dialed = 0;
}

function trickle(res, text) {
  res.writeHead(200, { 'content-length': text.length });
  let at = 0;
  const timer = setInterval(() => {
    res.write(text.slice(at, at + 2));
    at += 2;
    if (at >= text.length) res.end();
  }, 200);
  res.on('close', () => clearInterval(timer));
}

async function run(cmd, args, opts) {
  try {
    const { stdout, stderr } = await execFile(cmd, args, { encoding: 'utf8', env, maxBuffer: 1 << 24, ...opts });
    return { status: 0, stdout, stderr };
  } catch (e) {
    return { status: e.code ?? 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();

function recipe({ version = '1.0', url = `${KERNEL}fx/fx-{{version}}.tar.gz`, mirrors = [], extra = `${KERNEL}extra/extra-{{version}}.tar.gz` } = {}) {
  const file = (u, v) => basename(u).replace('{{version}}', v);
  return [
    'name: fx',
    'builder: host',
    `version: "${version}"`,
    'source:',
    `  url: "${url}"`,
    `  sha256: "${sha(good(file(url, version)))}"`,
    ...(mirrors.length ? ['  mirrors:', ...mirrors.map((m) => `    - "${m}"`)] : []),
    'sources:',
    '  extra:',
    '    version: "2.0"',
    `    url: "${extra}"`,
    `    sha256: "${sha(good(file(extra, '2.0')))}"`,
    '',
  ].join('\n');
}

function repo(base, head = base) {
  const dir = mkdtempSync(join(tmpdir(), 'gnu-mirrors-'));
  mkdirSync(join(dir, 'scripts'));
  for (const f of COPIED) copyFileSync(join(scripts, f), join(dir, 'scripts', f));
  mkdirSync(join(dir, 'packages/fx'), { recursive: true });
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'packages/fx/recipe.yaml'), base);
  git(dir, 'add', '--', ...COPIED.map((f) => `scripts/${f}`), 'packages/fx/recipe.yaml');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'checkout', '-qb', 'pr');
  writeFileSync(join(dir, 'packages/fx/recipe.yaml'), head);
  git(dir, 'add', '--', 'packages/fx/recipe.yaml');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
  return {
    dir,
    env: (...a) => execFileSync(process.execPath, [join(dir, 'scripts/recipe-env.mjs'), 'fx', ...a], { encoding: 'utf8', env }),
    refresh: (extra = {}) =>
      run(process.execPath, [join(dir, 'scripts/refresh-recipe-sha.mjs'), 'fx', '--base', 'main'], { cwd: dir, env: { ...env, ...extra }, timeout: 90000 }),
    fetch: (source, extra = {}) => {
      const work = join(dir, 'work');
      mkdirSync(work, { recursive: true });
      const [load, url, pin] = source ? [`fx --source ${source}`, '$EXTRA_URL', '$EXTRA_SHA'] : ['fx', '$SRC_URL', '$SRC_SHA'];
      const script = [
        'set -euo pipefail',
        `export HOMESCOOP_ROOT=${JSON.stringify(dir)} HOMESCOOP_WORK=${JSON.stringify(work)} PREFIX=${JSON.stringify(join(work, 'prefix'))}`,
        'source "$HOMESCOOP_ROOT/scripts/build-common.sh"',
        `homescoop_load_recipe ${load}`,
        `homescoop_fetch "${url}" "${pin}" "$WORK/got.tar.gz"`,
        'cat "$WORK/got.tar.gz"',
      ].join('\n');
      return run('bash', ['-c', script], { cwd: dir, env: { ...env, ...extra }, timeout: DEADLINE });
    },
    read: () => readFileSync(join(dir, 'packages/fx/recipe.yaml'), 'utf8'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function mirrorsFor(out, pin) {
  const m = new RegExp(`^export HOMESCOOP_MIRRORS_${pin}='([^']*)'$`, 'm').exec(out);
  return m ? m[1].split('\n') : [];
}

test('recipe-env: a mirrors.kernel.org/gnu source and sources: entry get ftpmirror.gnu.org, then ftp.gnu.org, after the listed mirrors', () => {
  const f = repo(recipe({ mirrors: ['https://example.org/fx-{{version}}.tar.gz'] }));
  try {
    for (const out of [f.env(), f.env('--source', 'extra')]) {
      assert.deepEqual(mirrorsFor(out, sha(good('fx-1.0.tar.gz'))), [
        'https://example.org/fx-1.0.tar.gz',
        `${FTPMIRROR}fx/fx-1.0.tar.gz`,
        `${FTP}fx/fx-1.0.tar.gz`,
      ]);
      assert.deepEqual(mirrorsFor(out, sha(good('extra-2.0.tar.gz'))), [`${FTPMIRROR}extra/extra-2.0.tar.gz`, `${FTP}extra/extra-2.0.tar.gz`]);
    }
  } finally {
    f.cleanup();
  }
});

test('recipe-env: a mirror the recipe lists on a GNU host keeps its place, and that host is not added again', () => {
  const f = repo(recipe({ mirrors: ['https://ftpmirror.gnu.org/fx/fx-{{version}}.tar.gz'] }));
  try {
    assert.deepEqual(mirrorsFor(f.env(), sha(good('fx-1.0.tar.gz'))), ['https://ftpmirror.gnu.org/fx/fx-1.0.tar.gz', `${FTP}fx/fx-1.0.tar.gz`]);
  } finally {
    f.cleanup();
  }
});

test('recipe-env: a source that is not on mirrors.kernel.org/gnu gets no derived mirrors', () => {
  for (const url of ['https://example.org/fx-{{version}}.tar.gz', 'https://mirrors.kernel.org/pub/linux/utils/fx/fx-{{version}}.tar.gz', `${FTP}fx/fx-{{version}}.tar.gz`]) {
    const extra = url.replace('fx-{{version}}', 'extra-{{version}}');
    const bare = repo(recipe({ url, extra }));
    const listed = repo(recipe({ url, extra, mirrors: ['https://example.net/fx-{{version}}.tar.gz'] }));
    try {
      const out = bare.env();
      assert.doesNotMatch(out, /HOMESCOOP_MIRRORS_/, url);
      assert.deepEqual(mirrorsFor(listed.env(), sha(good('fx-1.0.tar.gz'))), ['https://example.net/fx-1.0.tar.gz'], url);
    } finally {
      bare.cleanup();
      listed.cleanup();
    }
  }
});

test('homescoop_fetch: a dead mirrors.kernel.org url falls back to ftpmirror.gnu.org', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'good', 'ftp.gnu.org': 'good' });
    const r = await f.fetch();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`source: fx from mirror ${FTPMIRROR}fx/fx-1.0.tar.gz (sha256 match)`), r.stdout);
    assert.ok(r.stdout.endsWith(good('fx-1.0.tar.gz')), r.stdout);
    assert.deepEqual(hits, ['mirrors.kernel.org', 'ftpmirror.gnu.org']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a derived mirror with the wrong bytes is rejected, and the next one with the pinned bytes is kept', async () => {
  const f = repo(recipe());
  try {
    for (const [source, file] of [[null, 'fx/fx-1.0.tar.gz'], ['extra', 'extra/extra-2.0.tar.gz']]) {
      serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'bad', 'ftp.gnu.org': 'good' });
      rmSync(join(f.dir, 'work'), { recursive: true, force: true });
      const r = await f.fetch(source);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.stderr.includes(`homescoop_fetch: mirror ${FTPMIRROR}${file} has sha256 ${sha(BAD)}, not the pin`), r.stderr);
      assert.ok(r.stdout.includes(`from mirror ${FTP}${file} (sha256 match)`), r.stdout);
      assert.ok(r.stdout.endsWith(good(basename(file))), r.stdout);
    }
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a dead mirrors.kernel.org url fails when no GNU mirror has the pinned bytes', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'bad', 'ftp.gnu.org': 'bad' });
    const r = await f.fetch();
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, /homescoop_fetch: download failed/);
    assert.doesNotMatch(r.stdout, /source: fx from mirror/);
    assert.deepEqual(hits, ['mirrors.kernel.org', 'ftpmirror.gnu.org', 'ftp.gnu.org']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a url that answers 200 with other bytes falls back to the mirror with the pinned bytes (homescoop#2842)', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'bad', 'ftpmirror.gnu.org': 'dead', 'ftp.gnu.org': 'good' });
    const r = await f.fetch();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stderr.includes(`homescoop_fetch: ${KERNEL}fx/fx-1.0.tar.gz has sha256 ${sha(BAD)}, not the pin`), r.stderr);
    assert.ok(r.stdout.includes(`source: fx from mirror ${FTP}fx/fx-1.0.tar.gz (sha256 match)`), r.stdout);
    assert.ok(r.stdout.endsWith(good('fx-1.0.tar.gz')), r.stdout);
    assert.deepEqual(readdirSync(join(f.dir, 'work')).filter((name) => name.startsWith('got')), ['got.tar.gz']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a url and mirrors that all have other bytes fail as a sha256 mismatch of the url (homescoop#2842)', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'bad', 'ftpmirror.gnu.org': 'bad', 'ftp.gnu.org': 'dead' });
    const r = await f.fetch();
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, /homescoop_fetch: sha256 mismatch for /);
    assert.ok(r.stderr.includes(`URL: ${KERNEL}fx/fx-1.0.tar.gz`), r.stderr);
    assert.doesNotMatch(r.stderr, /^homescoop_fetch: download failed/m);
    assert.deepEqual(hits, ['mirrors.kernel.org', 'ftpmirror.gnu.org', 'ftp.gnu.org']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a url with the pinned bytes tries no mirror', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'good', 'ftpmirror.gnu.org': 'good', 'ftp.gnu.org': 'good' });
    const r = await f.fetch();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(hits, ['mirrors.kernel.org']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a dead url that is not on mirrors.kernel.org/gnu tries no GNU mirror', async () => {
  const f = repo(recipe({ url: 'https://example.org/fx-{{version}}.tar.gz' }));
  try {
    serve({ 'example.org': 'dead', 'ftpmirror.gnu.org': 'good', 'ftp.gnu.org': 'good' });
    const r = await f.fetch();
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, /homescoop_fetch: download failed/);
    assert.deepEqual(hits, ['example.org']);
  } finally {
    f.cleanup();
  }
});

for (const [label, how, limits] of [
  ['never answers the TLS handshake', 'CURL_SILENT', { HOMESCOOP_FETCH_CONNECT_TIMEOUT: '2', HOMESCOOP_FETCH_STALL_TIMEOUT: '600' }],
  ['accepts the request and then sends nothing', 'CURL_STALLED', { HOMESCOOP_FETCH_CONNECT_TIMEOUT: '600', HOMESCOOP_FETCH_STALL_TIMEOUT: '2' }],
]) {
  test(`homescoop_fetch: a url and a mirror whose server ${label} are given up, and the next mirror stands in (homescoop#2687)`, async () => {
    const f = repo(recipe());
    try {
      serve({ 'ftp.gnu.org': 'good' });
      const start = Date.now();
      const r = await f.fetch(null, { ...limits, [how]: 'mirrors.kernel.org ftpmirror.gnu.org' });
      const took = Date.now() - start;
      assert.equal(r.status, 0, `${took} ms: ${r.stdout}${r.stderr}`);
      assert.ok(took < DEADLINE, `took ${took} ms`);
      assert.equal(dialed, 2);
      assert.ok(r.stderr.includes(`homescoop_fetch: mirror download failed (${FTPMIRROR}fx/fx-1.0.tar.gz, curl exit 28)`), r.stderr);
      assert.ok(r.stdout.includes(`source: fx from mirror ${FTP}fx/fx-1.0.tar.gz (sha256 match)`), r.stdout);
      assert.ok(r.stdout.endsWith(good('fx-1.0.tar.gz')), r.stdout);
      assert.deepEqual(hits, ['ftp.gnu.org']);
    } finally {
      f.cleanup();
    }
  });
}

test('homescoop_fetch: a download of 10 bytes a second that outlasts the stall timeout is not cut off (homescoop#2687)', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'slow' });
    const start = Date.now();
    const r = await f.fetch(null, { HOMESCOOP_FETCH_STALL_TIMEOUT: '2' });
    const took = Date.now() - start;
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(took > 3000 && took < DEADLINE, `took ${took} ms`);
    assert.ok(r.stdout.endsWith(good('fx-1.0.tar.gz')), r.stdout);
    assert.deepEqual(hits, ['mirrors.kernel.org']);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: by default the url and every mirror get 20 s to connect and 60 s without a byte (homescoop#2687)', async () => {
  const f = repo(recipe());
  try {
    serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'dead', 'ftp.gnu.org': 'good' });
    const log = join(f.dir, 'curl.log');
    const r = await f.fetch(null, { CURL_LOG: log, HOMESCOOP_FETCH_CONNECT_TIMEOUT: '', HOMESCOOP_FETCH_STALL_TIMEOUT: '' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(calls.length, 3, calls.join('\n'));
    for (const call of calls) assert.match(call, / --connect-timeout 20 --speed-limit 1 --speed-time 60 /);
  } finally {
    f.cleanup();
  }
});

test('homescoop_fetch: a failed connection or transfer names the network, and an HTTP 404 names source.url (homescoop#2687)', async () => {
  const f = repo(recipe({ url: 'https://example.org/fx-{{version}}.tar.gz' }));
  const network = /this is probably the network or the server, not the recipe/;
  const wrongUrl = /Check that source\.url derives from/;
  try {
    for (const [hosted, extra, exit, says, not] of [
      [{ 'example.org': 'dead' }, {}, '5[26]', network, wrongUrl],
      [{}, { CURL_STALLED: 'example.org', HOMESCOOP_FETCH_STALL_TIMEOUT: '2' }, '28', network, wrongUrl],
      [{}, {}, '22', wrongUrl, network],
    ]) {
      serve(hosted);
      const r = await f.fetch(null, extra);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stderr, new RegExp(`homescoop_fetch: download failed \\(https://example\\.org/fx-1\\.0\\.tar\\.gz, curl exit ${exit}\\)`));
      assert.match(r.stderr, says);
      assert.doesNotMatch(r.stderr, not);
    }
  } finally {
    f.cleanup();
  }
});

test('refresh-recipe-sha: a dead mirrors.kernel.org url passes from the GNU mirror with the pinned bytes, nothing written', async () => {
  const text = recipe();
  const f = repo(text);
  try {
    serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'bad', 'ftp.gnu.org': 'good' });
    const r = await f.refresh();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`mirror ${FTPMIRROR}fx/fx-1.0.tar.gz: sha256 ${sha(BAD)} does not match the pin`), r.stdout);
    assert.ok(r.stdout.includes(`source: fx from mirror ${FTP}fx/fx-1.0.tar.gz (sha256 match)`), r.stdout);
    assert.ok(r.stdout.includes(`source: fx/extra from mirror ${FTP}extra/extra-2.0.tar.gz (sha256 match)`), r.stdout);
    assert.match(r.stdout, /recipe-sha: PASS 1 recipe/);
    assert.equal(f.read(), text);
  } finally {
    f.cleanup();
  }
});

test('refresh-recipe-sha: a mirrors.kernel.org that never answers gives up after its 20 s connect timeout, and the GNU mirror stands in', async () => {
  const text = recipe({ extra: 'https://example.org/extra-{{version}}.tar.gz' });
  const f = repo(text);
  try {
    serve({ 'ftpmirror.gnu.org': 'good', 'example.org': 'good' });
    const start = Date.now();
    const r = await f.refresh({ CURL_SILENT: 'mirrors.kernel.org' });
    const took = Date.now() - start;
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`source: fx from mirror ${FTPMIRROR}fx/fx-1.0.tar.gz (sha256 match)`), r.stdout);
    assert.match(r.stdout, /recipe-sha: PASS 1 recipe/);
    assert.ok(took >= 19000 && took < 60000, `took ${took} ms`);
    assert.equal(f.read(), text);
  } finally {
    f.cleanup();
  }
});

test('refresh-recipe-sha: a version bump never takes its pin from a GNU mirror', async () => {
  const head = recipe({ version: '1.1' });
  const f = repo(recipe(), head);
  try {
    serve({ 'mirrors.kernel.org': 'dead', 'ftpmirror.gnu.org': 'good', 'ftp.gnu.org': 'good' });
    const r = await f.refresh();
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stdout, /recipe-sha: FAIL fx: .*mirrors can't stand in: the url changed against main/);
    assert.doesNotMatch(r.stdout, /source: fx from mirror/);
    assert.equal(f.read(), head);
  } finally {
    f.cleanup();
  }
});

test('every recipe source on mirrors.kernel.org/gnu has ftpmirror.gnu.org and ftp.gnu.org mirrors for its pin (homescoop#2684)', () => {
  const names = readdirSync(join(root, 'packages')).filter((n) => {
    try {
      return readFileSync(join(root, 'packages', n, 'recipe.yaml'), 'utf8').includes(KERNEL);
    } catch {
      return false;
    }
  });
  let checked = 0;
  for (const name of names) {
    const r = JSON.parse(execFileSync(process.execPath, [join(scripts, 'read-recipe.mjs'), name, '--json'], { encoding: 'utf8', env }));
    const out = execFileSync(process.execPath, [join(scripts, 'recipe-env.mjs'), name], { encoding: 'utf8', env });
    for (const s of [r.source, ...Object.values(r.sources || {})]) {
      if (!s || !String(s.url || '').startsWith(KERNEL)) continue;
      const v = String(s.version || r.version);
      const path = String(s.url).slice(KERNEL.length).replaceAll('{{version}}', v);
      const mirrors = mirrorsFor(out, String(s.sha256).toLowerCase());
      assert.ok(mirrors.some((m) => new URL(m).host === 'ftpmirror.gnu.org'), `${name} ${path}: ${mirrors.join(' ')}`);
      assert.equal(mirrors.at(-1), `${FTP}${path}`, `${name}: ${mirrors.join(' ')}`);
      checked++;
    }
  }
  assert.ok(checked >= 20, `${names.length} recipes, ${checked} sources`);
});
