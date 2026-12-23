import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';

export function libcFiles(zig) {
  const libc = join(zig, 'lib/libc');
  const isFile = (f) => existsSync(join(libc, f)) && statSync(join(libc, f)).isFile();
  const source = readFileSync(join(zig, 'src/libs/wasi_libc.zig'), 'utf8');
  const named = [...new Set([...source.matchAll(/"((?:musl|wasi)\/[^"\s]+)"/g)].map((m) => m[1]))];
  const dirs = [...new Set([...source.matchAll(/join\(arena, &\.\{([^}]*)\}\)/g)]
    .map((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((s) => s[1]))
    .filter((p) => p[0] === 'libc' && (p[1] === 'musl' || p[1] === 'wasi'))
    .map((p) => p.slice(1).join('/')))];
  const missing = named.filter((f) => !isFile(f));
  if (named.length < 500 || dirs.length < 8 || missing.length) throw new Error(`wasi_libc.zig: ${named.length} sources, ${dirs.length} include directories, missing ${missing.join(', ') || 'none'}`);
  const walk = (dir) => readdirSync(join(libc, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const files = new Set([...named, ...dirs.flatMap(walk).filter((f) => f.endsWith('.h'))]);
  for (const f of files) {
    for (const [, name] of readFileSync(join(libc, f), 'latin1').matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]+)"/gm)) {
      for (const hit of [dirname(f), ...dirs].map((d) => normalize(`${d}/${name}`)).filter(isFile)) files.add(hit);
    }
  }
  const licences = ['musl', 'wasi'].flatMap(walk).filter((f) => /(?:^|\/)(?:COPYRIGHT|LICENSE[^/]*)$/.test(f));
  return { named, dirs, files: [...new Set([...files, ...licences])].sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(`${libcFiles(process.argv[2]).files.join('\n')}\n`);
}
