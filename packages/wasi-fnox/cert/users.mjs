const AGE_RECIPIENT = 'age106n8yr50p0cgudkw03ad2e92nk4fas5m8utmw0t4lm0dlc6pqg4scqmaup';

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const ctwo = await addUser({ name: 'ctwo' });
  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1' };
  const flat = (s) => s.replace(/[\s│|]+/g, ' ');
  const SECRETS = /a-secret-\d/;
  const as = (argv, user, cwd, extra = {}) => run(argv, { cwd, env: { ...env, PWD: cwd, ...extra }, ...(user && { user }) });
  const sh = (script, user, cwd, extra) => as(['bash', '-c', script], user, cwd, extra);
  const ids = `${cone.uid}:${cone.gid}`;
  const P = '/home/cone/proj';
  const TOML = '[providers.plain]\\ntype = "plain"\\n\\n[providers.envfile]\\ntype = "plain"\\nfile = "secrets.env"\\nformat = "env"\\n\\n[secrets]\\nLVL = { provider = "plain", value = "a-secret-1" }\\nFROMFILE = { provider = "envfile", value = "FROMFILE" }\\n';

  const mine = await sh([
    `mkdir -p ${P} /home/cone/.config/fnox && cd ${P}`,
    `printf '${TOML}' > fnox.toml`,
    'printf "FROMFILE=a-secret-2\\n" > secrets.env',
    'printf \'[secrets]\\nGLOBAL = { default = "a-secret-4" }\\n\' > /home/cone/.config/fnox/config.toml',
    'chmod 600 fnox.toml secrets.env',
    'stat -c "%a %u:%g %n" /home/cone fnox.toml secrets.env',
  ].join(' && '), 'cone', '/home/cone');
  assert.equal(mine.status, 0, `cone: setup: ${mine.stderr}`);
  assert.equal(mine.stdout, `700 ${ids} /home/cone\n600 ${ids} fnox.toml\n600 ${ids} secrets.env\n`);

  const get = async (user, cwd, key, want, extra) => {
    const r = await as(['fnox', 'get', key], user, cwd, extra);
    assert.equal(r.status, 0, `${user}: fnox get ${key}: ${r.stderr}`);
    assert.equal(r.stdout, `${want}\n`, `${user}: fnox get ${key}`);
  };
  await get('cone', P, 'LVL', 'a-secret-1');
  await get('cone', P, 'FROMFILE', 'a-secret-2');
  const setPiped = await run(['fnox', 'set', 'NEW', '--provider', 'plain'], { cwd: P, env: { ...env, PWD: P }, user: 'cone', stdin: 'a-secret-3\n' });
  assert.equal(setPiped.status, 0, `cone: fnox set NEW from a pipe: ${setPiped.stderr}`);
  assert.equal(setPiped.stdout, '✓ Set secret NEW\n');
  const kept = await sh('stat -c "%a %u:%g %n" fnox.toml', 'cone', P);
  assert.equal(kept.stdout, `600 ${ids} fnox.toml\n`, "fnox set keeps cone's 0600 fnox.toml 0600 and cone's");
  const ex = await as(['fnox', 'exec', '--', 'printenv', 'LVL', 'FROMFILE', 'NEW'], 'cone', P);
  assert.equal(ex.status, 0, `cone: fnox exec: ${ex.stderr}`);
  assert.equal(ex.stdout, 'a-secret-1\na-secret-2\na-secret-3\n');

  const readFailed = (r, what, path) => {
    assert.equal(r.stdout, '', `${what}: stdout`);
    assert.ok(flat(r.stderr).includes(`Failed to read configuration file: ${path}`), `${what}: ${r.stderr}`);
    assert.ok(flat(r.stderr).includes('Permission denied (os error 2)'), `${what}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, SECRETS, `${what}: a value in stderr`);
    assert.equal(r.status, 1, `${what}: rc`);
  };

  const cat = await sh(`cat ${P}/fnox.toml; cat ${P}/secrets.env; cat /home/cone/.config/fnox/config.toml`, 'ctwo', '/home/ctwo');
  assert.equal(cat.stdout, '');
  assert.equal(cat.stderr, `cat: ${P}/fnox.toml: Permission denied\ncat: ${P}/secrets.env: Permission denied\ncat: /home/cone/.config/fnox/config.toml: Permission denied\n`);
  for (const args of [['get', 'LVL'], ['export'], ['list'], ['exec', '--', 'printenv', 'LVL']]) {
    readFailed(await as(['fnox', '-c', `${P}/fnox.toml`, ...args], 'ctwo', '/home/ctwo'), `ctwo: fnox -c ${P}/fnox.toml ${args.join(' ')}`, `${P}/fnox.toml`);
  }
  const stale = await as(['fnox', 'get', 'LVL'], 'ctwo', '/home/ctwo', { PWD: P });
  assert.equal(stale.status, 1, `ctwo: fnox get LVL with PWD=${P}: ${stale.stderr}`);
  assert.equal(stale.stdout, '');
  assert.ok(flat(stale.stderr).includes("Secret 'LVL' not found in profile 'default'"), `ctwo, PWD=${P}: ${stale.stderr}`);
  const staleExport = await as(['fnox', 'export'], 'ctwo', '/home/ctwo', { PWD: P });
  assert.equal(staleExport.stdout, '', `ctwo: fnox export with PWD=${P}: ${staleExport.stdout}`);
  const global = await as(['fnox', 'get', 'GLOBAL'], 'ctwo', '/home/ctwo', { FNOX_CONFIG_DIR: '/home/cone/.config/fnox' });
  assert.equal(global.status, 1, `ctwo: FNOX_CONFIG_DIR=cone's: ${global.stderr}`);
  assert.equal(global.stdout, '');
  assert.ok(flat(global.stderr).includes('No configuration file found in /home/ctwo or any parent directory'), `ctwo, FNOX_CONFIG_DIR=cone's: ${global.stderr}`);

  const share = await sh('mkdir -p /srv/cone && chown cone:cone /srv/cone && stat -c "%a %u:%g %n" /srv/cone', undefined, '/');
  assert.equal(share.stdout, `755 ${ids} /srv/cone\n`, `root: /srv/cone: ${share.stderr}`);
  const copied = await sh(`cp ${P}/fnox.toml ${P}/secrets.env /srv/cone/ && chmod 600 /srv/cone/fnox.toml /srv/cone/secrets.env && stat -c "%a %u:%g %n" /srv/cone/fnox.toml /srv/cone/secrets.env`, 'cone', '/home/cone');
  assert.equal(copied.stdout, `600 ${ids} /srv/cone/fnox.toml\n600 ${ids} /srv/cone/secrets.env\n`, copied.stderr);
  for (const args of [['get', 'LVL'], ['export'], ['list'], ['exec', '--', 'printenv', 'LVL']]) {
    readFailed(await as(['fnox', ...args], 'ctwo', '/srv/cone'), `ctwo: fnox ${args.join(' ')} in /srv/cone`, '/srv/cone/fnox.toml');
  }
  await sh('chmod 644 fnox.toml', 'cone', '/srv/cone');
  const fromFile = await as(['fnox', 'get', 'FROMFILE'], 'ctwo', '/srv/cone');
  assert.equal(fromFile.status, 1, `ctwo: fnox get FROMFILE, cone's 0600 secrets.env: ${fromFile.stderr}`);
  assert.equal(fromFile.stdout, '');
  assert.ok(flat(fromFile.stderr).includes("Provider error: plain provider: failed to read '/srv/cone/secrets.env': Permission denied (os error 2)"), fromFile.stderr);
  const execFile = await as(['fnox', 'exec', '--', 'printenv', 'FROMFILE'], 'ctwo', '/srv/cone');
  assert.notEqual(execFile.status, 0, `ctwo: fnox exec -- printenv FROMFILE: ${execFile.stdout}`);
  assert.doesNotMatch(execFile.stdout, /a-secret-2/);
  assert.ok(flat(execFile.stderr).includes("Error resolving secret 'FROMFILE': Provider error: plain provider: failed to read '/srv/cone/secrets.env': Permission denied (os error 2)"), execFile.stderr);

  const ageToml = await sh(`printf '\\n[providers.team]\\ntype = "age"\\nrecipients = ["${AGE_RECIPIENT}"]\\n' >> fnox.toml`, 'cone', '/srv/cone');
  assert.equal(ageToml.status, 0, ageToml.stderr);
  const setAge = await run(['fnox', 'set', 'AGEKEY', '--provider', 'team', '--source', 'secrets/AGEKEY.age'], { cwd: '/srv/cone', env: { ...env, PWD: '/srv/cone' }, user: 'cone', stdin: 'a-secret-6\n' });
  assert.equal(setAge.status, 0, `cone: fnox set AGEKEY --source in /srv/cone: ${setAge.stderr}`);
  const ageModes = await sh('stat -c "%a %u:%g %n" fnox.toml secrets secrets/AGEKEY.age', 'cone', '/srv/cone');
  assert.equal(ageModes.stdout, `644 ${ids} fnox.toml\n755 ${ids} secrets\n600 ${ids} secrets/AGEKEY.age\n`, `cone's age source file in /srv/cone: ${ageModes.stderr}`);
  const catAge = await sh('cat /srv/cone/secrets/AGEKEY.age', 'ctwo', '/home/ctwo');
  assert.equal(catAge.stdout, '', "ctwo: cat of cone's age source file");
  assert.equal(catAge.stderr, 'cat: /srv/cone/secrets/AGEKEY.age: Permission denied\n');
  const getAge = await as(['fnox', 'get', 'AGEKEY'], 'ctwo', '/srv/cone');
  assert.equal(getAge.status, 1, `ctwo: fnox get AGEKEY in /srv/cone: ${getAge.stderr}`);
  assert.equal(getAge.stdout, '');
  assert.ok(flat(getAge.stderr).includes('Failed to read secret file: /srv/cone/secrets/AGEKEY.age'), `ctwo: fnox get AGEKEY in /srv/cone: ${getAge.stderr}`);
  assert.ok(flat(getAge.stderr).includes('Permission denied (os error 2)'), `ctwo: fnox get AGEKEY in /srv/cone: ${getAge.stderr}`);
  assert.doesNotMatch(getAge.stderr, /BEGIN AGE|a-secret-6/, 'ctwo: the ciphertext or the value in stderr');

  const rootToml = await sh('mkdir -p /srv/root && printf \'[secrets]\\nROOTS = { default = "a-secret-5" }\\n\' > /srv/root/fnox.toml && chmod 600 /srv/root/fnox.toml && stat -c "%a %u:%g %n" /srv/root/fnox.toml', undefined, '/');
  assert.equal(rootToml.stdout, '600 0:0 /srv/root/fnox.toml\n', rootToml.stderr);
  readFailed(await as(['fnox', 'get', 'ROOTS'], 'cone', '/srv/root'), "cone: fnox get ROOTS in root's /srv/root", '/srv/root/fnox.toml');
  await get(undefined, '/srv/root', 'ROOTS', 'a-secret-5');

  const opt = await sh('mkdir -p /opt/bin && printf \'#!/bin/sh\\necho not-fnox\\n\' > /opt/bin/fnox && chmod 700 /opt/bin/fnox && stat -c "%a %u:%g %n" /opt/bin/fnox', undefined, '/');
  assert.equal(opt.stdout, '700 0:0 /opt/bin/fnox\n', opt.stderr);
  const PATH = '/opt/bin:/usr/bin:/bin';
  const coneAct = await as(['fnox', 'activate', 'bash'], 'cone', '/home/cone', { PATH });
  assert.equal(coneAct.status, 0, `cone: activate with root's 0700 /opt/bin/fnox first on PATH: ${coneAct.stderr}`);
  assert.match(coneAct.stdout, /eval "\$\(\/usr\/bin\/fnox hook-env -s bash\)"/, `cone: activate names /usr/bin/fnox: ${coneAct.stdout.slice(0, 400)}`);
  assert.doesNotMatch(coneAct.stdout, /\/opt\/bin\/fnox/, "cone: root's 0700 fnox is pinned into the hook");
  const rootAct = await as(['fnox', 'activate', 'bash'], undefined, '/home', { PATH });
  assert.match(rootAct.stdout, /\/opt\/bin\/fnox hook-env/, `root: activate names its executable /opt/bin/fnox: ${rootAct.stdout.slice(0, 400)}`);
  console.log(`users: cone's fnox get, set (fnox.toml stays 0600, cone's) and exec in its 0700 home; ctwo can't read cone's fnox.toml, secrets file, age source file or global config, and fnox as ctwo refuses them (-c, a stale PWD, FNOX_CONFIG_DIR, cone's 0600 files and its 0600 age source file in a shared directory) with upstream's errors, rc 1, no value; root's 0600 fnox.toml refused to cone; activate as cone skips root's 0700 /opt/bin/fnox (ctwo uid ${ctwo.uid})`);
}
