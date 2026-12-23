import { awsResponder } from './lib/fake-aws.mjs';
import { clearLog, ok, requests, setState, sh } from './lib/aws.mjs';
import { DRIVER } from './login.mjs';

const SIGNIN = 'https://us-east-1.signin.aws.amazon.com';

export default async function (ctx) {
  const { assert, write, read } = ctx;
  await ctx.serve(awsResponder);
  await write('/tmp/login-driver.py', DRIVER);
  await setState(ctx, { login: { code: 'cert-code', homeRegion: 'eu-central-1' } });
  await ok(ctx, 'rm -rf ~/.aws; mkdir -p ~/.aws');
  await write('/root/.aws/config', '[profile kept]\nregion = eu-west-1\noutput = yaml\n');

  const signup = async (profile) => {
    await clearLog(ctx);
    const r = await sh(ctx, `python3 /tmp/login-driver.py aws signup --profile ${profile} </dev/null`);
    assert.equal(r.status, 0, `aws signup --profile ${profile}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /127\.0\.0\.1|localhost|Traceback/, r.stdout);
    const authorize = new URL(/https:\/\/\S+\/v1\/authorize\?\S+/.exec(r.stdout)[0]);
    assert.equal(authorize.origin, SIGNIN);
    assert.equal(authorize.searchParams.get('prompt'), 'create');
    assert.equal(authorize.searchParams.get('client_id'), 'arn:aws:signin:::devtools/cross-device');
    const [token] = await requests(ctx);
    assert.equal(`${token.method} ${token.url}`, `POST ${SIGNIN}/v1/token`);
    return r.stdout;
  };

  const fresh = await signup('fresh');
  assert.match(fresh, /Set region to eu-central-1, the home region for this account\./, fresh);
  await signup('kept');
  const config = await read('/root/.aws/config');
  const session = 'login_session = arn:aws:sts::123456789012:assumed-role/Admin/cert';
  const section = (name) => config.split(`[profile ${name}]\n`)[1].split('[')[0].trim().split('\n').sort();
  assert.deepEqual(section('fresh'), [session, 'region = eu-central-1'], config);
  assert.deepEqual(section('kept'), [session, 'output = yaml', 'region = eu-west-1'], config);
  await ok(ctx, 'rm -rf ~/.aws');
  console.log('aws signup: the cross-device flow by default with prompt=create in us-east-1; a new profile gets the account\'s home region, an existing one keeps its own without a terminal to ask on');
}
