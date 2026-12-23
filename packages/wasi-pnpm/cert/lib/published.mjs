import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

export function published(spec, integrity) {
  const dir = mkdtempSync(join(tmpdir(), 'wasi-pnpm-cert-'));
  try {
    const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', spec, '--pack-destination', dir, '--json'], { encoding: 'utf8' }));
    const tgz = join(dir, filename);
    const actual = `sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}`;
    if (actual !== integrity) throw new Error(`${spec}: npm serves ${actual}, not ${integrity}`);
    execFileSync('tar', ['-xzf', tgz, '-C', dir]);
    const root = join(dir, 'package');
    return readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((file) => ({ path: relative(root, file), bytes: readFileSync(file), mode: (statSync(file).mode & 0o777).toString(8) }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
