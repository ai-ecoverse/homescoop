import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { tarball: { type: 'string' } } });
const root = new URL('../../../', import.meta.url).pathname;
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasi-zig', '--json'], { encoding: 'utf8' }));
const v = recipe.version;
const host = { 'linux-x64': ['x86_64-linux', 'linux_x64'], 'darwin-arm64': ['aarch64-macos', 'macos_arm64'] }[`${process.platform}-${process.arch}`];
if (!host) throw new Error(`no host zig pin for ${process.platform}-${process.arch}`);
mkdirSync(join(root, '.homescoop-out'), { recursive: true });
const work = mkdtempSync(join(root, '.homescoop-out', 'zig-prebuilt-'));
const failed = [];
const check = (ok, what) => {
  console.log(`prebuilt: ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed.push(what);
};
try {
  const txz = join(work, 'host.tar.xz');
  execFileSync('curl', ['-fsSL', '--retry', '3', `https://ziglang.org/download/${v}/zig-${host[0]}-${v}.tar.xz`, '-o', txz]);
  const sha = createHash('sha256').update(readFileSync(txz)).digest('hex');
  if (sha !== recipe.toolchain[`zig_sha256_${host[1]}`]) throw new Error(`host zig: sha256 ${sha}`);
  for (const [dir, file, flag] of [['host', txz, '-xJf'], ['pkg', values.tarball, '-xzf']]) {
    mkdirSync(join(work, dir));
    execFileSync('tar', [flag, file, '-C', join(work, dir), '--strip-components=1']);
  }
  const patch = readFileSync(join(root, 'packages/wasi-zig/patches/0032-wasi-prebuilt-maker.patch'), 'utf8');
  const added = patch.slice(patch.indexOf('+++ b/src/homescoop_prebuilt.zig'), patch.indexOf('--- a/src/main.zig'));
  writeFileSync(join(work, 'prebuilt.zig'), added.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n'));
  const lib = join(work, 'pkg/lib');
  const list = readFileSync(join(lib, 'prebuilt/tools/maker.files'), 'utf8').trimEnd().split('\n');
  const digest = (version) => execFileSync(join(work, 'host/zig'), ['run', '--dep', 'prebuilt', `-Mroot=${join(root, 'packages/wasi-zig/prebuilt-files.zig')}`, `-Mprebuilt=${join(work, 'prebuilt.zig')}`,
    '--cache-dir', join(work, 'lc'), '--global-cache-dir', join(work, 'gc'), '--', 'digest', lib, join(work, 'check'), 'prebuilt/tools/maker.files', version], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  check(list[1] === 'prebuilt/tools/maker.wasm' && list.includes('compiler/Maker.zig') && list.includes('std/std.zig'), `maker.files lists maker.wasm and its ${list.length - 2} source files`);
  check(digest(v) === list[0], `for zig ${v}, the package's maker matches its sources (${list[0]})`);
  const [major, minor, patchLevel] = v.split('.').map(Number);
  for (const other of [`${major}.${minor}.${patchLevel + 1}`, `${major}.${minor + 1}.0`, '0.16.0']) check(digest(other) !== list[0], `zig ${other} doesn't take it`);
  appendFileSync(join(lib, 'std/std.zig'), '\n');
  check(digest(v) !== list[0], `a changed source file (std/std.zig) doesn't match`);
  check((statSync(join(lib, 'prebuilt/tools/maker.wasm')).mode & 0o111) === 0o111, 'maker.wasm is executable in the tarball');
  const mod = new WebAssembly.Module(readFileSync(join(lib, 'prebuilt/tools/maker.wasm')));
  const modules = [...new Set(WebAssembly.Module.imports(mod).map((i) => i.module))].sort();
  check(modules.join() === 'wasi_snapshot_preview1,wasix_32v1', `maker.wasm imports from ${modules.join(', ')}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (failed.length) {
  console.error(`prebuilt: FAIL ${failed.length} check(s)`);
  process.exit(1);
}
console.log(`prebuilt: PASS maker is used by zig ${v} with unchanged sources only`);
