import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jsonata from 'jsonata';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixtures = join(root, 'scripts/test/fixtures/renovate');
const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
const mainBeforeDates = JSON.parse(readFileSync(join(fixtures, 'main-4009acb4.json'), 'utf8'));

const SAMPLES = {
  bind: {
    file: 'bind-listing.html',
    changed: '<li><a href="9.20.32/">9.20.32/</a></li>',
    want: { '9.20.29': '2026-09-16T12:18:00.000Z', '9.20.30': '2026-10-21T09:29:00.000Z', '9.20.32': '2026-12-16T08:07:00.000Z', '9.21.29': '2026-12-16T08:09:00.000Z' },
  },
  binutils: {
    file: 'binutils-listing.html',
    changed: '<li><a href="binutils-2.47.tar.xz">binutils-2.47.tar.xz</a></li>',
    want: { '2.46.0': '2026-02-10T10:01:00.000Z', '2.46.1': '2026-06-08T22:44:00.000Z', 2.47: '2026-07-26T17:29:00.000Z' },
  },
  curl: {
    file: 'curl-releases.json',
    changed: '[]',
    want: { '8.24.0': '2026-12-09T07:01:46.000Z', '8.23.0': '2026-10-14T06:05:46.000Z', '8.22.0': '2026-09-02T05:59:35.000Z', '8.14.1': '2025-06-04T05:58:45.000Z' },
  },
  'curl-cacert': {
    file: 'caextract.html',
    changed: '<a href="/ca/roots-2026-12-03.pem">2026-12-03</a>',
    want: { '2026-12-03': '2026-12-03T23:59:59.000Z', '2026-11-05': '2026-11-05T23:59:59.000Z', '2026-10-20': '2026-10-20T23:59:59.000Z', '2026-09-25': '2026-09-25T23:59:59.000Z' },
  },
  file: {
    file: 'file-listing.html',
    changed: '<li><a href="file-5.48.tar.gz">file-5.48.tar.gz</a></li>',
    want: { 4.26: '2008-08-30T11:07:00.000Z', 5.45: '2023-07-27T21:11:00.000Z', 5.46: '2024-11-27T15:43:00.000Z', 5.47: '2026-02-26T16:37:00.000Z', 5.48: '2026-06-08T00:49:00.000Z' },
  },
  freetype: {
    file: 'freetype-tags.json',
    changed: '[]',
    want: { '2.15.0': '2026-10-11T20:46:32.000Z', '2.14.3': '2026-03-22T15:09:33.000Z', '2.13.3': '2024-08-12T10:59:39.000Z' },
  },
  git: {
    file: 'git-listing.html',
    changed: '<li><a href="git-2.56.1.tar.xz">git-2.56.1.tar.xz</a></li>',
    want: { '2.55.0': '2026-06-29T16:55:00.000Z', '2.55.1': '2026-11-10T17:49:00.000Z', '2.56.0': '2026-09-28T16:01:00.000Z', '2.56.1': '2026-11-10T17:49:00.000Z', '2.98.0': '2026-12-21T16:52:00.000Z' },
  },
  gnu: {
    packageName: 'screen',
    file: 'gnu-screen-listing.html',
    changed: '<li><a href="screen-5.0.4.tar.gz">screen-5.0.4.tar.gz</a></li>',
    want: { '4.9.1': '2023-08-17T13:55:00.000Z', '5.0.0': '2024-08-28T20:05:00.000Z', '5.0.1': '2025-05-15T15:48:00.000Z', '5.0.2': '2026-07-11T20:56:00.000Z', '5.0.3': '2026-11-24T23:09:00.000Z', '5.0.4': '2026-12-21T21:25:00.000Z' },
  },
  gnupg: {
    packageName: 'libgcrypt',
    file: 'gnupg-libgcrypt-listing.html',
    changed: '<li><a href="libgcrypt-1.12.5.tar.bz2">libgcrypt-1.12.5.tar.bz2</a></li>',
    want: { '1.12.4': '2026-09-11T11:24:52.000Z', '1.12.5': '2026-12-07T14:23:40.000Z' },
  },
  'google-cloud-sdk': {
    file: 'cloud-sdk-release.json',
    changed: '{}',
    want: { '593.0.0': '2026-11-10T14:09:48.746Z', '594.0.0': '2026-11-17T13:33:02.978Z', '594.0.1': '2026-11-22T15:01:00.377Z', '595.0.0': '2026-12-08T14:32:01.242Z', '596.0.0': '2026-12-15T13:18:03.191Z', '596.0.1': '2026-12-18T03:00:16.142Z' },
  },
  openssh: {
    file: 'openssh-releasenotes.html',
    changed: '<h3>OpenSSH 10.6p2 (2026-11-05)</h3>',
    want: { '10.6p2': '2026-11-05T23:59:59.000Z', '10.6p1': '2026-10-06T23:59:59.000Z', '10.5p1': '2026-08-11T23:59:59.000Z' },
  },
  sqlite: {
    file: 'sqlite-chronology.html',
    changed: '<li>2026-12-07 3.55.0</li>',
    want: { 3550000: '2026-12-07T23:59:59.000Z', 3530700: '2026-12-04T23:59:59.000Z', 3540100: '2026-10-16T23:59:59.000Z', 3540000: '2026-10-09T23:59:59.000Z' },
  },
  tzdata: {
    file: 'tzdata-listing.html',
    changed: '<li><a href="tzdata2026f.tar.gz">tzdata2026f.tar.gz</a></li>',
    want: { '1996l': '2013-01-04T22:02:00.000Z', '2026e': '2026-09-30T01:06:00.000Z', '2026f': '2026-10-28T07:16:00.000Z' },
  },
  which: {
    file: 'which-listing.html',
    changed: '<li><a href="which-2.26.tar.gz">which-2.26.tar.gz</a></li>',
    want: { 2.16: '2007-10-10T17:42:00.000Z', 2.17: '2007-10-10T16:44:00.000Z', 2.19: '2008-01-18T18:38:00.000Z', '2.20': '2008-08-06T15:21:00.000Z', 2.21: '2015-03-20T16:38:00.000Z', 2.22: '2025-01-24T19:51:00.000Z', 2.23: '2025-02-01T18:58:00.000Z', 2.25: '2026-05-21T16:10:00.000Z', 2.26: '2026-11-29T01:57:00.000Z' },
  },
  zig: {
    file: 'zig-index.json',
    changed: '{"0.17.1": "2026-11-02", "master": {"date": "2026-12-21"}}',
    want: { '0.17.1': '2026-11-02T23:59:59.000Z', '0.17.0': '2026-10-01T23:59:59.000Z', '0.16.0': '2026-04-13T23:59:59.000Z', '0.15.2': '2025-10-11T23:59:59.000Z' },
  },
};

function pins() {
  return recipePins(renovate)
    .filter((p) => p.datasource.startsWith('custom.'))
    .map((p) => ({ ...p, name: p.datasource.slice('custom.'.length) }))
    .filter((p) => !SAMPLES[p.name]?.packageName || SAMPLES[p.name].packageName === p.packageName);
}

function read(format, text) {
  if (format === 'json') return JSON.parse(text);
  if (format === 'plain') return { releases: text.split(/\r?\n/).map((line) => ({ version: line.trim() })) };
  if (format === 'html') return { releases: [...text.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map(([, version]) => ({ version })) };
  throw new Error(`renovate-dates: format ${format} is not modelled; teach this test`);
}

async function fetched(name, text, config = renovate) {
  const { format, transformTemplates = [] } = config.customDatasources[name];
  let data = read(format, text);
  for (const template of transformTemplates) data = await jsonata(template.replaceAll('{{packageName}}', SAMPLES[name].packageName)).evaluate(data);
  return JSON.parse(JSON.stringify(data));
}

function versions({ releases }, extractVersion) {
  const re = new RegExp(extractVersion ?? '^(?<version>.+)$');
  return releases.flatMap(({ version, releaseTimestamp }) => {
    const found = re.exec(version)?.groups.version;
    return found ? [[found, releaseTimestamp]] : [];
  });
}

const sample = (name) => readFileSync(join(fixtures, SAMPLES[name].file), 'utf8');

test('every custom datasource has a recorded sample here and a recipe that uses it', () => {
  const names = Object.keys(renovate.customDatasources).sort();
  assert.deepEqual(names, Object.keys(SAMPLES).sort());
  assert.deepEqual([...new Set(pins().map((p) => p.name))].sort(), names);
});

test('each transform and the pin\'s extractVersion turn the sample into versions with their release dates', async () => {
  for (const { dir, name, extractVersion } of pins()) {
    const got = versions(await fetched(name, sample(name)), extractVersion);
    assert.deepEqual(
      Object.fromEntries(got.map(([version, date]) => [version, new Date(date).toISOString()])),
      SAMPLES[name].want,
      `${dir}: custom.${name}`,
    );
    for (const [version, date] of got) assert.match(date, /T.*(Z|[+-]\d\d:\d\d)$/, `${dir}: ${version} is dated ${date}, without a zone`);
  }
});

test('curl prereleases, drafts and other tags are left out', async () => {
  const [release] = JSON.parse(sample('curl'));
  const next = { ...release, tag_name: 'curl-8_25_0' };
  const others = [{ ...next, prerelease: true }, { ...next, draft: true }, { ...next, tag_name: 'rc-8_25_0-1' }, { ...next, tag_name: 'curl-8_25_0-rc1' }];
  assert.deepEqual(await fetched('curl', JSON.stringify(others)), { releases: [] });
  assert.deepEqual((await fetched('curl', JSON.stringify([next, ...others]))).releases.map((r) => r.version), ['/download/curl-8.25.0.tar.xz']);
});

test('a source whose layout changed gives exactly { releases: [] }, which Renovate reports as a failed lookup, never an undated release', async () => {
  for (const [name, { changed }] of Object.entries(SAMPLES)) {
    assert.deepEqual(await fetched(name, changed), { releases: [] }, `custom.${name}`);
  }
});

test('no transform has {{ but {{packageName}}: Renovate expands it as a Handlebars template before running it', () => {
  for (const [name, { transformTemplates }] of Object.entries(renovate.customDatasources)) {
    for (const template of transformTemplates) assert.ok(!template.replaceAll('{{packageName}}', '').includes('{{'), `custom.${name}`);
  }
});

test('NEGATIVE: main\'s renovate.json before this change dates no release of any custom datasource (#2787)', async () => {
  for (const [name, { format, transformTemplates = [] }] of Object.entries(mainBeforeDates.customDatasources)) {
    assert.ok(!transformTemplates.join().includes('releaseTimestamp'), `custom.${name}`);
    if (format !== 'html' || !SAMPLES[name].file.endsWith('.html')) continue;
    const { releases } = await fetched(name, sample(name), mainBeforeDates);
    assert.ok(releases.length > 0, `custom.${name}`);
    assert.ok(releases.every((r) => r.releaseTimestamp === undefined), `custom.${name}`);
  }
});

test('NEGATIVE: main\'s renovate.json before this change finds no curl-cacert release at all: the page links /ca/cacert-….pem and extractVersion starts at cacert-', async () => {
  const cacert = pins().filter((p) => p.name === 'curl-cacert');
  assert.ok(cacert.length > 0);
  for (const { dir, extractVersion } of cacert) {
    assert.deepEqual(versions(await fetched('curl-cacert', sample('curl-cacert'), mainBeforeDates), extractVersion), [], dir);
  }
});
