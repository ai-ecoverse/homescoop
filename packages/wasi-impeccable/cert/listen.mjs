export default async function ({ run, write, read, assert }) {
  const H = '/home/implisten';
  const REFUSED = 'impeccable loop listen: needs Impeccable account sign-in; not available in this build yet\n';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1200)}\n--- stderr\n${r.stderr.slice(0, 1200)}`;
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const refuses = async (args, env = {}) => {
    const label = ['loop', 'listen', ...args].join(' ');
    const r = await run(['impeccable', 'loop', 'listen', ...args], { cwd: H, env: { HOME: H, ...env } });
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, REFUSED, show(label, r));
  };
  await write(`${H.slice(1)}/.keep`, '');
  const forms = [
    [],
    ['--once'],
    ['--replay', '--once'],
    ['--workspace', '-'],
    ['--wake', 'http://127.0.0.1:1/wake'],
    ['--exec', `touch ${H}/woken`, '--once'],
    ['--help'],
    ['--bogus'],
  ];
  for (const args of forms) await refuses(args);
  await refuses(['--once'], { IMPECCABLE_ACCOUNT_URL: 'http://127.0.0.1:1', IMPECCABLE_CREDENTIAL_STORE: 'file' });
  await refuses(['--once'], { IMPECCABLE_HOME: `${H}/imphome` });
  assert.deepEqual(await ls(H), ['.keep'], 'nothing is written in $HOME');

  const state = '{"signed_in":true,"backend":"file","generation":1}\n';
  await write(`${H.slice(1)}/.impeccable/account/0123456789abcdef/state.json`, state);
  await refuses(['--once']);
  await refuses([]);
  assert.equal(await read(`${H}/.impeccable/account/0123456789abcdef/state.json`), state);
  assert.deepEqual(await ls(`${H}/.impeccable/account/0123456789abcdef`), ['state.json'], 'no lock beside a stored sign-in');
  assert.deepEqual(await ls(H), ['.impeccable', '.keep'], 'no command ran');
}
