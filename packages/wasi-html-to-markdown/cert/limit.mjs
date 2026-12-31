import { limit } from '../test/goldens.mjs';

export default async function (ctx) {
  const { run, read, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  const convert = (size, args = '') => run(['bash', '-c', `{ printf '${limit.before}'; head -c ${size} /dev/zero | tr '\\0' a; printf '${limit.after}'; } | html-to-markdown ${args}`], { cwd: '/home' });

  let r = await convert(limit.largest);
  assert.equal(r.status, 0, `a document of exactly 50 MB converts: ${out(r)}`);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, limit.stdout);

  r = await convert(limit.largest + 1);
  assert.equal(r.status, 1, `a document one byte over 50 MB is refused: ${out(r)}`);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, limit.stderr);

  r = await convert(limit.largest + 1, '--output /home/too-large.md');
  assert.equal(r.status, 1, out(r));
  assert.equal(r.stderr, limit.stderr);
  assert.equal(await read('/home/too-large.md'), null, 'no output file for a refused document');
  console.log("limit: 50 MB of document converts; one byte more is upstream's error, exit 1 and no output");
}
