import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jsonata from 'jsonata';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixtures = join(root, 'scripts/test/fixtures/renovate');
const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
const mainBeforeDates = JSON.parse(readFileSync(join(fixtures, 'main-4009acb4.json'), 'utf8'));
const manager = renovate.customManagers.find((m) => m.managerFilePatterns.some((p) => p.includes('recipe')));

const SAMPLES = {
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
  freetype: {
    file: 'freetype-tags.json',
    changed: '[]',
    want: { '2.15.0': '2026-10-11T20:46:32.000Z', '2.14.3': '2026-03-22T15:09:33.000Z', '2.13.3': '2024-08-12T10:59:39.000Z' },
  },
  'google-cloud-sdk': {
    file: 'cloud-sdk-release.json',
    changed: '{}',
    want: { '593.0.0': '2026-11-10T14:09:48.746Z', '594.0.0': '2026-11-17T13:33:02.978Z', '594.0.1': '2026-11-22T15:01:00.377Z', '595.0.0': '2026-12-08T14:32:01.242Z', '596.0.0': '2026-12-15T13:18:03.191Z', '596.0.1': '2026-12-18T03:00:16.142Z' },
  },
  tzdata: {
    file: 'tzdata-listing.html',
    changed: '<li><a href="tzdata2026f.tar.gz">tzdata2026f.tar.gz</a></li>',
    want: { '1996l': '2013-01-04T22:02:00.000Z', '2026e': '2026-09-30T01:06:00.000Z', '2026f': '2026-10-28T07:16:00.000Z' },
  },
};

function pins() {
  const out = [];
  for (const dir of readdirSync(join(root, 'packages')).sort()) {
    const file = join(root, 'packages', dir, 'recipe.yaml');
    if (!existsSync(file)) continue;
    for (const { groups } of readFileSync(file, 'utf8').matchAll(new RegExp(manager.matchStrings[0], 'g'))) {
      if (groups.datasource.startsWith('custom.')) out.push({ dir, name: groups.datasource.slice('custom.'.length), extractVersion: groups.extractVersion });
    }
  }
  return out;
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
  for (const template of transformTemplates) data = await jsonata(template).evaluate(data);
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

test('each transform and the recipe\'s unchanged extractVersion turn the sample into versions with their release dates', async () => {
  for (const { dir, name, extractVersion } of pins()) {
    const got = versions(await fetched(name, sample(name)), extractVersion);
    assert.deepEqual(
      Object.fromEntries(got.map(([version, date]) => [version, new Date(date).toISOString()])),
      SAMPLES[name].want,
      `${dir}: custom.${name}`,
    );
    for (const [version, date] of got) assert.match(date, /Z$/, `${dir}: ${version} is dated ${date}, not in UTC`);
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

test('no transform has {{, which Renovate would expand as a Handlebars template before running it', () => {
  for (const [name, { transformTemplates }] of Object.entries(renovate.customDatasources)) {
    for (const template of transformTemplates) assert.ok(!template.includes('{{'), `custom.${name}`);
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
