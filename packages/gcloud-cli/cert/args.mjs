import { sh } from './lib/gcloud.mjs';

const POSITIONAL = 'positional@example.invalid';
const FLAG = 'flag@example.invalid';
const NO_ACCOUNT = /You do not currently have an active account selected\./;

export default async function (ctx) {
  const { assert } = ctx;
  const fails = async (status, args, stderr, why) => {
    const r = await sh(ctx, `gcloud ${args}`);
    assert.match(r.stderr, stderr, `${why}: gcloud ${args}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.status, status, `${why}: gcloud ${args}: rc=${r.status}`);
  };
  const account = (name) => new RegExp(`account \\[${name.replaceAll('.', '\\.')}\\] does not have any valid credentials`);

  await fails(1, `auth print-access-token ${POSITIONAL} --account=${FLAG}`, account(POSITIONAL), 'the account named as an argument wins over --account');
  await fails(1, `auth print-access-token --account=${FLAG}`, account(FLAG), '--account counts when no account is named');
  await fails(1, 'auth print-access-token', NO_ACCOUNT, 'without either there is no account');

  const create = 'sql ssl entraid-certs create --instance=demo --project=homescoop-cert-test';
  await fails(1, `${create} --auto-upload`, NO_ACCOUNT, 'sql ssl entraid-certs create takes --auto-upload');
  await fails(2, `${create} --no-such-option`, /unrecognized arguments: --no-such-option/, 'an option it does not have is refused');
  const test = 'compute interconnects groups test-iam-permissions';
  await fails(2, test, /argument INTERCONNECT_GROUP --permissions: Must be specified\./, 'test-iam-permissions names what is missing');
  await fails(1, `${test} demo --permissions=compute.interconnectGroups.get --project=homescoop-cert-test`, NO_ACCOUNT, 'test-iam-permissions takes a group and --permissions');
  console.log('gcloud args: the positional account wins over --account, which counts on its own; the new --auto-upload and compute interconnects groups test-iam-permissions parse and stop only for want of an account');
}
