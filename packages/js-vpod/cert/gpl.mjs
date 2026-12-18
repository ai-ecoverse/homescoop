import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const field = (f) => execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'js-vpod', '--field', f], { encoding: 'utf8' }).trim();

export default async function (ctx) {
  const { assert } = ctx;
  const pkg = '/node_modules/@ai-ecoverse/js-vpod';
  const manifest = JSON.parse(await ctx.read(`${pkg}/package.json`));
  const notices = await ctx.read(`${pkg}/THIRD-PARTY-NOTICES.md`);
  const readme = await ctx.read(`${pkg}/README.md`);
  const url = field('sources.gpl.url');
  const sha = field('sources.gpl.sha256');
  assert.match(url, /^https:\/\/github\.com\/ai-ecoverse\/homescoop\/releases\/download\/js-vpod-gpl-source-alpine-3\.23\.0-256mb\//);
  for (const id of ['Apache-2.0', 'GPL-2.0-only', 'GPL-3.0-or-later WITH GCC-exception-3.1', 'MIT', 'PSF-2.0']) {
    assert.ok(manifest.license.split(' AND ').includes(id), `package.json's licence names ${id}: ${manifest.license}`);
  }
  assert.match(notices.replace(/\s+/g, ' '), /So vpod\.core\.wasm contains code machine-translated from the guest software/);
  assert.ok(notices.includes(url) && notices.includes(`sha256 ${sha}`), "the notices name the corresponding source's release asset and its sha256");
  for (const v of ['linux-lts 6.18.0-r3', 'busybox 1.37.0-r29', 'apk-tools 3.0.1-r1']) assert.ok(notices.includes(v), `the notices name ${v}`);
  assert.match(readme.replace(/\s+/g, ' '), /Its engine contains GPL-2\.0 code that upstream machine-translated from the guest's Linux, BusyBox and apk-tools, whose source is \[a homescoop release\]\(https:\/\/github\.com\/ai-ecoverse\/homescoop\/releases\/tag\/js-vpod-gpl-source-alpine-3\.23\.0-256mb\)/);
  const r = await ctx.run(['vpod', 'info', '--json']);
  assert.equal(JSON.parse(r.stdout).engine, 'aot', 'the package ships the aot engine');
}
