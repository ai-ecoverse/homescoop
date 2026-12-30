import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const LIBRARIES = [
  { name: 'FreeType', from: [2, 15, 0] },
  { name: 'libjpeg-turbo', from: [3, 2, 2] },
  { name: 'Little CMS', from: [2, 20] },
  { name: 'GNU libiconv', from: [1, 19, 1] },
  { name: 'libheif', from: [1, 23, 7], only: '@ai-ecoverse/wasm-imagemagick-heif' },
  { name: 'dav1d', from: [1, 6, 0], only: '@ai-ecoverse/wasm-imagemagick-heif' },
];

const atLeast = (v, want) => {
  for (let i = 0; i < want.length; i++) if (v[i] !== want[i]) return v[i] > want[i];
  return true;
};

export default async function (ctx) {
  const { read, readBytes, npmName, assert } = ctx;
  const notices = await read(`node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  const seen = [];
  for (const { name, from, only } of LIBRARIES) {
    if (only && only !== npmName) continue;
    const version = new RegExp(`^## ${name} (\\d+(?:\\.\\d+)+) `, 'm').exec(notices)?.[1];
    assert.ok(version && atLeast(version.split('.').map(Number), from), `links ${name} ${from.join('.')} or later: ${version}`);
    seen.push(`${name} ${version}`);
  }
  const wasm = Buffer.from(await readBytes(`node_modules/${npmName}/bin/magick.wasm`));
  const jpeg = /libjpeg-turbo version (\d+\.\d+\.\d+)/.exec(wasm.toString('latin1'))?.[1];
  assert.ok(jpeg && atLeast(jpeg.split('.').map(Number), [3, 2, 2]), `magick.wasm has libjpeg-turbo 3.2.2 or later: ${jpeg}`);
  const { ok, line } = verdict('bin/magick.wasm', count(wasm));
  assert.ok(ok, line);
  console.log(`${seen.join(', ')}; ${line}`);
}
