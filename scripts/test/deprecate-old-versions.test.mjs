import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEEP, PLACEHOLDER_TEXT, dependentsOf, fixText, manifestsOf, ourRecipes, parse, plan, resolveWithPnpm, resolvedIn, run, undoOf } from '../deprecate-old-versions.mjs';
import { nextStep } from '../reserve-names.mjs';

const script = fileURLToPath(new URL('../deprecate-old-versions.mjs', import.meta.url));
const HOUR = 60 * 60 * 1000;
const scratch = mkdtempSync(join(tmpdir(), 'deprecate-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function packument(name, versions, manifest = {}) {
  const entries = Object.entries(versions);
  const time = Object.fromEntries(entries.map(([v, { age }]) => [v, new Date(Date.now() - age * HOUR).toISOString()]));
  return {
    name,
    'dist-tags': { latest: entries.at(-1)[0] },
    time: { ...time, modified: new Date().toISOString() },
    versions: Object.fromEntries(entries.map(([v, { text }]) => [v, {
      name,
      version: v,
      ...(/^0\.0\.0/.test(v) ? {} : manifest),
      ...(text ? { deprecated: text } : {}),
      dist: { tarball: `http://127.0.0.1/${v}.tgz`, integrity: `sha512-${'A'.repeat(86)}==` },
    }])),
  };
}

const BASH = '@ai-ecoverse/wasm-bash';
const GIT = '@ai-ecoverse/wasm-git';
const old = (...texts) => Object.fromEntries(texts.map((text, i) => [`5.3.0-${i + 1}`, { age: 900 - i, text }]));
const bash = (fixAge, ...texts) => packument(BASH, { '0.0.0': { age: 999 }, ...old(...texts), [`5.3.0-${texts.length + 1}`]: { age: fixAge } });
const git = () => packument(GIT, { '2.55.0-1': { age: 500 } }, { peerDependencies: { [BASH]: '*' } });

async function registry(packuments, hooks = {}) {
  const db = new Map(packuments.map((p) => [p.name, structuredClone(p)]));
  const state = { writes: 0, snapshots: new Map(), staleReads: 0 };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/-/v1/search') return send(200, { total: db.size, objects: [...db.keys()].map((name) => ({ package: { name } })) });
    const [, name, version] = /^\/((?:@[^/]+\/)?[^/]+)(?:\/([^/]+))?$/.exec(decodeURIComponent(url.pathname)) ?? [];
    let doc = db.get(name);
    if (!doc) return send(404, { error: 'not found' });
    if (req.method === 'PUT') {
      let body = '';
      for await (const chunk of req) body += chunk;
      state.writes++;
      if (hooks.stale) {
        if (!state.snapshots.has(name)) state.snapshots.set(name, doc);
        state.staleReads = hooks.stale;
      }
      db.set(name, JSON.parse(body));
      return send(200, { ok: true });
    }
    if (version) return send(200, doc.versions[doc['dist-tags'][version] ?? version]);
    const pnpm = req.headers['user-agent']?.startsWith('pnpm/');
    if (state.staleReads > 0 && state.snapshots.has(name) && !url.searchParams.has('write')) {
      doc = state.snapshots.get(name);
      state.staleReads--;
      if (pnpm) state.pnpmSawStale = true;
    }
    if (pnpm && hooks.pnpm) doc = hooks.pnpm(structuredClone(doc), state);
    return doc ? send(200, doc) : send(404, { error: 'not found' });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    texts: (name) => Object.fromEntries(Object.entries(db.get(name).versions).map(([v, m]) => [v, m.deprecated || ''])),
    state,
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

function fakeNpm2fa(url, fail = []) {
  const dir = mkdtempSync(join(scratch, 'npm-2fa-'));
  const file = join(dir, 'npm-2fa');
  const calls = join(dir, 'calls');
  writeFileSync(join(dir, 'npmrc'), `${url.replace('http:', '')}:_authToken=fake\n`);
  writeFileSync(file, `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
const n = fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').length - 1;
if (args[0] !== 'run' || args[1] !== 'deprecate' || args.at(-1) !== ${JSON.stringify(`--registry=${url}`)}) process.exit(9);
if (${JSON.stringify(fail)}.includes(n)) { console.error('npm error code E401'); process.exit(1); }
const r = spawnSync('npm', args.slice(1), { stdio: 'inherit', cwd: ${JSON.stringify(dir)}, env: { PATH: process.env.PATH, HOME: ${JSON.stringify(dir)}, NPM_CONFIG_USERCONFIG: ${JSON.stringify(join(dir, 'npmrc'))} } });
process.exit(r.status ?? 1);
`, { mode: 0o755 });
  return { file, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l).slice(2, 4)) : []) };
}

async function deprecate(packuments, options, { hooks, fail } = {}) {
  const npm = await registry(packuments, hooks);
  const npm2fa = fakeNpm2fa(npm.url, fail);
  const lines = [];
  try {
    const { name, ...rest } = options;
    const code = await run({ registry: npm.url, npm2fa: npm2fa.file, recipes: [], keep: {}, pollMs: 20, waitMs: 3000, log: (l) => lines.push(l), names: [name].flat(), ...rest });
    return { code, out: lines.join('\n'), calls: npm2fa.calls(), texts: npm.texts, state: npm.state };
  } finally {
    npm.close();
  }
}

test('22 December: every old version deprecated, a fix a few hours old: pnpm takes the placeholder for * and for wasm-git', async () => {
  const text = 'Security fixes are in 5.3.0-3. Please update.';
  const resolved = async (doc) => {
    const npm = await registry([doc, git()]);
    try {
      return await Promise.all([[BASH, BASH], [`${BASH}@*`, BASH], [GIT, GIT]].map(async ([spec, name]) => (await resolveWithPnpm(spec, name, { registry: npm.url })).problem));
    } finally {
      npm.close();
    }
  };
  const doc = bash(5, text, text);
  const placeholder = `gets the placeholder ${BASH}@0.0.0`;
  assert.deepEqual(await resolved(doc), ['', placeholder, placeholder]);
  doc.versions['0.0.0'].deprecated = PLACEHOLDER_TEXT;
  assert.deepEqual(await resolved(doc), ['', '', ''], 'the placeholder deprecated too');

  const r = await deprecate([bash(5, '', ''), git()], { name: BASH, fixed: '5.3.0-3', yes: true });
  assert.equal(r.code, 1);
  assert.match(r.out, /REFUSED: 5\.3\.0-3 is not a day old/);
  assert.deepEqual(r.calls, []);
});

test('the placeholder goes first, then exactly the older versions, each with its own text', async () => {
  const r = await deprecate([bash(30, 'Use 5.3.0-2.', ''), git()], { name: BASH, fixed: '5.3.0-3', yes: true });
  assert.equal(r.code, 0, r.out);
  const text = `Security fixes are in 5.3.0-3. Please update: npm install -g ${BASH}@5.3.0-3`;
  assert.deepEqual(r.calls, [[`${BASH}@0.0.0`, PLACEHOLDER_TEXT], [`${BASH}@5.3.0-1 || 5.3.0-2`, text]]);
  assert.deepEqual(r.texts(BASH), { '0.0.0': PLACEHOLDER_TEXT, '5.3.0-1': text, '5.3.0-2': text, '5.3.0-3': '' });
  assert.match(r.out, /<5\.3\.0-3 matches 2, 2 to deprecate:\n {4}5\.3\.0-1 \(now: Use 5\.3\.0-2\.\)\n {4}5\.3\.0-2$/m);
  assert.match(r.out, /after the change:\n {2}@ai-ecoverse\/wasm-bash: @ai-ecoverse\/wasm-bash@5\.3\.0-3\n.*wasm-bash@\*: @ai-ecoverse\/wasm-bash@5\.3\.0-3\n.*wasm-git: @ai-ecoverse\/wasm-bash@5\.3\.0-3, @ai-ecoverse\/wasm-git@2\.55\.0-1/);
  assert.match(r.out, /^deprecate: PASS: /m);
});

test('without --yes it checks and prints, and changes nothing', async () => {
  const r = await deprecate([bash(30, ''), git()], { name: BASH, fixed: '5.3.0-2' });
  assert.equal(r.code, 0);
  assert.match(r.out, /before the change:/);
  assert.match(r.out, /DRY RUN: nothing changed/);
  assert.deepEqual([r.calls, r.state.writes], [[], 0]);
});

test('a second run has nothing to do', async () => {
  const done = packument(BASH, { '0.0.0': { age: 999, text: PLACEHOLDER_TEXT }, '5.3.0-1': { age: 900, text: fixText(BASH, '5.3.0-2') }, '5.3.0-2': { age: 30 } });
  const r = await deprecate([done], { name: BASH, fixed: '5.3.0-2', yes: true });
  assert.equal(r.code, 0);
  assert.match(r.out, /2 of them already have their text/);
  assert.match(r.out, /PASS: nothing to change/);
  assert.deepEqual(r.calls, []);
});

test('pnpm only runs once npm shows the change to it', async () => {
  const r = await deprecate([bash(30, '')], { name: BASH, fixed: '5.3.0-2', yes: true }, { hooks: { stale: 5 } });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.state.staleReads, 0);
  assert.equal(r.state.pnpmSawStale, undefined);
});

const before = { '0.0.0': '', '5.3.0-1': 'Use 5.3.0-2.', '5.3.0-2': '', '5.3.0-3': '' };
const undoCalls = [[`${BASH}@5.3.0-1`, 'Use 5.3.0-2.'], [`${BASH}@5.3.0-2`, ''], [`${BASH}@0.0.0`, '']];

test('a placeholder after the change: every text goes back to what it was', async () => {
  const pnpm = (doc, state) => {
    if (doc.name === BASH && state.writes >= 2) doc.versions = { '0.0.0': doc.versions['0.0.0'] };
    if (doc.name === BASH && state.writes >= 2) doc['dist-tags'].latest = '0.0.0';
    return doc;
  };
  const r = await deprecate([bash(30, 'Use 5.3.0-2.', ''), git()], { name: BASH, fixed: '5.3.0-3', yes: true }, { hooks: { pnpm } });
  assert.equal(r.code, 1);
  assert.match(r.out, /^deprecate: TAKEN BACK: @ai-ecoverse\/wasm-bash gets the placeholder @ai-ecoverse\/wasm-bash@0\.0\.0; .*wasm-git gets the placeholder/m);
  assert.deepEqual(r.calls.slice(2), undoCalls);
  assert.deepEqual(r.texts(BASH), before);
});

test('a dependent that gets nothing after the change takes it back too', async () => {
  const pnpm = (doc, state) => (doc.name === GIT && state.writes >= 2 ? null : doc);
  const r = await deprecate([bash(30, 'Use 5.3.0-2.', ''), git()], { name: BASH, fixed: '5.3.0-3', yes: true }, { hooks: { pnpm } });
  assert.equal(r.code, 1);
  assert.match(r.out, /TAKEN BACK: @ai-ecoverse\/wasm-git gets nothing: .*404/);
  assert.deepEqual(r.texts(BASH), before);
});

test('a failed second write takes the placeholder back, and a change npm never shows is taken back', async () => {
  const half = await deprecate([bash(30, 'Use 5.3.0-2.', '')], { name: BASH, fixed: '5.3.0-3', yes: true }, { fail: [2] });
  assert.equal(half.code, 1);
  assert.match(half.out, /npm-2fa exited 1: npm error code E401/);
  assert.match(half.out, /TAKEN BACK: npm-2fa failed/);
  assert.deepEqual(half.calls.slice(2), [[`${BASH}@0.0.0`, '']]);
  assert.deepEqual(half.texts(BASH), before);

  const none = await deprecate([bash(30, 'Use 5.3.0-2.', '')], { name: BASH, fixed: '5.3.0-3', yes: true }, { fail: [1] });
  assert.match(none.out, /TAKEN BACK: npm-2fa failed/);
  assert.equal(none.calls.length, 1, 'nothing had changed, so nothing is written again');

  const hidden = await deprecate([bash(30, 'Use 5.3.0-2.', '')], { name: BASH, fixed: '5.3.0-3', yes: true, waitMs: 50 }, { hooks: { stale: 1e9 } });
  assert.match(hidden.out, /TAKEN BACK: npm did not show the change/);
  assert.deepEqual(hidden.texts(BASH), before);
});

test('when the change can\'t be taken back it says so and prints the commands', async () => {
  const pnpm = (doc, state) => (state.writes >= 2 ? null : doc);
  const r = await deprecate([bash(30, 'Use 5.3.0-2.', '')], { name: BASH, fixed: '5.3.0-3', yes: true, waitMs: 50 }, { hooks: { pnpm }, fail: [3, 4, 5] });
  assert.equal(r.code, 1);
  assert.match(r.out, /NOT TAKEN BACK: [^]*run by hand:\n {2}npm-2fa run deprecate '@ai-ecoverse\/wasm-bash@5\.3\.0-1' 'Use 5\.3\.0-2\.'\n {2}npm-2fa run deprecate '@ai-ecoverse\/wasm-bash@5\.3\.0-2' ''\n {2}npm-2fa run deprecate '@ai-ecoverse\/wasm-bash@0\.0\.0' ''$/);
});

test('a dependent that already gets nothing: refused before any change', async () => {
  const broken = packument(GIT, { '2.55.0-1': { age: 500 } }, { dependencies: { [BASH]: '9.9.9-9' } });
  const r = await deprecate([bash(30, ''), broken], { name: BASH, fixed: '5.3.0-2', yes: true });
  assert.equal(r.code, 1);
  assert.match(r.out, /REFUSED: @ai-ecoverse\/wasm-git can't be installed even before the change/);
  assert.deepEqual(r.calls, []);
});

test('--placeholders deprecates only the placeholders, also on the day of the first release', async () => {
  const fresh = packument(BASH, { '0.0.0-stage': { age: 48 }, '0.0.0': { age: 47 }, '5.3.0-1': { age: 1 } });
  const r = await deprecate([fresh], { name: BASH, placeholdersOnly: true, yes: true });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls, [[`${BASH}@0.0.0 || 0.0.0-stage`, PLACEHOLDER_TEXT]]);
  assert.deepEqual(r.texts(BASH), { '0.0.0-stage': PLACEHOLDER_TEXT, '0.0.0': PLACEHOLDER_TEXT, '5.3.0-1': '' });
  const reserved = await deprecate([packument(BASH, { '0.0.0': { age: 48 } })], { name: BASH, placeholdersOnly: true, yes: true });
  assert.equal(reserved.code, 1);
  assert.match(reserved.out, /REFUSED: @ai-ecoverse\/wasm-bash has no real release yet/);
  const missing = await deprecate([], { name: BASH, placeholdersOnly: true, yes: true });
  assert.match(missing.out, /REFUSED: @ai-ecoverse\/wasm-bash is not on npm/);
});

const SED = '@ai-ecoverse/wasm-sed';
const reserved = (name, manifest) => packument(name, { '0.0.0': { age: 999 }, '1.0.0-1': { age: 90 } }, manifest);
const three = () => [reserved(BASH), reserved(SED), reserved(GIT, { peerDependencies: { [BASH]: '*' } })];
const all = { name: [BASH, SED, GIT], placeholdersOnly: true, yes: true };
const deprecated = (r) => [BASH, SED, GIT].map((name) => r.texts(name)['0.0.0'] === PLACEHOLDER_TEXT);

test('--placeholders takes several packages: every write, then one wait for npm, then each install once', async () => {
  const r = await deprecate(three(), all, { hooks: { stale: 5 } });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls, [BASH, SED, GIT].map((name) => [`${name}@0.0.0`, PLACEHOLDER_TEXT]));
  assert.deepEqual(deprecated(r), [true, true, true]);
  assert.equal(r.state.pnpmSawStale, undefined);
  assert.equal(r.out.match(/after the change:/g).length, 1);
  assert.equal(r.out.split('after the change:')[1].match(/^ {2}@ai-ecoverse\/wasm-git: /gm).length, 1, 'also a dependent of wasm-bash');
  assert.equal(r.out.match(/^deprecate: PASS: /gm).length, 3);
});

test('a broken install takes back only the packages behind it', async () => {
  const pnpm = (doc, state) => (doc.name === GIT && state.writes >= 3 ? null : doc);
  const r = await deprecate(three(), all, { hooks: { pnpm } });
  assert.equal(r.code, 1);
  assert.deepEqual(deprecated(r), [false, true, false]);
  assert.match(r.out, /^deprecate: TAKEN BACK: @ai-ecoverse\/wasm-git gets nothing: .*wasm-bash is as it was$/m);
  assert.match(r.out, /^deprecate: PASS: @ai-ecoverse\/wasm-sed@0\.0\.0$/m);
});

test('a failed write stops the list; what is done is checked and stays, and the same command goes on from there', async () => {
  const r = await deprecate(three(), all, { fail: [2] });
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 2, 'nothing after the failure');
  assert.deepEqual(deprecated(r), [true, false, false]);
  assert.match(r.out, /^deprecate: PASS: @ai-ecoverse\/wasm-bash@0\.0\.0$/m);
  assert.match(r.out, /^deprecate: TAKEN BACK: npm-2fa failed\. @ai-ecoverse\/wasm-sed is as it was$/m);
  assert.match(r.out, /^deprecate: NOT DONE: @ai-ecoverse\/wasm-git: /m);
});

test('one package that can\'t be done refuses the whole list before any change', async () => {
  const r = await deprecate([reserved(BASH), packument(SED, { '0.0.0': { age: 48 } })], { ...all, name: [BASH, SED, GIT] });
  assert.equal(r.code, 1);
  assert.match(r.out, /REFUSED: @ai-ecoverse\/wasm-sed has no real release yet\ndeprecate: REFUSED: @ai-ecoverse\/wasm-git is not on npm$/);
  assert.deepEqual(r.calls, []);
});

test('the range follows semver with includePrerelease, and what it may match is checked', () => {
  const p = packument('x', { '0.0.0': { age: 99 }, '5.2.0-9': { age: 90 }, '5.3.0-1': { age: 80 }, '5.3.0-10': { age: 70 }, '5.3.0': { age: 60 }, '5.4.0-1': { age: 50 } });
  const matched = (range) => plan(p, { fixed: '5.4.0-1', range }).matched;
  assert.deepEqual(matched(), ['5.2.0-9', '5.3.0-1', '5.3.0-10', '5.3.0']);
  assert.deepEqual(matched('>=5.3.0-1 <5.3.0'), ['5.3.0-1', '5.3.0-10']);
  const problems = (options, doc = p) => plan(doc, { fixed: '5.4.0-1', ...options }).problems;
  assert.deepEqual(problems({}), []);
  assert.match(problems({ range: '>=5.3.0' }).join(), />=5\.3\.0 also matches 5\.4\.0-1, not older than 5\.4\.0-1/);
  assert.match(problems({ range: '<5.0.0' }).join(), /matches no version/);
  assert.match(problems({ range: 'old' }).join(), /"old" is not a semver range/);
  assert.match(problems({ fixed: '5.3.0' }).join(), /5\.3\.0 is not npm's latest, 5\.4\.0-1 is/);
  assert.match(problems({ fixed: '5.5.0-1' }).join(), /x@5\.5\.0-1 is not on npm/);
  assert.match(problems({ keep: { '5.1.0-1': 'gone' } }).join(), /keeps 5\.1\.0-1, which npm doesn't have/);
  const bad = structuredClone(p);
  bad.versions['5.4.0-1'].deprecated = 'broken';
  assert.match(problems({}, bad).join(), /5\.4\.0-1 is itself deprecated: broken/);
  assert.match(problems({ now: Date.parse(p.time['5.4.0-1']) + 24 * HOUR }).join(), /not a day old/);
  assert.deepEqual(problems({ now: Date.parse(p.time['5.4.0-1']) + 24 * HOUR + 1 }), []);
});

test('versions on the keep list are never written, and each has a reason', async () => {
  assert.ok(KEEP['@ai-ecoverse/wasix-gnupg']['2.4.9-18'] && KEEP[GIT]['2.55.1-1']);
  for (const [name, versions] of Object.entries(KEEP)) for (const [v, reason] of Object.entries(versions)) assert.ok(reason.length > 10, `${name}@${v}`);
  const doc = packument(GIT, { '2.55.0-1': { age: 90 }, '2.55.1-1': { age: 80 }, '2.56.1-1': { age: 30 } });
  const r = await deprecate([doc], { name: GIT, fixed: '2.56.1-1', yes: true, keep: undefined });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls.map(([spec]) => spec), [`${GIT}@2.55.0-1`]);
  assert.match(r.out, /kept: 2\.55\.1-1 \(A Chrome test/);
});

test('dependents: direct and indirect ones, by any kind of dependency, from npm\'s search and our recipes', async () => {
  const dep = (name, manifest) => packument(name, { '1.0.0-1': { age: 99 } }, manifest);
  const npm = await registry([dep('a'), dep('b', { peerDependencies: { a: '*' } }), dep('c', { optionalDependencies: { b: '1.0.0-1' } }), dep('d', { dependencies: { z: '1' } })]);
  try {
    assert.ok(ourRecipes().includes(BASH));
    assert.deepEqual(dependentsOf('a', await manifestsOf({ registry: npm.url, recipes: ['not-on-npm'] })), ['b', 'c']);
  } finally {
    npm.close();
  }
});

test('undo restores each former text, the last write first', () => {
  const p = bash(30, 'one', '', 'one');
  assert.deepEqual(undoOf([{ versions: ['0.0.0'] }, { versions: ['5.3.0-1', '5.3.0-2', '5.3.0-3'] }], p), [
    { text: 'one', versions: ['5.3.0-1', '5.3.0-3'] },
    { text: '', versions: ['5.3.0-2'] },
    { text: '', versions: ['0.0.0'] },
  ]);
  assert.deepEqual(resolvedIn('lockfileVersion: \'9.0\'\n\npackages:\n\n  \'@a/b@1.0.0-1\':\n    engines: {node: x}\n\n  c@2.0.0:\n    resolution: {}\n\nsnapshots:\n\n  d@3.0.0: {}\n'), [{ name: '@a/b', version: '1.0.0-1' }, { name: 'c', version: '2.0.0' }]);
});

test('the command line, and the command reserve-names prints', () => {
  assert.deepEqual(parse([`${BASH}@5.3.0-29`]), { yes: false, placeholdersOnly: false, names: [BASH], fixed: '5.3.0-29' });
  assert.deepEqual(parse([`${BASH}@5.3.0-29`, '--range', '<5.3.0-25', '--yes']), { yes: true, placeholdersOnly: false, names: [BASH], fixed: '5.3.0-29', range: '<5.3.0-25' });
  for (const argv of [[], [BASH], [`${BASH}@latest`], ['--placeholders'], [`${BASH}@1.0.0`, '--placeholders'], [BASH, '--placeholders', '--range', '*'], [`${BASH}@1.0.0`, '--range'], [`${BASH}@1.0.0`, '--force'], [`${BASH}@1.0.0`, 'x'], [`${BASH}@1.0.0`, `${GIT}@1.0.0`], [BASH, `${GIT}@1.0.0`, '--placeholders']]) assert.equal(parse(argv), null, argv.join(' '));
  const [, args] = nextStep(BASH).split('node scripts/deprecate-old-versions.mjs ');
  assert.deepEqual(parse(args.split(' ')), { yes: true, placeholdersOnly: true, names: [BASH] });
  assert.deepEqual(parse([BASH, GIT, BASH, '--placeholders']), { yes: false, placeholdersOnly: true, names: [BASH, GIT] });
  const r = spawnSync(process.execPath, [script, BASH], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^usage: /);
});
