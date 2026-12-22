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
  const { run, write, read, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  const bundle = '/home/app/preview';
  const files = tree(fixtures);
  for (const path of files) await write(`${bundle}/${path}`, readFileSync(join(fixtures, path), 'utf8'));
  const indexes = ['datasets/index.md', 'index.md', 'playbooks/index.md', 'tables/index.md'];

  const snapshot = async () => {
    const r = await run(['bash', '-c', 'shopt -s globstar dotglob nullglob; for f in **/*; do stat -c "%n %F %s %y" "$f"; [ -d "$f" ] || sha256sum "$f"; done'], { cwd: bundle });
    assert.equal(r.status, 0, `snapshot: ${out(r)}`);
    assert.equal(r.stderr, '', `snapshot: ${out(r)}`);
    return r.stdout;
  };
  const preview = async (args, cwd = '/home') => {
    const before = await snapshot();
    const r = await run(['okf', 'index', ...args], { cwd });
    assert.equal(r.status, 0, `okf index ${args.join(' ')}: ${out(r)}`);
    assert.equal(await snapshot(), before, `okf index ${args.join(' ')} leaves every file as it was`);
    const v = JSON.parse(r.stdout);
    assert.equal(v.dry_run, true, out(r));
    assert.equal(v.count, indexes.length, out(r));
    return Object.fromEntries(v.indexes.map((x) => [relative(bundle, x.path), x.action]));
  };
  const every = (action) => Object.fromEntries(indexes.map((path) => [path, action]));

  const first = await snapshot();
  for (const path of files) assert.ok(first.includes(`${path} regular file`), `the snapshot covers ${path}: ${first}`);
  assert.deepEqual(await preview([bundle, '--dry-run']), every('create'));
  for (const path of indexes) assert.equal(await read(`${bundle}/${path}`), null, `${path} is not written`);

  let r = await run(['okf', 'index', bundle]);
  assert.equal(r.status, 0, out(r));
  assert.notEqual(await snapshot(), first, 'the snapshot sees a real okf index');
  const written = await read(`${bundle}/tables/index.md`);
  assert.deepEqual(await preview(['--dry-run', '.'], bundle), every('unchanged'));

  const mine = '# Tables\n\nWritten by hand.\n';
  await write(`${bundle}/tables/index.md`, mine);
  assert.deepEqual(await preview([bundle, '--dry-run']), { ...every('unchanged'), 'tables/index.md': 'overwrite' });
  assert.equal(await read(`${bundle}/tables/index.md`), mine);
  r = await run(['okf', 'index', bundle]);
  assert.equal(r.status, 0, out(r));
  assert.equal(await read(`${bundle}/tables/index.md`), written, 'okf index then replaces it, as the preview said');

  r = await run(['okf', 'index', bundle, '--dryrun']);
  assert.equal(r.status, 4, out(r));
  assert.match(r.stderr, /unknown index flag: --dryrun/, out(r));
  r = await run(['okf', 'index', '--dry-run', '/home/app/nope']);
  assert.equal(r.status, 2, out(r));
  assert.match(r.stderr, /no such file or directory/i, out(r));
  assert.equal(await read('/home/app/nope/index.md'), null);
  console.log('index-dry-run: create, unchanged and overwrite for the four index files, with every name, size, mtime and sha256 in the bundle as before; okf index then does what the preview said');
}
