import { readFileSync } from 'node:fs';

const recipe = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8');
const JPEG = /\/libjpeg-turbo-([\d.]+)\.tar\.gz"/.exec(recipe)[1];
const FREETYPE = /\/freetype-([\d.]+)\.tar\.gz"/.exec(recipe)[1];

const SCRIPT = String.raw`
import json, zlib
from PIL import features
print(json.dumps({
    "libjpeg_turbo": features.version("libjpeg_turbo"),
    "freetype2": features.version("freetype2"),
    "zlib": features.version("zlib"),
    "python": zlib.ZLIB_RUNTIME_VERSION,
}))
`;

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['python3', '-c', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(
    `libjpeg_turbo ${out.libjpeg_turbo}, freetype2 ${out.freetype2}`,
    `libjpeg_turbo ${JPEG}, freetype2 ${FREETYPE}`,
    `the side modules link recipe.yaml's libraries; got libjpeg_turbo ${out.libjpeg_turbo}, freetype2 ${out.freetype2}`,
  );
  assert.equal(out.zlib, out.python, `_imaging uses python.wasm's zlib ${out.python}, not one of its own: ${out.zlib}`);
  console.log(`Pillow's libraries: libjpeg-turbo ${out.libjpeg_turbo}, FreeType ${out.freetype2}, and python.wasm's zlib ${out.zlib}`);
}
