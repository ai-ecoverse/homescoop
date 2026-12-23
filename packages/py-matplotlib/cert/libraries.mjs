import { readFileSync } from 'node:fs';

const recipe = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8');
const FREETYPE = /\/freetype-([\d.]+)\.tar\.xz"/.exec(recipe)[1];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['python3', '-c', 'from matplotlib import ft2font; print(ft2font.__freetype_version__, ft2font.__freetype_build_type__)'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const got = r.stdout.trim().split('\n').pop();
  assert.equal(got, `${FREETYPE} local`, `ft2font links recipe.yaml's FreeType ${FREETYPE}; got ${got}`);
  console.log(`matplotlib.ft2font: FreeType ${got}`);
}
