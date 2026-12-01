import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { recipeCommit, recipeTag, recipeVersion, userAgent, versionStdout } from '../../packages/wasi-newrelic/cert/lib/version.mjs';

const dir = new URL('../../packages/wasi-newrelic/', import.meta.url);
const read = (path) => readFileSync(new URL(path, dir), 'utf8');
const pkg = JSON.parse(read('package/package.json'));
const recipe = read('recipe.yaml');
const listed = (sub, keep) => readdirSync(new URL(sub, dir)).filter(keep).map((f) => `${sub}${f}`);
const pinnable = [
  ...listed('cert/', (f) => f.endsWith('.mjs') || f === 'meta.json'),
  ...listed('cert/lib/', (f) => f.endsWith('.mjs')),
  ...listed('test/', (f) => f.endsWith('.mjs')),
  ...listed('test/e2e/', (f) => f.endsWith('.mjs')),
];

const says = (version) => `newrelic version ${version}\n`;
const agent = (version) => `newrelic-cli/${version} (https://github.com/newrelic/newrelic-cli)`;
const PUBLISHED_VERSION = 'newrelic version 0.117.0\n';
const PUBLISHED_AGENT = 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)';
const MAIN_PINS = [
  "  assert.equal(version.stdout, 'newrelic version 0.117.0\\n')",
  "  assert.equal(seen[0].agent, 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)')",
  "    assert.equal(version.stdout, 'newrelic version 0.117.0\\n')",
  "      assert.equal(seen[0].agent, 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)')",
  '"as cone (addUser, users enforce): newrelic version → newrelic version 0.117.0; newrelic --help lists the commands as newrelic',
  "sends one POST https://api.newrelic.com/graphql with Api-Key: <key>, newrelic-cli/0.117.0's User-Agent and the query",
];
const STRICT = [
  'assert.equal(seen.length, 1, JSON.stringify(seen))',
  "assert.equal(seen[0].method, 'POST')",
  "assert.equal(seen[0].url, 'https://api.newrelic.com/graphql')",
  'assert.equal(seen[0].key, KEY)',
  'assert.equal(seen[0].agent, userAgent())',
  'assert.equal(JSON.parse(seen[0].body).query, QUERY)',
];

const fails = (actual, expected, label) => assert.throws(() => assert.equal(actual, expected), { code: 'ERR_ASSERTION' }, label);

function pins(text, v = recipeVersion(), commit = recipeCommit()) {
  const [major, minor] = v.split('.');
  const found = [];
  if (/newrelic version \\?v?\d/.test(text)) found.push("newrelic version's text");
  if (/newrelic-cli\\?\/v?\d/.test(text)) found.push('a User-Agent version');
  if (text.includes(`${major}.${minor}.`)) found.push(`${major}.${minor}.`);
  if (text.includes(`${major}\\.${minor}\\.`)) found.push(`${major}.${minor}. as a regex`);
  if (text.includes(commit.slice(0, 7))) found.push(`the commit ${commit.slice(0, 7)}`);
  return found;
}

test('recipe.yaml and package.json agree on the upstream version and commit', () => {
  const v = recipeVersion();
  const commit = recipeCommit();
  assert.equal(recipeVersion(recipe), v);
  assert.equal(pkg.homescoop.upstream, v);
  assert.match(pkg.version, new RegExp(`^${v.replaceAll('.', '\\.')}-\\d+$`));
  assert.equal(pkg.homescoop.source, `newrelic/newrelic-cli@${commit}`);
  assert.equal(recipeTag(), `v${v}`);
  assert.match(recipe, new RegExp(`^  url: "https://github\\.com/newrelic/newrelic-cli/archive/${commit}\\.tar\\.gz"$`, 'm'));
});

test('no cert spec or test pins a newrelic version or commit, so a Renovate bump needs no spec edit', () => {
  for (const f of pinnable) assert.deepEqual(pins(read(f)), [], `${f} pins the upstream`);
  for (const [f, indent] of [['cert/checklist.mjs', '  '], ['test/e2e/newrelic.test.mjs', '    ']]) {
    const text = read(f);
    assert.ok(text.includes(`${indent}assert.equal(version.stdout, versionStdout())\n`), `${f} checks newrelic version against recipe.yaml`);
    assert.ok(text.includes(`${indent}assert.equal(seen[0].agent, userAgent())\n`), `${f} checks the User-Agent against recipe.yaml`);
  }
  assert.ok(read('cert/checklist.mjs').includes("import { userAgent, versionStdout } from './lib/version.mjs'\n"));
  assert.ok(read('test/e2e/newrelic.test.mjs').includes("import { userAgent, versionStdout } from '../../cert/lib/version.mjs'\n"));
});

test("recipe.yaml's notes and comments name no newrelic-cli version or commit", () => {
  const notes = /^ {2}notes: \|\n((?: {4}.*\n)+)/m.exec(recipe)[1];
  const comments = recipe.split('\n').filter((line) => /^\s*#/.test(line)).join('\n');
  for (const [what, text] of [['notes', notes], ['comments', comments]]) {
    assert.doesNotMatch(text, /newrelic-cli v?\d/, `recipe.yaml ${what} name a newrelic-cli version`);
    assert.doesNotMatch(text, /commit [0-9a-f]{7}/, `recipe.yaml ${what} name a commit`);
    assert.ok(!text.includes(recipeVersion()), `recipe.yaml ${what} name ${recipeVersion()}`);
  }
});

test('the API-key rows stay as strict: one POST to api.newrelic.com/graphql with the key, the User-Agent and the query, and nothing else', () => {
  const checklist = read('cert/checklist.mjs');
  assert.ok(checklist.includes(`  let seen = await requests(ctx)\n${STRICT.map((line) => `  ${line}`).join('\n')}\n`), 'cert/checklist.mjs');
  const e2e = read('test/e2e/newrelic.test.mjs');
  assert.ok(e2e.includes("for (const blocking of ['sync', 'async']) {\n  test(`NEW_RELIC_API_KEY reaches api.newrelic.com/graphql as Api-Key, in one request (${blocking} host)`"), 'the e2e test runs on the sync and the async host');
  assert.ok(e2e.includes(`      assert.deepEqual(JSON.parse(query.stdout), { actor: { user: { name: 'Cert User via api.newrelic.com' } } })\n${STRICT.map((line) => `      ${line}`).join('\n')}\n    } finally {`), 'test/e2e/newrelic.test.mjs');
});

test("newrelic version and the User-Agent that name recipe.yaml's version pass", () => {
  const v = recipeVersion();
  assert.equal(says(v), versionStdout());
  assert.equal(agent(v), userAgent());
  assert.equal(versionStdout(v), versionStdout());
  assert.equal(userAgent(v), userAgent());
});

test('a future upstream passes with no spec change', () => {
  const next = recipe
    .replace(/^version: ".*"$/m, 'version: "0.118.0"')
    .replace(/^ {2}commit: ".*"$/m, '  commit: "0123456789abcdef0123456789abcdef01234567"');
  const v = recipeVersion(next);
  assert.equal(v, '0.118.0');
  assert.equal(recipeTag(next), 'v0.118.0');
  assert.equal(recipeCommit(next), '0123456789abcdef0123456789abcdef01234567');
  assert.equal(says('0.118.0'), versionStdout(v));
  assert.equal(agent('0.118.0'), userAgent(v));
  fails(says(recipeVersion()), versionStdout(v));
  fails(agent(recipeVersion()), userAgent(v));
});

test('NEGATIVE: the previously published wasi-newrelic (0.117.0-1) fails the version and User-Agent rows at recipe.yaml', () => {
  assert.notEqual(recipeVersion(), '0.117.0');
  fails(PUBLISHED_VERSION, versionStdout());
  fails(PUBLISHED_AGENT, userAgent());
  assert.equal(PUBLISHED_VERSION, versionStdout('0.117.0'));
  assert.equal(PUBLISHED_AGENT, userAgent('0.117.0'));
});

test('NEGATIVE: a wrong version fails, with no prefix match and literal dots', () => {
  fails(says('0.117.10'), versionStdout('0.117.1'), '0.117.10 for 0.117.1');
  fails(agent('0.117.10'), userAgent('0.117.1'), '0.117.10 for 0.117.1');
  const v = recipeVersion();
  const [major, minor, patch] = v.split('.').map(Number);
  for (const wrong of [`${major}.${minor}.${patch + 1}`, `${major}.${minor}.${patch}0`, `${major}.${minor}0.${patch}`, `1${v}`, `${v}.0`, `v${v}`, v.replaceAll('.', 'x'), `${major}.${minor + 1}.${patch}`, `${major + 1}.${minor}.${patch}`, v.slice(0, -1)]) {
    fails(says(wrong), versionStdout(), `newrelic version ${wrong}`);
    fails(agent(wrong), userAgent(), `newrelic-cli/${wrong}`);
  }
});

test('NEGATIVE: anything more or less than the one version line fails', () => {
  const v = recipeVersion();
  const good = says(v);
  for (const bad of ['', '\n', 'newrelic version\n', `newrelic version ${v}`, `newrelic version ${v}\r\n`, `newrelic version  ${v}\n`, `${good}${good}`, `${good}A newer version of the New Relic CLI is available\n`, `level=info msg="checking for updates"\n${good}`, `New Relic CLI version ${v}\n`, ` ${good}`]) {
    fails(bad, versionStdout(), JSON.stringify(bad));
  }
});

test('NEGATIVE: a User-Agent other than newrelic-cli/<version> with its URL fails', () => {
  const v = recipeVersion();
  for (const bad of ['', `newrelic-cli/${v}`, `newrelic-cli/${v} `, `newrelic-cli/v${v} (https://github.com/newrelic/newrelic-cli)`, `newrelic-cli/${v} (https://github.com/newrelic/newrelic-client-go)`, `X-newrelic-cli/${v} (https://github.com/newrelic/newrelic-cli)`, `${agent(v)} go-http-client/1.1`, 'Go-http-client/1.1']) {
    fails(bad, userAgent(), JSON.stringify(bad));
  }
});

test("NEGATIVE: main's hard-coded 0.117.0 rows pin the upstream and fail the built 0.117.1, which the recipe-driven rows pass", () => {
  for (const line of MAIN_PINS) assert.notDeepEqual(pins(line, '0.117.1', '68884ea61cd53b328e3bf391dc61995173ed8dd6'), [], line);
  fails('newrelic version 0.117.1\n', 'newrelic version 0.117.0\n');
  fails('newrelic-cli/0.117.1 (https://github.com/newrelic/newrelic-cli)', 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)');
  assert.equal('newrelic version 0.117.1\n', versionStdout('0.117.1'));
  assert.equal('newrelic-cli/0.117.1 (https://github.com/newrelic/newrelic-cli)', userAgent('0.117.1'));
  assert.deepEqual(pins("  assert.equal(version.stdout, versionStdout())", '0.117.1', '68884ea61cd53b328e3bf391dc61995173ed8dd6'), []);
  assert.notDeepEqual(pins('/^newrelic version 0\\.117\\.1\\n$/', '0.117.1', '68884ea61cd53b328e3bf391dc61995173ed8dd6'), []);
  assert.notDeepEqual(pins("'newrelic-cli\\/0\\.117'", '0.117.1', '68884ea61cd53b328e3bf391dc61995173ed8dd6'), []);
  assert.notDeepEqual(pins("source names 68884ea", '0.117.1', '68884ea61cd53b328e3bf391dc61995173ed8dd6'), []);
});

test('NEGATIVE: a recipe with no X.Y.Z version, no source.commit or no source.tag fails', () => {
  assert.throws(() => recipeVersion(recipe.replace(/^version: ".*"$/m, 'version: "latest"')), /recipe\.yaml names no X\.Y\.Z version/);
  assert.throws(() => recipeVersion('name: wasi-newrelic\n'), /recipe\.yaml names no X\.Y\.Z version/);
  assert.throws(() => recipeCommit(recipe.replace(/^ {2}commit: ".*"$/m, '  commit: "68884ea"')), /recipe\.yaml names no 40-hex source\.commit/);
  assert.throws(() => recipeCommit(recipe.replace(/^ {2}commit: ".*"\n/m, '')), /recipe\.yaml names no 40-hex source\.commit/);
  const elsewhere = recipe.replace(/^ {2}commit: ".*"\n/m, '').replace(/^toolchain:\n/m, `toolchain:\n  commit: "${recipeCommit()}"\n`);
  assert.throws(() => recipeCommit(elsewhere), /recipe\.yaml names no 40-hex source\.commit/, 'only source.commit counts');
  assert.throws(() => recipeTag(recipe.replace(/^ {2}tag: ".*"\n/m, '')), /recipe\.yaml names no source\.tag/);
});
