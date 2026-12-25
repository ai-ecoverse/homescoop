import { flat, withGoogle } from './lib/google.mjs';

const COMMANDS = [
  ['gcloud', ['gcloud', 'projects', 'list', '--format=value(projectId)']],
  ['bq', ['bq', '--project_id=demo', 'ls', '--format=json']],
];
const HOST = { gcloud: 'cloudresourcemanager.googleapis.com', bq: 'bigquery.googleapis.com' };

export default async function (ctx) {
  const { assert } = ctx;
  const good = (await withGoogle(ctx, { server: 'good', trusted: 'ca', commands: COMMANDS })).rows;
  assert.equal(good.gcloud.rc, 0, good.gcloud.stderr);
  assert.equal(good.gcloud.stdout, 'demo\n');
  assert.equal(good.bq.rc, 0, good.bq.stdout + good.bq.stderr);
  assert.equal(JSON.parse(good.bq.stdout)[0].id, 'demo:shop');

  for (const [why, setup, message] of [
    ['a certificate of an unknown CA', { server: 'good', trusted: 'other' }, () => 'certificate verify failed: unable to get local issuer certificate'],
    ['a certificate for another host', { server: 'wrong', trusted: 'ca' }, (host) => `certificate verify failed: Hostname mismatch, certificate is not valid for '${host}'.`],
  ]) {
    const { rows } = await withGoogle(ctx, { ...setup, commands: COMMANDS });
    for (const [tool, r] of Object.entries(rows)) {
      const said = `${tool}, ${why}: rc=${r.rc}\n${r.stdout}${r.stderr}\n${r.log.join('\n')}`;
      assert.equal(r.rc, 1, said);
      assert.ok(flat(r.stdout + r.stderr).includes(message(HOST[tool])), said);
      assert.ok(r.log.includes(`CONNECT ${HOST[tool]}:443`), said);
      assert.ok(!r.log.some((l) => l.includes('cert-token')), `the token was sent: ${said}`);
    }
  }

  const own = (await withGoogle(ctx, {
    server: 'good',
    trusted: 'other',
    commands: [[...COMMANDS[0], { CURL_CA_BUNDLE: '/tmp/google/ca.pem' }], [...COMMANDS[1], { CLOUDSDK_CORE_CUSTOM_CA_CERTS_FILE: '/tmp/google/ca.pem' }]],
  })).rows;
  assert.equal(own.gcloud.rc, 0, `gcloud with CURL_CA_BUNDLE: ${own.gcloud.stderr}`);
  assert.equal(own.bq.rc, 0, `bq with CLOUDSDK_CORE_CUSTOM_CA_CERTS_FILE: ${own.bq.stdout}${own.bq.stderr}`);
  console.log('gcloud and bq: a certificate of the CA the kernel names works, and so does one of your own bundle; an unknown CA and a wrong host name are refused, rc 1, before the token is sent');
}
