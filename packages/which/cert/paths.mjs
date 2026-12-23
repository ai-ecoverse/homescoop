const HOME = '/home/which-paths';
const deep = (n) => Array(n).fill('d'.repeat(200)).join('/');

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const setup = await run(['bash', '-c', [
    'set -e',
    `mkdir -p ${HOME}/${deep(10)}`,
    `cd ${HOME}/${deep(10)}`,
    `mkdir -p ${deep(10)}`,
    `cd ${deep(10)}`,
    "printf '#!/bin/sh\\n' > near",
    'chmod 755 near',
    `mkdir -p ${deep(4)}`,
    `printf '#!/bin/sh\\n' > ${deep(4)}/far`,
    `chmod 755 ${deep(4)}/far`,
  ].join('\n')], { cwd: '/home' });
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);

  const which = async (what, args, { cwd = HOME, env }, status, stdout, stderr = '') => {
    const r = await run(['which', ...args], { cwd, env: { HOME, ...env }, user: 'cone' });
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.status & 255, status, `${what}: rc`);
  };

  const cwd = `${HOME}/${deep(10)}`;
  await which('a full path of 4042 bytes', ['near'], { cwd, env: { PATH: `./${deep(10)}` } }, 0, `${cwd}/${deep(10)}/near\n`);
  await which('a full path longer than PATH_MAX', ['far'], { cwd, env: { PATH: `./${deep(14)}` } }, 255, '', "Can't create full path\n");
  await which('the same with --show-dot', ['--show-dot', 'far'], { cwd, env: { PATH: `./${deep(14)}` } }, 255, '', "Can't create full path\n");
  const long = `${HOME}/${deep(24)}`;
  await which('an absolute PATH entry longer than PATH_MAX', ['far'], { env: { PATH: long } }, 1, '', `which: no far in (${long})\n`);
  await which('the entry after it', ['ls'], { env: { PATH: `${long}:/usr/bin` } }, 0, '/usr/bin/ls\n');

  for (const home of ['', '/']) {
    const env = { HOME: home, PATH: '/usr/bin' };
    await which(`--show-tilde with HOME=${home}`, ['--show-tilde', 'ls'], { env }, 0, '~/usr/bin/ls\n');
    await which(`--skip-tilde with HOME=${home}`, ['--skip-tilde', 'ls'], { env }, 1, '', 'which: no ls in (/usr/bin)\n');
    await which(`no option with HOME=${home}`, ['ls'], { env }, 0, '/usr/bin/ls\n');
  }
  await which('--show-tilde with a home elsewhere', ['--show-tilde', 'ls'], { env: { PATH: '/usr/bin' } }, 0, '/usr/bin/ls\n');
  console.log("paths: a full path longer than PATH_MAX is \"Can't create full path\", rc 255; an absolute PATH entry that long is passed over; an empty HOME counts as /");
}
