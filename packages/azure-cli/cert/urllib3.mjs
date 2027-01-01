import { MAKE_CERT } from './certificate.mjs';
import { entraAndArm, fresh, json, ok, served, sh, SITE, TENANT } from './lib/az.mjs';

const FIXED = [2, 8, 1];
const LOGIN = `az login --service-principal -u cafe0000-0000-4000-8000-00000000a99a -p cert-secret --tenant ${TENANT}`;

export default async function (ctx) {
  const { assert } = ctx;
  const r = await ok(ctx, `python3 -S -B -c 'import sys; sys.path.insert(0, "${SITE}"); import urllib3; print(urllib3.__version__, urllib3.__file__)'`);
  const [version, file] = r.stdout.trim().split(' ');
  const has = version.split('.').map(Number);
  const at = has.findIndex((n, i) => n !== FIXED[i]);
  assert.ok(at < 0 || has[at] > (FIXED[at] ?? 0), `urllib3 is ${version}, older than ${FIXED.join('.')}`);
  assert.equal(file, `${SITE}/urllib3/__init__.py`);

  await ctx.serve(entraAndArm);
  await ctx.write('/root/make-sp-cert.py', MAKE_CERT);
  await ok(ctx, 'rm -rf /root/.azure-cert-urllib3 /root/.azure-cert-urllib3-other; python3 -I /root/make-sp-cert.py');
  const before = (await served(ctx)).length;
  const other = await sh(ctx, `REQUESTS_CA_BUNDLE=/root/sp-cert.pem ${fresh('urllib3-other')} ${LOGIN}`);
  assert.equal(other.status, 1, `${other.stdout}\n${other.stderr}`);
  assert.match(other.stderr, /CERTIFICATE_VERIFY_FAILED/, other.stderr);
  assert.doesNotMatch(other.stderr, /Traceback/, other.stderr);
  assert.equal((await served(ctx)).length, before, 'a request was sent over a connection whose certificate did not verify');

  const cfg = fresh('urllib3');
  assert.equal((await json(ctx, `${cfg} ${LOGIN}`))[0]?.tenantId, TENANT);
  assert.deepEqual(await json(ctx, `${cfg} az group list --query "[].name"`), ['cert-rg']);
  assert.ok((await served(ctx)).length > before);
  console.log(`urllib3 ${version}: az signs in and lists groups through the proxy with its CA; with another CA it is CERTIFICATE_VERIFY_FAILED and nothing is sent`);
}
