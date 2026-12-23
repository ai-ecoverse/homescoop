import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const LICENSE = 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n';
const FILES = ['host-run.sh', 'build-common.sh', 'read-recipe.mjs', 'recipe-env.mjs', 'check-exact-pins.mjs', 'gate.mjs', 'sync-package-version.mjs', 'check-package-meta.mjs', 'shim-notice.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json', 'check-no-debug.mjs', 'check-no-debug-allowlist.txt', 'check-slicc-cred.mjs', 'command-modes.mjs', 'kernel-import-floor.mjs', 'kernel-import-floors.json', 'kernel-mode-imports.mjs', 'kernel-mode-imports.json', 'cert-kernel-floor.mjs'];

// A host recipe whose build.sh only writes a file: with `emsdk: false`
// host-run.sh must not run install-emsdk.sh (a stub here that fails) nor
// ask for emcc, and goes on to pack; without it, it still installs emsdk.
function hostRun(emsdk) {
  const root = mkdtempSync(join(tmpdir(), 'homescoop-emsdk-'));
  try {
    mkdirSync(join(root, 'scripts'));
    for (const f of FILES) copyFileSync(join(scripts, f), join(root, 'scripts', f));
    writeFileSync(join(root, 'scripts', 'install-emsdk.sh'), 'echo "install-emsdk stub called" >&2\nexit 7\n');
    const dir = join(root, 'packages', 'tool');
    const pkg = join(dir, 'package');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(dir, 'recipe.yaml'), `name: tool\nbuilder: host\n${emsdk === undefined ? '' : `emsdk: ${emsdk}\n`}version: "1.2.3"\nnpm: "@ai-ecoverse/homescoop-test-not-published"\nsummary: "tool"\nsource:\n  url: "https://example.invalid/tool-{{version}}.tar.gz"\n  sha256: "${'0'.repeat(64)}"\nabout:\n  license: MIT\n`);
    writeFileSync(join(dir, 'build.sh'), 'set -euo pipefail\nsource "$HOMESCOOP_ROOT/scripts/build-common.sh"\nhomescoop_load_recipe tool\nmkdir -p "$HOMESCOOP_PKG/package/share"\necho "built $VERSION" > "$HOMESCOOP_PKG/package/share/tool.txt"\n');
    writeFileSync(join(pkg, 'package.json'), `${JSON.stringify({ name: '@ai-ecoverse/homescoop-test-not-published', version: '1.2.3-1', description: 'tool', license: 'MIT', repository: { type: 'git', url: 'git+https://github.com/ai-ecoverse/homescoop.git', directory: 'packages/tool/package' }, files: ['README.md', 'LICENSE', 'share'], homescoop: { recipe: 'tool', upstream: '1.2.3' } }, null, 2)}\n`);
    writeFileSync(join(pkg, 'LICENSE'), LICENSE);
    writeFileSync(join(pkg, 'README.md'), '# tool\n\ntool 1.2.3 for slicc.\n');
    const path = (process.env.PATH || '').split(':').filter((d) => !existsSync(join(d, 'emcc'))).join(':');
    const env = { ...process.env, PATH: path, HOMESCOOP_OUT: join(root, 'out'), HOMESCOOP_WORK: join(root, 'work') };
    delete env.HOMESCOOP_EMSDK_ROOT;
    const r = spawnSync('bash', [join(root, 'scripts', 'host-run.sh'), 'tool'], { encoding: 'utf8', cwd: root, env });
    return { ...r, packed: existsSync(join(root, 'out', 'package.tgz')) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('emsdk: false builds and packs without installing emsdk', () => {
  const r = hostRun('false');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /== host-run: emsdk: false, no emsdk/);
  assert.doesNotMatch(r.stderr, /install-emsdk stub called/);
  assert.doesNotMatch(r.stdout, /EMCC_CFLAGS/);
  assert.match(r.stdout, /== host-run: build\.sh \(tool\)/);
  assert.ok(r.packed, 'out/package.tgz');
});

test('without emsdk: false, host-run installs emsdk before build.sh', () => {
  const r = hostRun(undefined);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /installing emsdk/);
  assert.match(r.stderr, /install-emsdk stub called/);
  assert.doesNotMatch(r.stdout, /== host-run: build\.sh/);
});

test('emsdk: true is the default', () => {
  const r = hostRun('true');
  assert.match(r.stderr, /install-emsdk stub called/);
});

test('an emsdk value other than true or false is refused', () => {
  const r = hostRun('nope');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /recipe emsdk is 'nope' \(true, the default, or false\)/);
  assert.doesNotMatch(r.stdout, /build\.sh/);
});
