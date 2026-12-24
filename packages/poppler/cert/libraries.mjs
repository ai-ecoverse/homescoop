import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const PACKAGE = 'node_modules/@ai-ecoverse/wasm-poppler';
const LIBRARIES = [
  { name: 'FreeType', at: /^## FreeType (\d+)\.(\d+)/m, from: [2, 15] },
  { name: 'libjpeg-turbo', at: /^## libjpeg-turbo (\d+)\.(\d+)\.(\d+)/m, from: [3, 2, 1] },
  { name: 'Little CMS', at: /^## Little CMS (\d+)\.(\d+)/m, from: [2, 20] },
];

const atLeast = (v, want) => {
  for (let i = 0; i < want.length; i++) if (v[i] !== want[i]) return v[i] > want[i];
  return true;
};

export default async function (ctx) {
  const { read, readBytes, assert } = ctx;
  const notices = await read(`${PACKAGE}/THIRD-PARTY-NOTICES.md`);
  for (const { name, at, from } of LIBRARIES) {
    const version = at.exec(notices)?.slice(1).map(Number);
    assert.ok(version && atLeast(version, from), `links ${name} ${from.join('.')} or later: ${version?.join('.')}`);
  }
  const wasm = Buffer.from(await readBytes(`${PACKAGE}/bin/poppler-multicall.wasm`));
  const jpeg = /libjpeg-turbo version (\d+)\.(\d+)\.(\d+)/.exec(wasm.toString('latin1'))?.slice(1).map(Number);
  assert.ok(jpeg && atLeast(jpeg, [3, 2, 1]), `the wasm has libjpeg-turbo 3.2.1 or later: ${jpeg?.join('.')}`);
  const { ok, line } = verdict('bin/poppler-multicall.wasm', count(wasm));
  assert.ok(ok, line);
  console.log(`${LIBRARIES.map(({ name, at }) => `${name} ${at.exec(notices).slice(1).join('.')}`).join(', ')}; ${line}`);
}
