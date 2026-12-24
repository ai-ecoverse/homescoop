import { awsResponder } from './lib/fake-aws.mjs';
import { clearLog, ok, requests, setState } from './lib/aws.mjs';
import { CODE, onTerminal } from './lib/terminal.mjs';

const HOME_REGION = 'eu-central-1';
const SESSION = 'login_session = arn:aws:sts::123456789012:assumed-role/Admin/cert';
const REGION = 'AWS Region \\[[a-z0-9-]+\\]:';
const HOME_QUESTION = `home region for this account is ${HOME_REGION}[^]*\\(y/n\\): `;

export default async function (ctx) {
  const { assert, read, write } = ctx;
  await ctx.serve(awsResponder);
  await setState(ctx, { login: { code: 'cert-code', homeRegion: HOME_REGION } });
  await ok(ctx, 'rm -rf ~/.aws; mkdir -p ~/.aws');
  await write('/root/.aws/config', '[profile keep]\nregion = eu-west-1\noutput = yaml\n\n[profile move]\nregion = eu-west-1\noutput = yaml\n');
  const settings = async (profile) => {
    const config = await read('/root/.aws/config');
    return config.split(`[profile ${profile}]\n`)[1]?.split('[')[0].trim().split('\n').sort();
  };
  const run = async (args, replies, { status = 0, region } = {}) => {
    await clearLog(ctx);
    const r = await onTerminal(ctx, ['aws', ...args], replies);
    assert.equal(r.status, status, `aws ${args.join(' ')}: rc=${r.status}\n${r.text}`);
    const hosts = (await requests(ctx)).map((q) => new URL(q.url).hostname);
    assert.deepEqual(hosts, region ? [`${region}.signin.aws.amazon.com`] : [], `aws ${args.join(' ')}: requests`);
    return r.text;
  };

  await run(['login', '--profile', 'stopped'], [[REGION, '\x03']], { status: 130 });
  assert.equal(await settings('stopped'), undefined, '^C at the first region question stops the login before anything is sent or saved');

  await run(['login', '--profile', 'typed'], [[REGION, 'eu-west-1\r'], CODE, [HOME_QUESTION, 'n\r']], { region: 'eu-west-1' });
  assert.deepEqual(await settings('typed'), [SESSION, 'region = eu-west-1'], 'the region typed at the question is where the login goes and what the profile gets');

  await run(['login', '--profile', 'home'], [[REGION, '\r'], CODE, [HOME_QUESTION, 'y\r']], { region: 'us-east-1' });
  assert.deepEqual(await settings('home'), [SESSION, `region = ${HOME_REGION}`], 'the home region replaces the default when the user says yes');

  const flag = await run(['login', '--profile', 'flag', '--region', 'us-west-2'], [CODE, [`No region is set for profile flag[^]*AWS Region \\[${HOME_REGION}\\]:`, '\r']], { region: 'us-west-2' });
  assert.match(flag, /Updated profile flag to use/, flag);
  assert.deepEqual(await settings('flag'), [SESSION, `region = ${HOME_REGION}`], 'with --region, the profile region is asked for, and the home region is its default');

  const unset = await run(['login', '--profile', 'unset', '--region', 'us-west-2'], [CODE, [REGION, '\x03']], { region: 'us-west-2' });
  assert.match(unset, /Updated profile unset to use/, unset);
  assert.deepEqual(await settings('unset'), [SESSION], '^C at the profile region question keeps the login and saves no region');

  await run(['login', '--profile', 'keep'], [CODE, [HOME_QUESTION, 'n\r']], { region: 'eu-west-1' });
  assert.deepEqual(await settings('keep'), [SESSION, 'output = yaml', 'region = eu-west-1'], 'an existing profile keeps its settings when the user says no');

  const signup = await run(['signup', '--profile', 'move'], [CODE, [HOME_QUESTION, 'y\r']], { region: 'us-east-1' });
  assert.match(signup, new RegExp(`Set region to ${HOME_REGION}, the home region for this account\\.`), signup);
  assert.deepEqual(await settings('move'), [SESSION, 'output = yaml', `region = ${HOME_REGION}`], 'aws signup moves an existing profile to the home region when the user says yes, and changes nothing else');

  await ok(ctx, 'rm -rf ~/.aws');
  console.log('aws login and signup on a terminal: a region is asked for and used, the home region is offered and taken or not, ^C at the first question stops the login and at the second only leaves the region unset, and an existing profile keeps its other settings');
}
