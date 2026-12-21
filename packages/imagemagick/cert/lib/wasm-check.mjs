import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { customSections } from './wasm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const tarball = resolve(process.argv[2] || join(root, '.homescoop-out/package.tgz'));
const work = mkdtempSync(join(tmpdir(), 'im-wasm-check-'));
const KIT = '@ai-ecoverse/wasm-imagemagick-relink';

try {
  const r = spawnSync('tar', ['-xzf', tarball, '-C', work], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`tar -xzf ${tarball}: ${r.stderr}`);
  const listing = spawnSync('tar', ['-tvzf', tarball], { encoding: 'utf8' });
  if (listing.status !== 0) throw new Error(`tar -tvzf ${tarball}: ${listing.stderr}`);
  const etc = listing.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length > 2 && /^(\.\/)?package\/etc\//.test(f.at(-1)) && f[0].startsWith('-'));
  if (!etc.length) throw new Error(`${tarball}: no files under package/etc`);
  const modes = etc.filter((f) => f[0] !== '-rw-r--r--').map((f) => `${f.at(-1)} ${f[0]}`);
  if (modes.length) throw new Error(`${tarball}: files under package/etc are not 0644 (homescoop#2515):\n  ${modes.join('\n  ')}`);
  const pkg = join(work, 'package');
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  const { name, version } = manifest;
  if (manifest.homescoop?.relink !== KIT) throw new Error(`${name}: package.json homescoop.relink is ${manifest.homescoop?.relink ?? '(none)'}, not ${KIT}`);
  const wasm = readFileSync(join(pkg, 'bin/magick.wasm'));
  const sec = [...customSections(wasm).entries()];
  if (!sec.some(([n]) => n === 'name')) throw new Error(`${name}: bin/magick.wasm has no name section (homescoop#396)`);
  const dwarf = sec.filter(([n]) => n.startsWith('.debug'));
  if (dwarf.length) throw new Error(`${name}: bin/magick.wasm has DWARF, ${dwarf.map(([n, s]) => `${n} ${s}`).join(', ')} (homescoop#593: name section only)`);
  if (existsSync(join(pkg, 'share'))) throw new Error(`${name}: ships share/ (the relink kit belongs in ${KIT}, homescoop#593)`);
  const readme = readFileSync(join(pkg, 'README.md'), 'utf8');
  const at = readme.search(/^## Relinking/m);
  if (at < 0 || !readme.slice(at).split(/^## (?!Relinking)/m)[0].includes(KIT)) throw new Error(`${name}: README.md's Relinking section does not point to ${KIT}`);
  if (!readFileSync(join(pkg, 'THIRD-PARTY-NOTICES.md'), 'utf8').includes(`${KIT}@${version}`)) throw new Error(`${name}: THIRD-PARTY-NOTICES.md does not name ${KIT}@${version}`);
  const needles = [...new Set([root, '.homescoop-out', '/home/runner/work', process.env.EMSDK, process.env.HOME && join(process.env.HOME, '.cache/emsdk')].filter((n) => n && n.length > 4))];
  const leaks = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const buf = readFileSync(p);
        for (const n of needles) if (buf.includes(n)) leaks.push(`${p.slice(work.length + 1)}: ${n}`);
      }
    }
  };
  walk(pkg);
  if (leaks.length) throw new Error(`${name}: build paths in the tarball (homescoop#937):\n  ${leaks.join('\n  ')}`);
  const fontsDir = join(pkg, 'etc/fonts');
  const pfb = existsSync(fontsDir) ? readdirSync(fontsDir).filter((f) => f.endsWith('.pfb')) : [];
  const EXCEPTION = /GPL with an exception that you can put these fonts in your own non-GPLed\s+documents/;
  if (!pfb.length) throw new Error(`${name}: etc/fonts has no .pfb, the default font (homescoop#586)`);
  {
    const fontReadme = join(fontsDir, 'README');
    if (!existsSync(fontReadme) || !EXCEPTION.test(readFileSync(fontReadme, 'utf8'))) throw new Error(`${name}: etc/fonts has ${pfb.join(', ')} but no README with gsfonts' font exception (homescoop#1382)`);
    if (!/GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/.test(readFileSync(join(fontsDir, 'COPYING'), 'utf8'))) throw new Error(`${name}: etc/fonts/COPYING is not the GPL version 2 text (homescoop#1382)`);
    if (!EXCEPTION.test(readFileSync(join(pkg, 'THIRD-PARTY-NOTICES.md'), 'utf8'))) throw new Error(`${name}: THIRD-PARTY-NOTICES.md does not carry gsfonts' font exception (homescoop#1382)`);
    if (!/\bGPL-2\.0-only WITH Font-exception-2\.0\b/.test(String(manifest.license))) throw new Error(`${name}: package.json license "${manifest.license}" does not name the fonts' GPL-2.0-only WITH Font-exception-2.0 (homescoop#1382)`);
  }
  const plugin = wasm.toString('latin1').match(/[\x20-\x7e]*\/lib\/libheif\b[\x20-\x7e]*|LIBHEIF_PLUGIN_PATH/);
  if (plugin) throw new Error(`${name}: bin/magick.wasm names a libheif plugin directory, ${plugin[0]} (homescoop#970, #1383)`);
  const cfg = readFileSync(join(pkg, 'etc/ImageMagick-7/configure.xml'), 'utf8');
  if (!/<configure name="LIBS" value="[^"]*-L\/prefix\/lib/.test(cfg)) throw new Error(`${name}: etc/ImageMagick-7/configure.xml LIBS doesn't name /prefix/lib (homescoop#937)`);
  const names = sec.find(([n]) => n === 'name')[1];
  console.log(`wasm-check: ${name} bin/magick.wasm ${wasm.length} bytes, name section ${names} bytes, no DWARF; no share/; package.json and notices name ${KIT}@${version}; no build path (${needles.length} checked) in any file, configure.xml says /prefix; ${pfb.length} gsfonts .pfb with the font exception in etc/fonts/README, the notices and the licence; no libheif plugin directory in bin/magick.wasm; ${etc.length} files under etc/, all 0644`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
