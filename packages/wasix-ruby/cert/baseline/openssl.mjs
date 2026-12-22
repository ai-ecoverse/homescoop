import { licenceFileErrors } from '../../../../scripts/browser-cert/licence-files.mjs';
import { OPENSSL_PROBE } from '../checklist.mjs';
import { want } from '../licence.mjs';

export default async function (ctx) {
  const { run, assert } = ctx;
  assert.equal(ctx.installed[0].version, '3.4.11-27');
  const r = await run(['ruby', '-e', OPENSSL_PROBE], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout, 'OpenSSL 3.5.9\nOpenSSL 3.5.9\n30500090\n', `npm 3.4.11-27 links OpenSSL 3.5.9: ${r.stdout}`);
  const dir = `/node_modules/${ctx.npmName}`;
  const found = {};
  for (const file of Object.keys(want)) found[file] = await ctx.read(`${dir}/${file}`);
  assert.deepEqual(licenceFileErrors(found, want).filter((e) => e.includes('OpenSSL')), ['THIRD-PARTY-NOTICES.md lacks "## OpenSSL 3.5.10 (@ai-ecoverse/wasix-openssl 3.5.10-1), Apache-2.0"']);
  console.log(`openssl baseline: npm 3.4.11-27 ${r.stdout.trim().replace(/\n/g, ' | ')}`);
}
