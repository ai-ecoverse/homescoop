/**
 * wasi-biome 2.6.8-2: npm's own `@biomejs/biome` launcher (node_modules/.bin/biome,
 * so `npm run lint` and `npx biome`) runs in seven through BIOME_BINARY. The
 * launcher sees process.platform linux / arch x64 and require.resolve()s
 * `@biomejs/cli-linux-x64/biome`, a native ELF that seven can't run (pnpm
 * doesn't even install it): "Cannot find module". It honours BIOME_BINARY
 * first, so BIOME_BINARY=<the biome command> is the fix the README names.
 *
 * fixtures/biomejs-biome-2.6.8-bin.js is bin/biome of the npm package
 * @biomejs/biome@2.6.8, verbatim;
 * the launcher's BIOME_BINARY logic is what the case is about, and it does not
 * change with Biome's version, so the fixture stays on 2.6.8 while recipe.yaml
 * moves. The case runs the real wasi-biome behind it, and asks it for
 * recipe.yaml's version.
 */
import { readFileSync } from 'node:fs';
import { reportsVersion } from './checklist.mjs';

const launcher = readFileSync(new URL('./fixtures/biomejs-biome-2.6.8-bin.js', import.meta.url), 'utf8');

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const P = 'home/npm';
  const D = `/${P}`;
  await write(`${P}/package.json`, '{\n  "name": "npm",\n  "private": true,\n  "type": "module",\n  "devDependencies": { "@biomejs/biome": "2.6.8" }\n}\n');
  await write(`${P}/node_modules/@biomejs/biome/package.json`,
    JSON.stringify({ name: '@biomejs/biome', version: '2.6.8', bin: { biome: 'bin/biome' } }));
  await write(`${P}/node_modules/@biomejs/biome/bin/biome`, launcher);
  await write(`${P}/src/ok.js`, 'export const a = 1;\n');

  const where = await run(['sh', '-c', 'command -v biome'], { cwd: D });
  assert.equal(where.status, 0, `command -v biome → ${where.status} stderr=${where.stderr}`);
  const biomeCmd = where.stdout.trim();
  assert.match(biomeCmd, /^\/.*\/biome$/, `the biome command's path: ${where.stdout}`);

  const launch = (args, env) => run(['node', 'node_modules/@biomejs/biome/bin/biome', ...args], { cwd: D, env });

  // Without BIOME_BINARY: the optional native package is not there.
  const bare = await launch(['--version'], {});
  assert.notEqual(bare.status, 0, `the launcher without BIOME_BINARY → ${bare.status} stdout=${bare.stdout}`);
  assert.match(bare.stderr, /Cannot find module '@biomejs\/cli-[a-z0-9-]+\/biome'/, `no native package: ${bare.stderr}`);

  // With BIOME_BINARY naming the biome command: the launcher spawns it.
  const env = { BIOME_BINARY: biomeCmd };
  const ver = await launch(['--version'], env);
  assert.equal(ver.status, 0, `--version → ${ver.status} stderr=${ver.stderr}`);
  reportsVersion(assert, ver.stdout);

  const clean = await launch(['ci', '--colors=off', 'src'], env);
  assert.equal(clean.status, 0, `ci on a clean project → ${clean.status} stdout=${clean.stdout} stderr=${clean.stderr}`);
  assert.match(clean.stderr, /^Checked 1 file in .*\. No fixes applied\.$/m, clean.stderr);

  await write(`${P}/src/bad.js`, 'const greeting = "hi"\nexport const x = {a:1,b:greeting}\n');
  const dirty = await launch(['ci', '--colors=off', 'src'], env);
  assert.equal(dirty.status, 1, `ci on a project with an unformatted file → ${dirty.status} stderr=${dirty.stderr}`);
  assert.match(dirty.stderr, /src\/bad\.js format/, dirty.stderr);
  assert.match(dirty.stderr, /Checked 2 files in .*\nFound 1 error\./, dirty.stderr);
}
