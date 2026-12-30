import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const SOURCE = '[source.crates-io]\nreplace-with = "vendored"\n\n[source.vendored]\ndirectory = "/VENDOR"\n';

function crate(dir, [name, version, sha256]) {
  const file = join(dir, `${name}.crate`);
  const url = `https://static.crates.io/crates/${name}/${name}-${version}.crate`;
  execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '-o', file, url]);
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (got !== sha256) throw new Error(`${url}: sha256 ${got}, want ${sha256}`);
  execFileSync('tar', ['xzf', file, '-C', dir]);
  const root = join(dir, `${name}-${version}`);
  writeFileSync(join(root, '.cargo-checksum.json'), JSON.stringify({ files: {}, package: sha256 }));
  return root;
}

export async function vendor({ write, to, crates, skip = () => false }) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-crates-'));
  try {
    for (const entry of crates) {
      const root = crate(dir, entry);
      for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!file.isFile()) continue;
        const path = join(file.parentPath, file.name);
        const inside = relative(root, path);
        if (!skip(entry[0], inside)) await write(`${to}/${entry[0]}-${entry[1]}/${inside}`, readFileSync(path));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return SOURCE.replace('/VENDOR', to);
}
