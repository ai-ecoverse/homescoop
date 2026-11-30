// pack.mjs on a small image: a zstd disk of four 256 KiB chunks packs to the
// two that aren't all zero, raw deflate, with kido-wasm's disk manifest; and
// layersOf refuses an image that isn't kido's three layers.
// Run: node --test 'test/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync, zstdCompressSync } from 'node:zlib';
import { layersOf, packDisk } from '../pack.mjs';

const CHUNK = 262144;
const here = dirname(fileURLToPath(import.meta.url));

test('a sparse disk packs to its non-zero chunks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kido-darwin-pack-'));
  try {
    const raw = Buffer.alloc(4 * CHUNK);
    raw.write('first', 0);
    raw[3 * CHUNK + 100] = 7;
    writeFileSync(join(dir, 'disk.zst'), zstdCompressSync(raw));
    const disk = await packDisk(join(dir, 'disk.zst'), raw.byteLength, join(dir, 'out'));
    assert.equal(disk.totalChunks, 4);
    assert.equal(disk.presentCount, 2);
    const manifest = JSON.parse(readFileSync(join(dir, 'out', 'disk.manifest.json'), 'utf8'));
    assert.deepEqual(manifest.presentChunks, [0, 3]);
    assert.equal(manifest.chunkPathTemplate, 'chunks/{idx}.bin');
    assert.equal(manifest.compression, 'deflate');
    assert.equal(manifest.totalSectors, raw.byteLength / 512);
    assert.deepEqual(readdirSync(join(dir, 'out', 'chunks')).sort(), ['0.bin', '3.bin']);
    assert.deepEqual(inflateRawSync(readFileSync(join(dir, 'out', 'chunks', '3.bin'))), raw.subarray(3 * CHUNK));
    await assert.rejects(packDisk(join(dir, 'disk.zst'), 5 * CHUNK, join(dir, 'again')), /the image says/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('layersOf takes kido\'s three layers and refuses anything else', () => {
  const layer = (mediaType, title, digest, extra = {}) => ({ mediaType, digest: `sha256:${digest.repeat(64)}`, size: 1, annotations: { 'org.opencontainers.image.title': title, ...extra } });
  const image = {
    artifactType: 'application/vnd.kido.image.v1',
    layers: [
      layer('application/vnd.kido.image.disk.v1.raw+zstd', 'disk.img', 'a', { 'sh.kido.uncompressed.size': '8589934592' }),
      layer('application/vnd.kido.image.kernel.v1', 'kernel', 'b'),
      layer('application/vnd.kido.image.initrd.v1+zstd', 'initrd.cpio', 'c', { 'sh.kido.uncompressed.size': '15680000' }),
    ],
  };
  const got = layersOf(image);
  assert.equal(got.disk.uncompressed, 8589934592);
  assert.equal(got.kernel.digest, 'b'.repeat(64));
  assert.throws(() => layersOf({ ...image, artifactType: 'application/vnd.oci.image.config.v1+json' }), /artifactType/);
  assert.throws(() => layersOf({ ...image, layers: image.layers.slice(1) }), /0 layers of application\/vnd\.kido\.image\.disk/);
  assert.throws(() => layersOf({ ...image, layers: [...image.layers, image.layers[1]] }), /2 layers/);
});

test('the built package/ is laid out as slicc.kido says', () => {
  const pkgDir = join(here, '..', 'package');
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(pkgDir, pkg.slicc.kido.manifest), 'utf8'));
  assert.equal(manifest.snapshot, undefined);
  assert.equal(manifest.coldBoot.initrdGzip, true);
  const disk = JSON.parse(readFileSync(join(pkgDir, pkg.slicc.kido.assets, manifest.disk.manifestPath), 'utf8'));
  assert.equal(readdirSync(join(pkgDir, pkg.slicc.kido.assets, 'chunks')).length, disk.presentCount);
});
