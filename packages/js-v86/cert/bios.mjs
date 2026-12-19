import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib/v86.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const field = (f) => execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'js-v86', '--field', f], { encoding: 'utf8' }).trim();

export default async function (ctx) {
  const { assert } = ctx;
  const pkg = '/node_modules/@ai-ecoverse/js-v86';
  for (const [file, pin] of [['seabios.bin', field('build.seabios_sha256')], ['vgabios.bin', field('build.vgabios_sha256')], ['seabios-1.16.2.tar.gz', field('sources.seabios.sha256')]]) {
    const bytes = await ctx.readBytes(`${pkg}/dist/bios/${file}`);
    assert.ok(bytes, `dist/bios/${file} ships`);
    assert.equal(sha256(bytes), pin, `dist/bios/${file} is the pinned file`);
  }
  const config = await ctx.read(`${pkg}/dist/bios/seabios.config`);
  assert.match(config, /^CONFIG_/m, "v86's SeaBIOS build configuration ships with the source");
  assert.match(await ctx.read(`${pkg}/dist/bios/fetch-and-build-seabios.sh`), /git checkout rel-1\.16\.2\)/);
  const notices = (await ctx.read(`${pkg}/THIRD-PARTY-NOTICES.md`)).replace(/\s+/g, ' ');
  assert.match(notices, /Their corresponding source is dist\/bios\/seabios-1\.16\.2\.tar\.gz, SeaBIOS 1\.16\.2 from https:\/\/www\.seabios\.org\/downloads\//);
  const manifest = JSON.parse(await ctx.read(`${pkg}/package.json`));
  for (const id of ['BSD-2-Clause', 'MIT', 'BSD-3-Clause', 'LGPL-3.0-only']) assert.ok(manifest.license.includes(id), `the licence names ${id}: ${manifest.license}`);
}
