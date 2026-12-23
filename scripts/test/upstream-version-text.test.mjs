import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dashedRevision, driftErrors, isPrereleaseOf, loadAllow, npmify, rewriteUpstream, sameVersion, stableBase, staleVersions, versionBase } from '../upstream-version-text.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const allow = loadAllow();

function fixture(name, { recipeVersion, summary, pkg, readme }) {
  const root = mkdtempSync(join(tmpdir(), 'homescoop-uvt-'));
  mkdirSync(join(root, 'scripts'));
  for (const f of ['sync-package-version.mjs', 'read-recipe.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json', 'check-package-meta.mjs', 'check-exact-pins.mjs', 'shim-notice.mjs']) {
    copyFileSync(join(scripts, f), join(root, 'scripts', f));
  }
  const dir = join(root, 'packages', name);
  mkdirSync(join(dir, 'package'), { recursive: true });
  writeFileSync(join(dir, 'recipe.yaml'), `name: ${name}\nbuilder: host\nversion: "${recipeVersion}"\nsummary: "${summary}"\n`);
  writeFileSync(join(dir, 'package', 'package.json'), pkg);
  writeFileSync(join(dir, 'package', 'README.md'), readme);
  const files = {
    recipe: join(dir, 'recipe.yaml'),
    pkg: join(dir, 'package', 'package.json'),
    readme: join(dir, 'package', 'README.md'),
  };
  const node = (script, ...args) => spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { encoding: 'utf8', cwd: root });
  const read = () => Object.fromEntries(Object.entries(files).map(([k, p]) => [k, readFileSync(p, 'utf8')]));
  return { root, node, read, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const curlPkg = (version, upstream) => `{
  "name": "@ai-ecoverse/wasm-curl",
  "version": "${version}",
  "description": "curl 8.22 + libcurl for wasm / slicc",
  "repository": { "type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/curl/package" },
  "files": ["README.md", "LICENSE", "bin"],
  "homescoop": { "recipe": "curl", "upstream": "${upstream}" }
}
`;

test('a minor bump rewrites the major.minor abbreviation of the previous upstream', () => {
  const text = 'curl 8.22 + libcurl. Revision 8.22.0-4 shipped. Since 8.22 it is fast. Needs slicc-kernel 8.22.';
  const r = rewriteUpstream(text, '8.22.0', '8.23.0', { allow, name: 'curl' });
  assert.equal(r.text, 'curl 8.23 + libcurl. Revision 8.22.0-4 shipped. Since 8.22 it is fast. Needs slicc-kernel 8.22.');
  assert.deepEqual(r.changes.map((c) => `${c.from}→${c.to}`), ['8.22→8.23']);
  assert.deepEqual(r.kept.map((k) => k.reason), ['historical "since"', 'lead "slicc-kernel"']);
  assert.deepEqual(staleVersions(r.text, '8.23.0', { allow, name: 'curl' }), []);
});

test('a patch bump leaves the abbreviation alone and rewrites the full version', () => {
  const r = rewriteUpstream('curl 8.22 (8.22.0)', '8.22.0', '8.22.1', { allow, name: 'curl' });
  assert.equal(r.text, 'curl 8.22 (8.22.1)');
});

test('a major bump maps the abbreviation onto the padded new upstream', () => {
  const r = rewriteUpstream('tool 4.9 and 4.9.2', '4.9.2', '5', { allow, name: 'tool' });
  assert.equal(r.text, 'tool 5.0 and 5');
});

test('the previous abbreviation alone is stale to the check', () => {
  assert.deepEqual(staleVersions('curl 8.22 + libcurl', '8.23.0', { allow, name: 'curl' }).map((s) => s.version), ['8.22']);
});

test('sync --write on a Renovate-shaped curl bump leaves no drift', () => {
  const fx = fixture('curl', {
    recipeVersion: '8.23.0',
    summary: 'curl 8.22 + libcurl for slicc',
    pkg: curlPkg('8.22.0-4', '8.22.0'),
    readme: 'curl 8.22.0 and static libcurl.\n',
  });
  try {
    assert.equal(fx.node('check-package-meta.mjs', '--drift', 'curl').status, 1);
    const s = fx.node('sync-package-version.mjs', 'curl', '--write');
    assert.equal(s.status, 0, s.stderr);
    assert.equal(s.stdout, '8.23.0-1\n');
    const after = fx.read();
    assert.match(after.recipe, /summary: "curl 8\.23 \+ libcurl for slicc"/);
    assert.equal(after.pkg, curlPkg('8.23.0-1', '8.23.0').replace('curl 8.22 +', 'curl 8.23 +'));
    assert.equal(after.readme, 'curl 8.23.0 and static libcurl.\n');
    const c = fx.node('check-package-meta.mjs', '--drift', 'curl');
    assert.equal(c.status, 0, c.stderr);
  } finally {
    fx.cleanup();
  }
});

test('sync --write repairs a stale homescoop.upstream when the version already matches', () => {
  const fx = fixture('curl', {
    recipeVersion: '8.23.0',
    summary: 'curl 8.22 + libcurl for slicc',
    pkg: curlPkg('8.23.0-1', '8.22.0'),
    readme: 'curl 8.22.0 and static libcurl.\n',
  });
  try {
    const before = fx.node('check-package-meta.mjs', '--drift', 'curl');
    assert.equal(before.status, 1);
    assert.match(before.stderr, /homescoop\.upstream "8\.22\.0" != recipe version 8\.23\.0/);
    const s = fx.node('sync-package-version.mjs', 'curl', '--write');
    assert.equal(s.status, 0, s.stderr);
    assert.equal(s.stdout, '8.23.0-1\n');
    assert.match(s.stderr, /homescoop\.upstream 8\.22\.0 → 8\.23\.0/);
    const after = fx.read();
    assert.equal(after.pkg, curlPkg('8.23.0-1', '8.23.0').replace('curl 8.22 +', 'curl 8.23 +'));
    assert.equal(after.readme, 'curl 8.23.0 and static libcurl.\n');
    const c = fx.node('check-package-meta.mjs', '--drift', 'curl');
    assert.equal(c.status, 0, c.stderr);
  } finally {
    fx.cleanup();
  }
});

test('sync --write leaves allowed spellings and padded upstreams alone', () => {
  for (const [name, recipeVersion, upstream, text] of [
    ['wasix-openssh', '10.6.0', '10.6p2', 'OpenSSH 10.6p2 client'],
    ['zip', '3.0.0', '3.0', 'Info-ZIP zip 3.0'],
  ]) {
    const pkg = `{\n  "name": "@ai-ecoverse/${name}",\n  "version": "${recipeVersion}-1",\n  "description": "${text}",\n  "repository": { "type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/${name}/package" },\n  "homescoop": { "recipe": "${name}", "upstream": "${upstream}" }\n}\n`;
    const fx = fixture(name, { recipeVersion, summary: text, pkg, readme: `${text}.\n` });
    try {
      const before = fx.read();
      const s = fx.node('sync-package-version.mjs', name, '--write');
      assert.equal(s.status, 0, s.stderr);
      assert.equal(s.stderr, '', `${name}: ${s.stderr}`);
      assert.deepEqual(fx.read(), before, name);
      const c = fx.node('check-package-meta.mjs', '--drift', name);
      assert.equal(c.status, 0, c.stderr);
    } finally {
      fx.cleanup();
    }
  }
});

test('a dashed upstream (7.1.2-34) takes -1 … -9, then -9.N, in check-package-meta too; -10 sorts below -9 and fails (docs/versioning.md)', () => {
  assert.equal(versionBase('7.1.2-34-9.1'), '7.1.2-34');
  assert.equal(versionBase('7.1.2-34-9'), '7.1.2-34');
  assert.equal(versionBase('7.1.2-34-1'), '7.1.2-34');
  assert.equal(versionBase('1.0.8-5'), '1.0.8');
  assert.equal(dashedRevision('7.1.2-34', '7.1.2-34-9.12'), 'ok');
  assert.equal(dashedRevision('7.1.2-34', '7.1.2-34-10'), 'unsorted');
  assert.equal(dashedRevision('1.0.8', '1.0.8-10'), null, 'a plain upstream keeps -N for any N');
  const meta = (version) => driftErrors({ name: 'imagemagick', upstream: '7.1.2-34', pkg: { version, homescoop: { upstream: '7.1.2-34' } }, summary: null, readme: null, allow });
  for (const v of ['7.1.2-34-1', '7.1.2-34-9', '7.1.2-34-9.1', '7.1.2-34-9.12']) assert.deepEqual(meta(v), [], v);
  assert.match(meta('7.1.2-34-10').join('\n'), /7\.1\.2-34-10" sorts below 7\.1\.2-34-9 .*-9\.1, -9\.2/);
  assert.match(meta('7.1.2-33-9.1').join('\n'), /is not a packaging revision of recipe version 7\.1\.2-34/);
});

const tzPkg = (version, upstream, release = upstream) => `{
  "name": "@ai-ecoverse/tzdata",
  "version": "${version}",
  "description": "IANA time zone database ${release}, compiled TZif files",
  "repository": { "type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/tzdata/package" },
  "homescoop": { "recipe": "tzdata", "upstream": "${upstream}" }
}
`;

test('an IANA tz release (2026f) is <year>.<letter index>.0 on npm, as PyPI tzdata numbers it, and keeps sorting past z', () => {
  assert.equal(npmify('2026a'), '2026.1.0');
  assert.equal(npmify('2026f'), '2026.6.0');
  assert.equal(npmify('2026z'), '2026.26.0');
  assert.equal(npmify('2026za'), '2026.27.0');
  assert.equal(npmify('2026zz'), '2026.52.0');
  assert.equal(npmify('2026'), '2026.0.0', 'a bare number pads as before');
  assert.equal(npmify('10.6p1'), '10.6p1', 'only <year><letters> maps; other letters are left alone');
  assert.equal(npmify('2026ab'), '2026ab', 'only z may repeat');
  assert.ok(sameVersion('2026.6.0', '2026f'));
  assert.ok(!sameVersion('2026.5.0', '2026f'));
  assert.equal(versionBase('2026.6.0-3'), '2026.6.0');
  assert.deepEqual(driftErrors({ name: 'tzdata', upstream: '2026f', pkg: { version: '2026.6.0-1', homescoop: { upstream: '2026f' } }, summary: 'tzdata 2026f', readme: '# tzdata 2026f', allow }), []);
  assert.match(driftErrors({ name: 'tzdata', upstream: '2026f', pkg: { version: '2026.5.0-1', homescoop: { upstream: '2026f' } }, allow }).join('\n'), /not a packaging revision of recipe version 2026f/);
});

test('a year-month release (picocom 2024-07) is <year>.<month>.0 on npm', () => {
  assert.equal(npmify('2024-07'), '2024.7.0');
  assert.equal(npmify('2024-12'), '2024.12.0');
  assert.equal(npmify('2024-13'), '2024-13', 'only a real month maps');
  assert.equal(npmify('2024-00'), '2024-00');
  assert.equal(npmify('24-07'), '24-07', 'only a four-digit year maps');
  assert.ok(sameVersion('2024.7.0', '2024-07'));
  assert.ok(!sameVersion('2024.8.0', '2024-07'));
  assert.deepEqual(driftErrors({ name: 'picocom', upstream: '2024-07', pkg: { version: '2024.7.0-1', homescoop: { upstream: '2024-07' } }, summary: 'picocom 2024-07', readme: '# picocom 2024-07', allow }), []);
  assert.match(driftErrors({ name: 'picocom', upstream: '2024-07', pkg: { version: '2024.6.0-1', homescoop: { upstream: '2024-07' } }, allow }).join('\n'), /not a packaging revision of recipe version 2024-07/);
  assert.deepEqual(staleVersions('## 2024.7.0-1\n\npicocom 2024-07', '2024-07', { allow, name: 'picocom' }), [], 'its own packaging revisions are not stale');
  assert.deepEqual(staleVersions('picocom 2024.8.0 is newer', '2024-07', { allow, name: 'picocom' }).map((v) => v.version), ['2024.8.0']);
});

test('an IANA release in text: another one of its year or later is stale, an older year or a historical one is not', () => {
  const stale = (text) => staleVersions(text, '2026f', { allow, name: 'tzdata' }).map((s) => s.version);
  assert.deepEqual(stale('IANA 2026f, compiled'), []);
  assert.deepEqual(stale('IANA 2026e, compiled'), ['2026e']);
  assert.deepEqual(stale('IANA 2026f; 2027a is next'), ['2027a']);
  assert.deepEqual(stale('zic has made slim files since 2020b.'), []);
  assert.deepEqual(stale('Up to 2026e it was fat. Since 2026e, slim.'), ['2026e']);
  assert.deepEqual(stale('tzdata 2026.5'), ['2026.5']);
  assert.deepEqual(stale('tzdata 2026.6.0-1'), []);
});

test('sync --write on a Renovate-shaped IANA bump (2026f → 2026g) gives 2026.7.0-1 and rewrites the release in the texts', () => {
  const fx = fixture('tzdata', {
    recipeVersion: '2026g',
    summary: 'IANA time zone database 2026f for slicc',
    pkg: tzPkg('2026.6.0-2', '2026f'),
    readme: '# tzdata\n\nIANA 2026f, first line of tzdata.zi is "# version 2026f".\n',
  });
  try {
    assert.equal(fx.node('check-package-meta.mjs', '--drift', 'tzdata').status, 1);
    const s = fx.node('sync-package-version.mjs', 'tzdata', '--write');
    assert.equal(s.status, 0, s.stderr);
    assert.equal(s.stdout, '2026.7.0-1\n');
    const after = fx.read();
    assert.match(after.recipe, /summary: "IANA time zone database 2026g for slicc"/);
    assert.equal(after.pkg, tzPkg('2026.7.0-1', '2026g'));
    assert.equal(after.readme, '# tzdata\n\nIANA 2026g, first line of tzdata.zi is "# version 2026g".\n');
    const c = fx.node('check-package-meta.mjs', '--drift', 'tzdata');
    assert.equal(c.status, 0, c.stderr);
    const again = fx.node('sync-package-version.mjs', 'tzdata', '--check');
    assert.equal(again.status, 0, again.stderr);
  } finally {
    fx.cleanup();
  }
});

test('a measurement with a unit is not a stale version (#1684): 3.7 GiB in a Python 3.15.0 README', () => {
  const readme = 'The full stdlib build needs about 3.7 GiB of memory; peak RSS was 3.2 GB.\n';
  assert.deepEqual(staleVersions(readme, '3.15.0', { allow, name: 'wasix-python' }), []);
  const pkg = { version: '3.15.0-1', homescoop: { upstream: '3.15.0' } };
  assert.deepEqual(driftErrors({ name: 'wasix-python', upstream: '3.15.0', pkg, summary: 'Python 3.15.0 for slicc', readme, allow }), []);
});

test('a timing with a unit is not a stale version (#1679, #1684): minitest 3.1 s in a Ruby 3.4.11 README', () => {
  const readme = '| suite | time |\n|---|---|\n| minitest | 3.1 s |\n| csv | 3.5 s |\n| rexml | 3.2 s |\n\nA 3.3x speedup, 3.0% overhead, 3.6\u00a0ms per call, 3.8 min total.\n';
  assert.deepEqual(staleVersions(readme, '3.4.11', { allow, name: 'wasix-ruby' }), []);
});

test('units do not hide a real stale version: Ruby 3.3.0 in a 3.4.11 README still fails', () => {
  const readme = 'Ruby 3.3.0 for slicc. Ruby 3.3 ships minitest. See 3.2 secondary notes, 3.1 sub, 3.0 xs.\n';
  assert.deepEqual(staleVersions(readme, '3.4.11', { allow, name: 'wasix-ruby' }).map((s) => s.version), ['3.3.0', '3.3', '3.2', '3.1', '3.0']);
});

test('check-package-meta --drift passes unit measurements and fails a stale version (#1684)', () => {
  const pkg = (readme) => fixture('wasix-ruby', {
    recipeVersion: '3.4.11',
    summary: 'Ruby 3.4.11 for slicc',
    pkg: `{
  "name": "@ai-ecoverse/wasix-ruby",
  "version": "3.4.11-1",
  "description": "Ruby 3.4.11 for slicc",
  "repository": { "type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/wasix-ruby/package" },
  "homescoop": { "recipe": "wasix-ruby", "upstream": "3.4.11" }
}
`,
    readme,
  });
  const good = pkg('# wasix-ruby\n\nRuby 3.4.11. minitest 3.1 s, csv 3.5 s, rexml 3.2 s; the image is 3.7 GiB.\n');
  try {
    const c = good.node('check-package-meta.mjs', '--drift', 'wasix-ruby');
    assert.equal(c.status, 0, c.stderr);
    assert.match(c.stdout, /package-meta: PASS 1 packages match their recipe/);
  } finally {
    good.cleanup();
  }
  const bad = pkg('# wasix-ruby\n\nRuby 3.3.0. minitest 3.1 s.\n');
  try {
    const c = bad.node('check-package-meta.mjs', '--drift', 'wasix-ruby');
    assert.equal(c.status, 1);
    assert.match(c.stderr, /package\/README\.md:3 names 3\.3\.0, not recipe version 3\.4\.11/);
    assert.doesNotMatch(c.stderr, /names 3\.1,/);
  } finally {
    bad.cleanup();
  }
});

const tlsReadme = '# tls-engine\n\nMbed TLS 4.2.0.\n\nNode 26 bundles OpenSSL 3.5; OpenSSL 4.0 throws another error.\n';
const tlsPkg = { version: '4.2.0-12', homescoop: { upstream: '4.2.0' } };

test('a third-party version after a lead passes (#1817): OpenSSL 4.0 in tls-engine (Mbed TLS 4.2.0)', () => {
  assert.deepEqual(staleVersions(tlsReadme, '4.2.0', { allow, name: 'tls-engine' }), []);
  assert.deepEqual(driftErrors({ name: 'tls-engine', upstream: '4.2.0', pkg: tlsPkg, summary: 'Mbed TLS 4.2.0 for slicc', readme: tlsReadme, allow }), []);
});

test('without the lead, the error says how to allow it: the text before it, the key and the leads file (#1817)', () => {
  const bare = { ...allow, leads: Object.fromEntries(Object.entries(allow.leads).filter(([k]) => k !== 'tls-engine')) };
  const errors = driftErrors({ name: 'tls-engine', upstream: '4.2.0', pkg: tlsPkg, summary: 'Mbed TLS 4.2.0 for slicc', readme: tlsReadme, allow: bare });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^package\/README\.md:5 names 4\.0, not recipe version 4\.2\.0: /);
  assert.ok(errors[0].endsWith(`(another project's version? add the text before it, "OpenSSL ", to leads["tls-engine"] in scripts/package-meta-versions.json)`), errors[0]);
  const own = driftErrors({ name: 'openssl', upstream: '3.6.0', pkg: { version: '3.6.0-1' }, summary: 'OpenSSL 3.6.0', readme: 'OpenSSL 3.5 is older.\n', allow });
  assert.equal(own.length, 1, 'no lead under * hides a recipe\'s own stale version');
  assert.match(own[0], /names 3\.5, not recipe version 3\.6\.0.*add the text before it, "OpenSSL ", to leads\["openssl"\]/);
});

const fence = '```';
const impeccableReadme = (v) => [
  '# `@ai-ecoverse/wasi-impeccable`',
  '',
  `[Impeccable](https://impeccable.style) engine **${v}** for`,
  "[slicc](https://github.com/ai-ecoverse/slicc)'s WASI preview1 realm.",
  '',
  `${fence}sh`,
  'impeccable check',
  `impeccable --version   # prints the engine version (e.g. ${v})`,
  fence,
  '',
  '`loop connect --mcp-only` (since 0.1.25) adds the Impeccable MCP server. Since',
  '0.1.41 that server is the local `impeccable mcp`. Before 0.1.41 it wrote the',
  'hosted one. `loop status` since 0.1.24 and `loop connect --check` since',
  '0.1.41. As of 0.1.41 the cache moved; from',
  '0.1.41 on, `pin` asks; new in [0.1.41](https://example.invalid/notes): `hooks`. Until',
  '0.1.41 `designer` waited.',
  '',
  '`switches` (since 0.1.27, homescoop#771) reads the rule files, and',
  `\`impeccable version\` prints \`${v}\`.`,
  '',
  '## 0.1.41-2: `hooks install-codex` (2026-12-17)',
  '',
  'Engine 0.1.41 adds `hooks install-codex`; this build refuses it.',
  '',
  '### Tests',
  '',
  '- `cert/codex.mjs` runs engine 0.1.41.',
  '',
  '## Use',
  '',
  `Engine ${v} runs as a WASI command.`,
  '',
].join('\n');

test('#2472: a bump moves the headline, the --version example and current text, and keeps every historical mention of the old version', () => {
  const r = rewriteUpstream(impeccableReadme('0.1.41'), '0.1.41', '0.1.42', { allow, name: 'wasi-impeccable' });
  assert.equal(r.text, impeccableReadme('0.1.42'));
  assert.deepEqual(r.changes.map((c) => c.line), [3, 8, 19, 31]);
  assert.deepEqual(r.kept.map((k) => `${k.line} ${k.reason}`), [
    '12 historical "since"',
    '12 historical "before"',
    '14 historical "since"',
    '14 historical "as of"',
    '15 historical "from"',
    '15 historical "in"',
    '16 historical "until"',
    '23 release notes',
    '27 release notes',
  ]);
  assert.deepEqual(staleVersions(r.text, '0.1.42', { allow, name: 'wasi-impeccable' }), []);
});

test('#2472: sync --write on a Renovate-shaped impeccable bump keeps "Since\\n0.1.41" and passes the drift check', () => {
  const pkg = (version, upstream) => `{
  "name": "@ai-ecoverse/wasi-impeccable",
  "version": "${version}",
  "description": "Impeccable's design CLI for slicc.",
  "repository": { "type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/wasi-impeccable/package" },
  "homescoop": { "recipe": "wasi-impeccable", "upstream": "${upstream}" }
}
`;
  const fx = fixture('wasi-impeccable', {
    recipeVersion: '0.1.42',
    summary: 'Impeccable engine 0.1.41 for slicc',
    pkg: pkg('0.1.41-2', '0.1.41'),
    readme: impeccableReadme('0.1.41'),
  });
  try {
    assert.equal(fx.node('check-package-meta.mjs', '--drift', 'wasi-impeccable').status, 1);
    const s = fx.node('sync-package-version.mjs', 'wasi-impeccable', '--write');
    assert.equal(s.status, 0, s.stderr);
    assert.equal(s.stdout, '0.1.42-1\n');
    const after = fx.read();
    assert.equal(after.readme, impeccableReadme('0.1.42'));
    assert.match(after.recipe, /summary: "Impeccable engine 0\.1\.42 for slicc"/);
    assert.equal(after.pkg, pkg('0.1.42-1', '0.1.42'));
    const c = fx.node('check-package-meta.mjs', '--drift', 'wasi-impeccable');
    assert.equal(c.status, 0, c.stderr);
  } finally {
    fx.cleanup();
  }
});

test('4.0.0-stable.N is a packaging revision of 4.0.0 (#2965)', () => {
  assert.equal(versionBase('4.0.0-stable.12'), '4.0.0');
  for (const v of ['4.0.0-stable', '4.0.0-stable.0', '4.0.0-stable.01', '4.0.0-stable-1', '4.0-stable.1', '4.0.0-alpha3-9']) assert.equal(stableBase(v), null, v);
  const errors = (version) => driftErrors({ name: 'x', upstream: '4.0.0', pkg: { version, homescoop: { upstream: '4.0.0' } }, summary: '', readme: '' });
  assert.deepEqual(errors('4.0.0-stable.2'), []);
  assert.match(errors('4.0.1-stable.2')[0], /not a packaging revision of recipe version 4\.0\.0/);
  for (const v of ['4.0.0-alpha3-9', '4.0.0-rc.1', '4.0.0-261128-df6d726']) assert.ok(isPrereleaseOf('4.0.0', v), v);
  for (const v of ['4.0.0', '4.0.0-9', '4.0.0-post0.5', '4.0.0-31.1', '4.0.0-stable.1', '4.0.1-alpha3-9']) assert.ok(!isPrereleaseOf('4.0.0', v), v);
});
