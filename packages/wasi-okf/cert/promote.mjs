import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtures = fileURLToPath(new URL('../test/fixtures/valid/', import.meta.url));
const tree = (base) =>
  readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(base, join(e.parentPath, e.name)))
    .sort();

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  const json = (r) => {
    try {
      return JSON.parse(r.stdout);
    } catch {
      assert.fail(`stdout is not JSON: ${out(r)}`);
    }
  };
  const unchanged = (r, command) => {
    const v = json(r);
    assert.equal(v.command, command, out(r));
    assert.equal(v.valid, true, out(r));
    assert.equal(v.errors, 0, out(r));
    assert.equal(v.warnings, 4, out(r));
    assert.deepEqual([...new Set(v.findings.map((f) => f.severity))], ['WARN'], out(r));
    assert.deepEqual(
      v.findings.map((f) => f.rule).sort(),
      ['okf/legacy/citations', 'okf/legacy/timestamp', 'okf/legacy/timestamp', 'okf/legacy/timestamp'],
      out(r),
    );
  };

  const bundle = '/home/app/promote';
  for (const path of tree(fixtures)) await write(`${bundle}/${path}`, readFileSync(join(fixtures, path), 'utf8'));

  let r = await run(['okf', 'validate', bundle, '--promote', 'okf/legacy/citations']);
  assert.equal(r.status, 1, `a promoted warning fails validate: ${out(r)}`);
  unchanged(r, 'validate');

  r = await run(['okf', 'validate', '--promote', 'okf/lifecycle/stale', '--promote', 'okf/legacy/timestamp', bundle]);
  assert.equal(r.status, 1, `each --promote adds a rule: ${out(r)}`);
  unchanged(r, 'validate');

  r = await run(['okf', 'validate', bundle, '--promote', 'okf/lifecycle/stale', '--promote', 'okf/links/broken']);
  assert.equal(r.status, 0, `warnings of other rules don't fail: ${out(r)}`);
  unchanged(r, 'validate');

  r = await run(['okf', 'validate', bundle, '--promote', 'okf/legacy/citations', '--exit-zero']);
  assert.equal(r.status, 0, `--exit-zero overrides a promoted warning: ${out(r)}`);
  unchanged(r, 'validate');

  r = await run(['okf', 'validate', bundle, '--format', 'sarif', '--promote', 'okf/legacy/citations']);
  assert.equal(r.status, 1, out(r));
  const sarif = json(r);
  assert.equal(sarif.version, '2.1.0', out(r));
  assert.deepEqual([...new Set(sarif.runs[0].results.map((x) => x.level))], ['warning'], `SARIF levels stay warning: ${out(r)}`);
  assert.ok(sarif.runs[0].results.some((x) => x.ruleId === 'okf/legacy/citations'), out(r));

  r = await run(['okf', 'lint', bundle, '--promote', 'okf/legacy/timestamp']);
  assert.equal(r.status, 1, `a promoted warning fails lint: ${out(r)}`);
  unchanged(r, 'lint');

  r = await run(['okf', 'lint', bundle, '--promote', 'okf/lifecycle/stale']);
  assert.equal(r.status, 0, out(r));
  unchanged(r, 'lint');

  r = await run(['okf', 'lint', bundle, '--promote', 'okf/legacy/timestamp', '--exit-zero']);
  assert.equal(r.status, 4, out(r));
  assert.match(r.stderr, /unknown lint flag: --exit-zero/, out(r));

  for (const extra of [[], ['--exit-zero']]) {
    r = await run(['okf', 'validate', bundle, '--promote', 'okf/nope', ...extra]);
    assert.equal(r.status, 4, `an unknown rule ID is a usage error: ${out(r)}`);
    assert.match(r.stderr, /unknown rule ID "okf\/nope" for --promote \(see okf schema validate\)/, out(r));
  }
  r = await run(['okf', 'lint', bundle, '--promote', 'okf/nope']);
  assert.equal(r.status, 4, out(r));
  assert.match(r.stderr, /unknown rule ID "okf\/nope" for --promote \(see okf schema lint\)/, out(r));
  r = await run(['okf', 'validate', bundle, '--promote']);
  assert.equal(r.status, 4, out(r));
  assert.match(r.stderr, /--promote requires a rule ID/, out(r));

  await write(`${bundle}/tables/bad.md`, '---\ntitle: x\n---\nbody\n');
  r = await run(['okf', 'lint', bundle, '--promote', 'okf/frontmatter/type-required']);
  assert.equal(r.status, 0, `lint drops errors, so promoting an error rule doesn't fail it: ${out(r)}`);
  assert.ok(!json(r).findings.some((f) => f.rule === 'okf/frontmatter/type-required'), out(r));
  r = await run(['okf', 'lint', bundle, '--promote', 'okf/frontmatter/title-recommended', '--promote', 'okf/frontmatter/tags-recommended']);
  assert.equal(r.status, 1, out(r));
  r = await run(['okf', 'validate', bundle, '--promote', 'okf/lifecycle/stale']);
  assert.equal(r.status, 1, `errors still fail validate: ${out(r)}`);
  assert.equal(json(r).valid, false, out(r));
  r = await run(['okf', 'validate', bundle, '--promote', 'okf/legacy/citations', '--exit-zero']);
  assert.equal(r.status, 0, out(r));

  for (const command of ['validate', 'lint']) {
    r = await run(['okf', 'schema', command]);
    assert.equal(r.status, 0, out(r));
    const promote = json(r).flags.find((f) => f.name === 'promote');
    assert.ok(promote, `okf schema ${command} lists --promote: ${out(r)}`);
    assert.equal(promote.repeatable, true, out(r));
    for (const id of ['okf/legacy/citations', 'okf/lifecycle/stale', 'okf/sources/footnote-unmatched']) assert.ok(promote.values.includes(id), `${id}: ${out(r)}`);
    assert.deepEqual(promote.values, [...promote.values].sort(), out(r));
  }
  console.log('promote: validate/lint --promote fail on a matching warning only, keep the report and SARIF levels, repeat, yield to --exit-zero, reject unknown or missing rule IDs with rc 4; okf schema lists the rule IDs');
}
