import { SDK, ok } from './lib/gcloud.mjs';

const FIXED = { urllib3: '2.8.0', requests: '2.34.2', pyasn1: '0.6.5' };
const order = (version) => version.split('.').map((n) => n.padStart(6, '0')).join('.');

export default async function (ctx) {
  const { assert } = ctx;
  const dir = `${SDK}/platform/bq/third_party`;
  const names = Object.keys(FIXED);
  const r = await ok(ctx, `python3 -S -W ignore -c 'import json, sys; sys.path.insert(0, "${dir}"); import ${names.join(', ')}; print(json.dumps({m.__name__: [m.__version__, m.__file__] for m in (${names.join(', ')})}))'`);
  const got = JSON.parse(r.stdout);
  for (const name of names) {
    const [version, file] = got[name];
    assert.equal(file, `${dir}/${name}/__init__.py`);
    assert.ok(order(version) >= order(FIXED[name]), `bq has ${name} ${version}, older than ${FIXED[name]}`);
  }
  console.log(`bq's libraries: ${names.map((n) => `${n} ${got[n][0]}`).join(', ')}`);
}
