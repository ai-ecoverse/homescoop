#!/usr/bin/env node
// pack.mjs <layers dir> <out dir>: turn kido's OCI Darwin image
// (ghcr.io/kido-sh/darwin, three layers) into the directory kido-wasm boots
// from, as kido-wasm's own build-demo-assets.sh lays it out (assets r4):
//   chunks/<idx>.bin + disk.manifest.json  disk.img (raw+zstd, an 8 GiB
//                                          sparse raw disk) packed as
//                                          `kido-wasm-run --pack-disk` does:
//                                          256 KiB chunks, all-zero chunks
//                                          left out, each one raw deflate
//   kernel                                 the kernel layer, as it is
//   initrd.cpio.gz                         the initrd layer (cpio+zstd) as gzip
//   manifest.json                          guest, coldBoot and disk, no
//                                          snapshot; image says where it came
//                                          from, guest.setup what a cold boot
//                                          runs before it has a network
// The image, the guest and its boot come from recipe.yaml (spec()).
// The layers are read by digest (<layers dir>/<sha256>) and checked against
// the image manifest's sizes and annotations. Nothing is written to disk but
// the output: the disk streams through zstd.
import { createReadStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { constants, createZstdDecompress, deflateRawSync, gzipSync, zstdDecompressSync } from 'node:zlib';

const CHUNK = 262144;
const SECTOR = 512;
const LEVEL = 6;
const KIND = {
  disk: 'application/vnd.kido.image.disk.v1.raw+zstd',
  kernel: 'application/vnd.kido.image.kernel.v1',
  initrd: 'application/vnd.kido.image.initrd.v1+zstd',
};
const TITLE = { disk: 'disk.img', kernel: 'kernel', initrd: 'initrd.cpio' };

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function layersOf(manifest) {
  if (manifest.artifactType !== 'application/vnd.kido.image.v1') throw new Error(`pack: artifactType ${manifest.artifactType}`);
  const out = {};
  for (const [key, mediaType] of Object.entries(KIND)) {
    const found = manifest.layers.filter((l) => l.mediaType === mediaType);
    if (found.length !== 1) throw new Error(`pack: ${found.length} layers of ${mediaType}`);
    const [layer] = found;
    if (layer.annotations?.['org.opencontainers.image.title'] !== TITLE[key]) throw new Error(`pack: ${mediaType} is titled ${layer.annotations?.['org.opencontainers.image.title']}`);
    const digest = /^sha256:([0-9a-f]{64})$/.exec(layer.digest)?.[1];
    if (!digest) throw new Error(`pack: digest ${layer.digest}`);
    const raw = layer.annotations['sh.kido.uncompressed.size'];
    out[key] = { digest, size: layer.size, uncompressed: raw === undefined ? layer.size : Number(raw) };
  }
  if (manifest.layers.length !== 3) throw new Error(`pack: ${manifest.layers.length} layers, expected 3`);
  return out;
}

function layer(dir, { digest, size }) {
  const bytes = readFileSync(join(dir, digest));
  if (bytes.byteLength !== size || sha256(bytes) !== digest) throw new Error(`pack: layer ${digest} has other bytes`);
  return bytes;
}

function zero(buf) {
  for (let i = 0; i < buf.byteLength; i += 8) if (buf.readBigUInt64LE(i) !== 0n) return false;
  return true;
}

export async function packDisk(file, totalBytes, out) {
  if (totalBytes % CHUNK) throw new Error(`pack: the disk's ${totalBytes} bytes are no whole number of chunks`);
  const chunks = join(out, 'chunks');
  mkdirSync(chunks, { recursive: true });
  const present = [];
  let packed = 0;
  let index = 0;
  let fill = 0;
  const buf = Buffer.alloc(CHUNK);
  const take = () => {
    if (!zero(buf)) {
      const bytes = deflateRawSync(buf, { level: LEVEL });
      writeFileSync(join(chunks, `${index}.bin`), bytes);
      packed += bytes.byteLength;
      present.push(index);
    }
    index++;
    fill = 0;
  };
  const source = createReadStream(file).pipe(createZstdDecompress({ params: { [constants.ZSTD_d_windowLogMax]: 31 } }));
  for await (const piece of source) {
    let at = 0;
    while (at < piece.byteLength) {
      const n = Math.min(CHUNK - fill, piece.byteLength - at);
      piece.copy(buf, fill, at, at + n);
      fill += n;
      at += n;
      if (fill === CHUNK) take();
    }
  }
  if (fill) throw new Error(`pack: the disk ends ${fill} bytes into chunk ${index}`);
  if (index * CHUNK !== totalBytes) throw new Error(`pack: the disk has ${index * CHUNK} bytes, the image says ${totalBytes}`);
  const disk = {
    version: 1,
    totalBytes,
    sectorSize: SECTOR,
    totalSectors: totalBytes / SECTOR,
    chunkSize: CHUNK,
    totalChunks: index,
    compression: 'deflate',
    chunkPathTemplate: 'chunks/{idx}.bin',
    presentCount: present.length,
    packedBytes: packed,
  };
  const head = JSON.stringify(disk, null, 2).replace(/\n}$/, ',\n');
  writeFileSync(join(out, 'disk.manifest.json'), `${head}  "presentChunks": [${present.join(',')}]\n}\n`);
  return disk;
}

export function spec(recipe) {
  const { image, guest, source } = recipe;
  return {
    image: { ref: image.ref, tag: image.release, index: image.index, manifest: { digest: source.sha256 } },
    guest: { name: guest.name, arch: guest.arch, ramMib: Number(guest.ramMib), setup: guest.setup },
    boot: { args: guest.bootArgs, prompt: guest.prompt },
  };
}

export async function pack({ image, layers, out, guest, boot }) {
  const manifest = JSON.parse(readFileSync(join(layers, image.manifest.digest), 'utf8'));
  if (sha256(readFileSync(join(layers, image.manifest.digest))) !== image.manifest.digest) throw new Error('pack: the image manifest has other bytes');
  const found = layersOf(manifest);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const kernel = layer(layers, found.kernel);
  writeFileSync(join(out, 'kernel'), kernel);
  const cpio = zstdDecompressSync(layer(layers, found.initrd));
  if (cpio.byteLength !== found.initrd.uncompressed) throw new Error(`pack: initrd.cpio has ${cpio.byteLength} bytes, the image says ${found.initrd.uncompressed}`);
  const initrd = gzipSync(cpio, { level: LEVEL });
  initrd[9] = 3;
  writeFileSync(join(out, 'initrd.cpio.gz'), initrd);
  layer(layers, found.disk);
  const disk = await packDisk(join(layers, found.disk.digest), found.disk.uncompressed, out);
  const { presentChunks, ...summary } = { ...disk };
  const result = {
    version: 1,
    guest,
    coldBoot: {
      kernelPath: 'kernel',
      kernelBytes: kernel.byteLength,
      initrdPath: 'initrd.cpio.gz',
      initrdBytes: initrd.byteLength,
      initrdUncompressedBytes: cpio.byteLength,
      initrdGzip: true,
      bootArgs: boot.args,
      ramMib: guest.ramMib,
      prompt: boot.prompt,
    },
    disk: {
      manifestPath: 'disk.manifest.json',
      totalBytes: summary.totalBytes,
      chunkSize: summary.chunkSize,
      totalChunks: summary.totalChunks,
      presentCount: summary.presentCount,
      packedBytes: summary.packedBytes,
      compression: summary.compression,
    },
    image: {
      ref: image.ref,
      tag: image.tag,
      index: image.index,
      manifest: `sha256:${image.manifest.digest}`,
      revision: manifest.annotations?.['org.opencontainers.image.revision'],
      created: manifest.annotations?.['org.opencontainers.image.created'],
      layers: Object.fromEntries(Object.entries(found).map(([k, v]) => [TITLE[k], `sha256:${v.digest}`])),
    },
  };
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [layers, out] = process.argv.slice(2);
  if (!layers || !out) {
    console.error('usage: pack.mjs <layers dir> <out dir>');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts', 'read-recipe.mjs'), 'kido-darwin', '--json'], { encoding: 'utf8' }));
  const result = await pack({ ...spec(recipe), layers, out });
  console.log(`pack: ${result.disk.presentCount} of ${result.disk.totalChunks} chunks, ${result.disk.packedBytes} bytes; kernel ${result.coldBoot.kernelBytes}, initrd.cpio.gz ${result.coldBoot.initrdBytes}`);
}
