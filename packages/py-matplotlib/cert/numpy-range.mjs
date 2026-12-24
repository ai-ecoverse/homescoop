import { satisfies } from '../../../scripts/cert-kernel-floor.mjs';

export default async function (ctx) {
  const { installed, assert } = ctx;
  const { name, version, dependencies } = installed[0];
  const range = dependencies['@ai-ecoverse/py-numpy'];
  const refused = ['2.5.4-1', '2.5.4-7', '2.5.5-1', '2.5.29-1'].filter((v) => !satisfies(v, range));
  assert.ok(refused.length === 0, `${name}@${version} refuses numpy ${refused.join(', ')}: an install with one of them gets a second numpy`);
  assert.equal(satisfies('2.6.0-1', range), false, `${name}@${version} takes no numpy 2.6: ${range}`);
  console.log(`${name}@${version} takes numpy 2.5.4-1 and every later 2.5.x, not 2.6`);
}
