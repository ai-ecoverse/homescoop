import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { refresh, repackBump } from '../renovate-refresh.mjs';
import { movedSources, ownerOf, planSourceMeta } from '../refresh-source-meta.mjs';
import { LOCK, README, planWebpkiRoots } from '../refresh-webpki-roots.mjs';
import { nextRevision } from '../npm-parity.mjs';
import { pinsIn } from '../renovate-audit.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();
const sha = (url) => createHash('sha256').update(Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.from(url)])).digest('hex');
const BRANCH = 'renovate/bundled';
const CURL = `#!/bin/sh
out=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    --connect-timeout|--retry|--retry-delay|-H|-w|-A) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
case "$url" in
  https://crates.io/*) printf '{"version":{"num":"%s","checksum":"${'c'.repeat(64)}","created_at":"2099-02-03T04:05:06Z","yanked":false}}' "\${url##*/}"; exit ;;
esac
case "$url" in
  *.whl) printf 'PK\\003\\004%s' "$url" > "$out"; exit ;;
esac
printf '\\037\\213%s' "$url" > "$out"
`;

const NCURSES = (v) => `https://mirrors.kernel.org/gnu/ncurses/ncurses-${v}.tar.gz`;
const GPGERR = (v) => `https://gnupg.org/ftp/gcrypt/libgpg-error/libgpg-error-${v}.tar.bz2`;
const manifest = (name, more = {}) => `${JSON.stringify({ name: `@x/${name}`, version: '6.68.0-9', description: `${name}.`, license: 'MIT', homescoop: { recipe: name, upstream: '6.68.0' }, ...more }, null, 2)}\n`;

const LESS = {
  'recipe.yaml': `name: less
builder: host
version: "6.68.0"
npm: "@x/less"
summary: "less 6.68.0 with ncurses 6.5 for tests"
source:
  url: "https://example.org/less-{{version}}.tar.gz"
  sha256: "${sha('https://example.org/less-6.68.0.tar.gz')}"
sources:
  ncurses:
    version: "6.5"
    url: "https://mirrors.kernel.org/gnu/ncurses/ncurses-{{version}}.tar.gz"
    sha256: "${sha(NCURSES('6.5'))}"
    mirrors:
      - "https://invisible-island.net/archives/ncurses/ncurses-6.5.tar.gz"
about:
  notes: |
    Links patches/ncurses-6.5-wasm.patch into ncurses
    6.5, then less.
`,
  'build.sh': '# ncurses 6.5 needs a native tic\nwrite_pc tinfo 6.5 -ltinfo\n',
  'package/package.json': manifest('less', { libraries: { ncurses: '6.5' } }),
  'package/README.md': '# less\n\nless 6.68.0 with ncurses 6.5, and terminfo.\n',
  'package/SOURCES.md': `| less-6.68.0.tar.gz | \`${sha('https://example.org/less-6.68.0.tar.gz')}\` |\n| ncurses-6.5.tar.gz | \`${sha(NCURSES('6.5'))}\` |\n`,
  'cert/version.mjs': "assert.match(out, /ncurses 6\\.5\\b/);\nassert.equal(v, '6.5');\n",
  'cert/meta.json': `${JSON.stringify({ checklist: ['the published build has ncurses 6.5 and its terminfo'] }, null, 2)}\n`,
  'cert/NEGATIVE.md': 'ncurses 6.5\n',
};

const GNUPG = {
  'recipe.yaml': `name: wasix-gnupg
builder: host
version: "6.68.0"
npm: "@x/wasix-gnupg"
summary: "gnupg 6.68.0 for tests"
source:
  url: "https://example.org/gnupg-{{version}}.tar.gz"
  sha256: "${sha('https://example.org/gnupg-6.68.0.tar.gz')}"
`,
  'build.sh': `LIBS=(
  "libgpg-error 1.61 ${sha(GPGERR('1.61'))}"
  "npth 1.8 ${'b'.repeat(64)}"
)
  homescoop_fetch "https://gnupg.org/ftp/gcrypt/$name/$name-$ver.tar.bz2" "$sha" \\
build_lib libgpg-error 1.61 gpgerr_prep
build_lib npth 1.8 true
`,
  'package/package.json': manifest('wasix-gnupg', { libraries: 'libgpg-error 1.61, npth 1.8 (static)' }),
  'package/README.md': '# gnupg\n',
  'package/SOURCES.md': `| gnupg-6.68.0.tar.gz | \`${sha('https://example.org/gnupg-6.68.0.tar.gz')}\` |\n| libgpg-error-1.61.tar.bz2 | \`${sha(GPGERR('1.61'))}\` |\n| npth-1.8.tar.bz2 | \`${'b'.repeat(64)}\` |\n`,
};

function repo(t, name, files, change) {
  const dir = mkdtempSync(join(tmpdir(), 'source-meta-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seed = join(dir, 'seed');
  mkdirSync(join(seed, 'scripts'), { recursive: true });
  for (const f of readdirSync(join(root, 'scripts'))) if (statSync(join(root, 'scripts', f)).isFile()) copyFileSync(join(root, 'scripts', f), join(seed, 'scripts', f));
  copyFileSync(join(root, 'renovate.json'), join(seed, 'renovate.json'));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(seed, 'packages', name, f)), { recursive: true });
    writeFileSync(join(seed, 'packages', name, f), text);
  }
  writeFileSync(join(seed, 'README.md'), '# r\n\n<!-- packages:start (generated by scripts/readme-table.mjs --write; do not edit) -->\n<!-- packages:end -->\n');
  git(seed, 'init', '-q');
  execFileSync(process.execPath, ['scripts/readme-table.mjs', '--write'], { cwd: seed, stdio: 'ignore' });
  git(seed, 'add', '--', 'scripts', 'packages', 'README.md', 'renovate.json');
  git(seed, 'commit', '-qm', 'base');
  git(seed, 'checkout', '-qb', BRANCH);
  const [file, was, now] = change;
  const path = join(seed, 'packages', name, file);
  assert.equal(readFileSync(path, 'utf8').split(was).length, 2, `${was} once in ${file}`);
  writeFileSync(path, readFileSync(path, 'utf8').replace(was, now));
  git(seed, 'commit', '-qam', 'chore(deps): update');
  const head = git(seed, 'rev-parse', 'HEAD');
  git(seed, 'checkout', '-q', 'main');
  const origin = join(dir, 'origin.git');
  git(dir, 'clone', '-q', '--bare', seed, origin);
  const clone = join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/curl'), CURL);
  chmodSync(join(dir, 'bin/curl'), 0o755);
  const PATH = `${join(dir, 'bin')}:${process.env.PATH}`;
  const run = () => {
    const was = process.env.PATH;
    process.env.PATH = PATH;
    try {
      return refresh(clone, { headRefName: BRANCH, headRefOid: head, files: [{ path: `packages/${name}/${file}` }] }, { dryRun: false });
    } finally {
      process.env.PATH = was;
    }
  };
  return { origin, clone, PATH, run, show: (rev, f) => execFileSync('git', ['show', `${rev}:packages/${name}/${f}`], { cwd: origin, encoding: 'utf8', env }) };
}

const BUMP = ['recipe.yaml', '    version: "6.5"', '    version: "6.6"'];

test('a bundled source in recipe.yaml: one push with its sha256, the next -N and its version in every text that names it', (t) => {
  const { 'cert/version.mjs': spec, ...rest } = LESS;
  const files = { ...rest, 'cert/version.mjs': spec.split('\n')[0] };
  const r = repo(t, 'less', files, BUMP);
  const got = r.run();
  assert.equal(got.pushed, true, `${got.hand || got.error}\n${got.log || ''}`);
  const show = (f) => r.show(got.sha, f);
  const moved = (f) => files[f].replaceAll('ncurses 6.5', 'ncurses 6.6').replaceAll('ncurses-6.5.tar', 'ncurses-6.6.tar').replaceAll(sha(NCURSES('6.5')), sha(NCURSES('6.6')));
  assert.equal(show('recipe.yaml'), moved('recipe.yaml').replace('version: "6.5"', 'version: "6.6"').replace('    6.5, then less', '    6.6, then less'));
  assert.equal(show('build.sh'), '# ncurses 6.5 needs a native tic\nwrite_pc tinfo 6.6 -ltinfo\n');
  assert.deepEqual([JSON.parse(show('package/package.json')).version, JSON.parse(show('package/package.json')).libraries], ['6.68.0-10', { ncurses: '6.6' }]);
  assert.equal(show('package/README.md'), moved('package/README.md'));
  assert.equal(show('package/SOURCES.md'), moved('package/SOURCES.md'));
  assert.equal(show('cert/version.mjs'), 'assert.match(out, /ncurses 6\\.6\\b/);');
  assert.equal(show('cert/meta.json'), files['cert/meta.json']);
  assert.equal(show('cert/NEGATIVE.md'), files['cert/NEGATIVE.md']);
  const message = git(r.origin, 'log', '-1', '--format=%B', got.sha);
  assert.match(message, /^ {2}node scripts\/refresh-source-meta\.mjs less$/m);
  assert.match(message, /^ {2}node scripts\/refresh-sources-md\.mjs less$/m);
  assert.match(message, /^source-meta: PASS less: ncurses 6\.5 → 6\.6; left for a person to read: recipe\.yaml:\d+, build\.sh:1, cert\/meta\.json:\d+$/m);
});

const WHEEL = (v) => `https://files.pythonhosted.org/packages/py3/u/urllib3/urllib3-${v}-py3-none-any.whl`;
const zipSha = (url) => createHash('sha256').update(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from(url)])).digest('hex');

test('urllib3 in aws-cli: Renovate moves the wheel\'s URL, the refresh its sha256, its notice and the next -N', (t) => {
  const files = {
    'recipe.yaml': LESS['recipe.yaml'].split('sources:')[0].replaceAll('less', 'aws-cli').replaceAll(/sha256: ".*"/g, `sha256: "${sha('https://example.org/aws-cli-6.68.0.tar.gz')}"`).replace('ncurses 6.5', 'wheels') + `sources:\n  urllib3:\n    url: "${WHEEL('2.8.1')}"\n    sha256: "${zipSha(WHEEL('2.8.1'))}"\n`,
    'build.sh': readFileSync(join(root, 'packages/aws-cli/build.sh'), 'utf8').match(/^homescoop_notice "urllib3 .*$/m)[0].replaceAll(/\b\d+\.\d+\.\d+(?= |\.dist)/g, '2.8.1') + '\n',
    'package/package.json': manifest('aws-cli'),
    'package/README.md': '# aws-cli\n',
  };
  const r = repo(t, 'aws-cli', files, ['recipe.yaml', 'urllib3-2.8.1-', 'urllib3-2.8.2-']);
  const got = r.run();
  assert.equal(got.pushed, true, `${got.hand || got.error}\n${got.log || ''}`);
  assert.equal(r.show(got.sha, 'recipe.yaml'), files['recipe.yaml'].replace(WHEEL('2.8.1'), WHEEL('2.8.2')).replace(zipSha(WHEEL('2.8.1')), zipSha(WHEEL('2.8.2'))));
  assert.equal(r.show(got.sha, 'build.sh'), files['build.sh'].replaceAll('2.8.1', '2.8.2'));
  assert.equal(JSON.parse(r.show(got.sha, 'package/package.json')).version, '6.68.0-10');
});

test('a bundled source in build.sh: the recipe-sha check fails it, and the refresh finishes it', (t) => {
  const r = repo(t, 'wasix-gnupg', GNUPG, ['build.sh', '"libgpg-error 1.61 ', '"libgpg-error 1.62 ']);
  git(r.clone, 'checkout', '-q', BRANCH);
  const ci = spawnSync(process.execPath, ['scripts/refresh-recipe-sha.mjs', 'wasix-gnupg', '--verify-repack', '--verify-tree'], { cwd: r.clone, encoding: 'utf8', env: { ...env, PATH: r.PATH, RECIPE_SHA_BASE: 'origin/main' } });
  assert.equal(ci.status, 1, ci.stdout);
  assert.match(ci.stdout + ci.stderr, /build\.sh fetches \S+libgpg-error-1\.62\.tar\.bz2 with the sha256 of \S+libgpg-error-1\.61\.tar\.bz2/);
  assert.equal(git(r.clone, 'status', '--porcelain'), '');
  git(r.clone, 'checkout', '-q', 'main');
  const got = r.run();
  assert.equal(got.pushed, true, `${got.hand || got.error}\n${got.log || ''}`);
  const moved = (text) => text.replaceAll(/(libgpg-error[ -])1\.61/g, '$11.62').replaceAll(sha(GPGERR('1.61')), sha(GPGERR('1.62')));
  for (const f of ['build.sh', 'package/SOURCES.md']) assert.equal(r.show(got.sha, f), moved(GNUPG[f]), f);
  assert.equal(r.show(got.sha, 'package/package.json'), moved(GNUPG['package/package.json']).replace('6.68.0-9', '6.68.0-10'));
});

test('a Cargo.lock change alone: the recipe-sha check fails it, and the refresh gives the package its next -N (#2904)', (t) => {
  const files = {
    'recipe.yaml': 'name: dig\nbuilder: host\nversion: "0.1.0"\nnpm: "@x/dig"\nsummary: "dig for tests"\nsource:\n  in-tree: "src Cargo.toml Cargo.lock"\n',
    'Cargo.lock': '[[package]]\nname = "hickory-proto"\nversion = "0.26.3"\n',
    'package/package.json': manifest('dig').replace('6.68.0-9', '0.1.0-4').replace('"upstream": "6.68.0"', '"upstream": "0.1.0"'),
    'package/README.md': '# dig\n',
  };
  const r = repo(t, 'dig', files, ['Cargo.lock', '0.26.3', '0.26.4']);
  git(r.clone, 'checkout', '-q', BRANCH);
  const check = () => spawnSync(process.execPath, ['scripts/refresh-recipe-sha.mjs', 'dig', '--verify-repack', '--verify-tree'], { cwd: r.clone, encoding: 'utf8', env: { ...env, PATH: r.PATH, RECIPE_SHA_BASE: 'origin/main' } });
  const ci = check();
  assert.equal(ci.status, 1, ci.stdout);
  assert.match(ci.stdout + ci.stderr, /dig: Cargo\.lock changed, but package\.json still has 0\.1\.0-4, which origin\/main already has/);
  git(r.clone, 'checkout', '-q', 'main');
  assert.equal(check().status, 0);
  const got = r.run();
  assert.equal(got.pushed, true, `${got.hand || got.error}\n${got.log || ''}`);
  assert.equal(r.show(got.sha, 'package/package.json'), files['package/package.json'].replace('0.1.0-4', '0.1.0-5'));
  assert.deepEqual(git(r.origin, 'diff', '--name-only', `${got.sha}~1`, got.sha).split('\n').filter((f) => f !== 'README.md'), ['packages/dig/package/package.json']);
  assert.match(git(r.origin, 'log', '-1', '--format=%B', got.sha), /^source-meta: PASS dig: Cargo\.lock changed$/m);
  git(r.clone, 'fetch', '-q', 'origin');
  git(r.clone, 'checkout', '-q', '--detach', got.sha);
  assert.equal(check().status, 0);
});

const WEBSOCAT = Object.fromEntries(['recipe.yaml', 'Cargo.lock', 'package/package.json', 'package/README.md'].map((f) => [f, readFileSync(join(root, 'packages/wasix-websocat', f), 'utf8')]));
WEBSOCAT['recipe.yaml'] = WEBSOCAT['recipe.yaml'].replaceAll(/(?:version: "([^"]+)"\n)?\s+url: "([^"]+)"\n\s+sha256: "([0-9a-f]{64})"/g, (all, version, url, pin) => all.replace(pin, sha(url.replaceAll('{{version}}', version ?? /^version: "([^"]+)"/m.exec(WEBSOCAT['recipe.yaml'])[1]))));

test('webpki-roots in wasix-websocat: Renovate moves the version, the refresh its checksum, the README\'s date and the next -N (#2942)', (t) => {
  const config = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const [pin, ...more] = pinsIn(config, LOCK, WEBSOCAT['Cargo.lock']);
  assert.deepEqual([pin.depName, pin.datasource, pin.versioning, more], ['webpki-roots', 'crate', 'semver', []]);
  const entry = (version) => `name = "webpki-roots"\nversion = "${version}"`;
  const r = repo(t, 'wasix-websocat', WEBSOCAT, ['Cargo.lock', entry(pin.currentValue), entry('1.0.99')]);
  const got = r.run();
  assert.equal(got.pushed, true, `${got.hand || got.error}\n${got.log || ''}`);
  const show = (f) => r.show(got.sha, f);
  assert.match(show('Cargo.lock'), new RegExp(`${entry('1\\.0\\.99')}\nsource = "[^"]+"\nchecksum = "c{64}"\n`));
  assert.equal(show('Cargo.lock').split('\n').filter((l, i) => l !== WEBSOCAT['Cargo.lock'].split('\n')[i]).length, 2, 'only the version and the checksum');
  assert.equal(show('package/README.md'), WEBSOCAT['package/README.md'].replace(/as of \d+ \w+ \d{4}/, 'as of 3 February 2099'));
  const { version } = JSON.parse(WEBSOCAT['package/package.json']);
  assert.equal(show('package/package.json'), WEBSOCAT['package/package.json'].replace(`"version": "${version}"`, `"version": "${nextRevision(version)}"`));
  assert.match(git(r.origin, 'log', '-1', '--format=%B', got.sha), /^ {2}node scripts\/refresh-webpki-roots\.mjs$/m);
});

test('the webpki-roots refresh changes nothing when it is current, and writes nothing for an answer it does not expect', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'webpki-roots-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, dirname(README)), { recursive: true });
  const write = (lock = WEBSOCAT['Cargo.lock'], readme = WEBSOCAT['package/README.md']) => {
    writeFileSync(join(dir, LOCK), lock);
    writeFileSync(join(dir, README), readme);
  };
  write();
  const [, num, checksum] = /\nname = "webpki-roots"\nversion = "([^"]+)"\nsource = "[^"]+"\nchecksum = "([^"]+)"/.exec(WEBSOCAT['Cargo.lock']);
  const date = /as of (\d+ \w+ \d{4})/.exec(WEBSOCAT['package/README.md'])[1];
  const answer = { num, checksum, created_at: new Date(`${date} 21:08 UTC`).toISOString(), yanked: false };
  assert.deepEqual(planWebpkiRoots(dir, () => answer), { version: num, date, changes: new Map() });
  for (const [bad, why] of [[{ yanked: true }, /is yanked/], [{ num: '0.0.1' }, /crates\.io answers 0\.0\.1/], [{ checksum: 'x' }, /answers/], [{ created_at: 'soon' }, /answers/]]) assert.throws(() => planWebpkiRoots(dir, () => ({ ...answer, ...bad })), why);
  write(WEBSOCAT['Cargo.lock'].replace(checksum, ''));
  assert.throws(() => planWebpkiRoots(dir, () => answer), /Cargo\.lock has 0 webpki-roots with a checksum, not 1/);
  write(undefined, WEBSOCAT['package/README.md'].replace(date, 'today'));
  assert.throws(() => planWebpkiRoots(dir, () => answer), /README\.md has 0 dates of Mozilla's list, not 1/);
});

test('a line that does not say whose version it is stops the refresh, which names it and pushes nothing', (t) => {
  const r = repo(t, 'less', LESS, BUMP);
  const got = r.run();
  assert.equal(got.pushed, undefined);
  assert.match(got.hand, /^refresh-source-meta\.mjs failed: packages\/less\/cert\/version\.mjs:2: can't tell/);
  assert.match(got.log, /^source-meta: AMBIGUOUS packages\/less\/cert\/version\.mjs:2: assert\.equal\(v, '6\.5'\);$/m);
});

test('NEGATIVE: sync-package-version.mjs alone leaves the old -N (#2876)', (t) => {
  const r = repo(t, 'less', LESS, BUMP);
  git(r.clone, 'checkout', '-q', BRANCH);
  execFileSync(process.execPath, ['scripts/sync-package-version.mjs', 'less', '--write'], { cwd: r.clone, stdio: 'ignore' });
  assert.equal(git(r.clone, 'status', '--porcelain'), '');
});

test('the text rules: history, a release date and an unnamed version are ambiguous; another source\'s equal version is not ours', (t) => {
  const readme = ['ncurses 6.5 is static.', 'Fixed since ncurses 6.5.', "ncurses 6.5's terminfo.", 'ncurses 6.5 2024-04-27', 'It is 6.5 or so.', 'readline 6.5 too, 6.5 MB, 16.5, 6.5.1 and ncurses-6.5-1.'].join('\n\n');
  const sources = LESS['recipe.yaml'].replace('    mirrors:', '  readline:\n    version: "6.5"\n    url: "https://mirrors.kernel.org/gnu/readline/readline-{{version}}.tar.gz"\n    sha256: "x"\n    mirrors:');
  const r = repo(t, 'less', { 'recipe.yaml': sources, 'package/package.json': LESS['package/package.json'], 'package/README.md': readme }, ['recipe.yaml', '  ncurses:\n    version: "6.5"', '  ncurses:\n    version: "6.6"']);
  git(r.clone, 'checkout', '-q', BRANCH);
  const { moved, rows } = planSourceMeta(r.clone, 'less', 'origin/main');
  assert.deepEqual(moved, [{ depName: 'ncurses', was: '6.5', now: '6.6' }]);
  assert.deepEqual(rows.filter((x) => x.file.endsWith('README.md')).map((x) => [x.line, x.why]), [[1, null], [3, 'ambiguous'], [5, 'ambiguous'], [7, 'ambiguous'], [9, 'ambiguous'], [11, 'another source']]);
});

test('ownerOf takes the nearest name, and none across a number, a semicolon or a sentence', () => {
  const owner = (text) => ownerOf(text, ['libde265'], ['dav1d', 'freetype']);
  assert.equal(owner('[libde265](https://github.com/strukturag/libde265) '), 'mine');
  assert.equal(owner('libde265 = libde265 HEVC decoder, version '), 'mine');
  assert.equal(owner('libde265 and dav1d '), 'other');
  for (const text of ['libde265 1.1.3, aom ', 'libde265; ', 'It has libde265. Needs ', 'mylibde265 ', 'libde265x ', '']) assert.equal(owner(text), null, text);
});

test('movedSources skips the recipe\'s own version, Go and the CA roots; a changed list of sources is not a bump', () => {
  const config = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const recipe = (own, go, roots, ncurses, more = '') => ({ 'recipe.yaml': `name: x\n# renovate: datasource=github-tags depName=a/b\nversion: "${own}"\nsources:\n  cacert:\n    # renovate: datasource=custom.curl-cacert depName=curl-cacert\n    version: "${roots}"\n  ncurses:\n    version: "${ncurses}"\n    url: "https://mirrors.kernel.org/gnu/ncurses/x.tar.gz"\n${more}toolchain:\n  go: "${go}"\n` });
  const base = recipe('1.0.0', '1.27.3', '2026-09-25', '6.5');
  assert.deepEqual(movedSources(config, 'x', base, recipe('1.1.0', '1.27.5', '2026-12-03', '6.5')), []);
  assert.deepEqual(movedSources(config, 'x', base, recipe('1.0.0', '1.27.3', '2026-09-25', '6.6')), [{ depName: 'ncurses', was: '6.5', now: '6.6' }]);
  assert.deepEqual(movedSources(config, 'x', base, recipe('1.0.0', '1.27.3', '2026-09-25', '6.6', '  ncurses2:\n    version: "6.6"\n    url: "https://mirrors.kernel.org/gnu/ncurses/y.tar.gz"\n')), []);
});

test('a bundled bump drops a README-only repack, and stops on any other, because the old bytes keep the old source', (t) => {
  const at = (version, extra = {}) => ({ version: '1.0.0', sources: { ncurses: { version, url: 'u' } }, repack: { from: '1.0.0-1', files: ['README.md'], ...extra } });
  assert.deepEqual(repackBump('x', at('6.6'), at('6.5')), { from: '1.0.0-1', was: 'ncurses 6.5', now: 'ncurses 6.6' });
  assert.match(repackBump('x', at('6.6', { patches: ['a.patch'] }), at('6.5')).hand, /carries repack\.patches/);
  assert.equal(repackBump('x', at('6.5'), at('6.5')), null);
  const r = repo(t, 'less', { ...LESS, 'recipe.yaml': `${LESS['recipe.yaml']}repack:\n  from: "6.68.0-8"\n` }, BUMP);
  git(r.clone, 'checkout', '-q', BRANCH);
  assert.throws(() => planSourceMeta(r.clone, 'less', 'origin/main'), /ncurses 6\.5 → 6\.6, but repack: reuses the bytes of 6\.68\.0-8/);
});
