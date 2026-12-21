const AGE_RECIPIENT = 'age106n8yr50p0cgudkw03ad2e92nk4fas5m8utmw0t4lm0dlc6pqg4scqmaup';

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const user = await addUser({ name: 'cmode' });
  const ids = `${user.uid}:${user.gid}`;
  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  await write('etc/fnoxmodes/config.toml', `[providers.team]\ntype = "age"\nrecipients = ["${AGE_RECIPIENT}"]\n`);
  const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1' };
  const P = '/home/cmode/agep';
  const N = '/home/cmode/newp';
  const as = (argv, cwd, opts = {}) => run(argv, { cwd, env: { ...env, PWD: cwd, ...opts.env }, user: 'cmode', ...(opts.stdin !== undefined && { stdin: opts.stdin }) });
  const sh = (script, cwd = P, opts) => as(['bash', '-c', script], cwd, opts);
  const modes = async (paths, cwd = P) => {
    const r = await sh(`stat -c "%a %u:%g %n" ${paths}`, cwd);
    assert.equal(r.status, 0, `stat ${paths}: ${r.stderr}`);
    return r.stdout;
  };
  const set = async (key, source, value, cwd = P, extra = {}) => {
    const r = await as(['fnox', 'set', key, '--provider', 'team', '--source', source], cwd, { stdin: `${value}\n`, env: extra });
    assert.equal(r.status, 0, `fnox set ${key} --source ${source}: ${r.stderr}`);
    assert.equal(r.stdout, `✓ Set secret ${key}\n`, `fnox set ${key} --source ${source}: ${r.stderr}`);
  };

  const mask = await sh('umask', '/home/cmode');
  assert.equal(mask.stdout, '0022\n', `cmode's umask: ${mask.stderr}`);
  const setup = await sh(`mkdir -p ${P} && printf '[providers.team]\\ntype = "age"\\nrecipients = ["${AGE_RECIPIENT}"]\\n' > ${P}/fnox.toml`, '/home/cmode');
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);

  await set('AGEKEY', 'secrets/AGEKEY.age', 'mode-value-1');
  assert.equal(await modes('secrets secrets/AGEKEY.age fnox.toml'), `755 ${ids} secrets\n600 ${ids} secrets/AGEKEY.age\n644 ${ids} fnox.toml\n`, 'fnox set --source creates the source file 0600 under umask 022, as upstream on Unix');
  const listed = await sh('ls -A secrets');
  assert.equal(listed.stdout, 'AGEKEY.age\n', `fnox set --source leaves no temporary file: ${listed.stdout}`);
  const cipher = await sh('cat secrets/AGEKEY.age fnox.toml');
  assert.match(Buffer.from(cipher.stdout.split('\n')[0], 'base64').toString('latin1'), /^age-encryption\.org\/v1\n/, `the source file holds the age ciphertext: ${cipher.stdout}`);
  assert.doesNotMatch(cipher.stdout, /mode-value/, 'the value is in the source file or fnox.toml');

  const widened = await sh('chmod 644 secrets/AGEKEY.age && stat -c "%a %n" secrets/AGEKEY.age');
  assert.equal(widened.stdout, '644 secrets/AGEKEY.age\n', widened.stderr);
  await set('AGEKEY', 'secrets/AGEKEY.age', 'mode-value-2');
  assert.equal(await modes('secrets/AGEKEY.age'), `600 ${ids} secrets/AGEKEY.age\n`, 'fnox set over a 0644 source file leaves it 0600, as upstream on Unix');

  const narrowed = await sh('chmod 600 fnox.toml && stat -c "%a %n" fnox.toml');
  assert.equal(narrowed.stdout, '600 fnox.toml\n', narrowed.stderr);
  await set('AGEKEY', 'secrets/AGEKEY.age', 'mode-value-3');
  assert.equal(await modes('fnox.toml secrets/AGEKEY.age'), `600 ${ids} fnox.toml\n600 ${ids} secrets/AGEKEY.age\n`, 'fnox set keeps a 0600 fnox.toml 0600');
  assert.equal((await sh('ls -A secrets')).stdout, 'AGEKEY.age\n', 'a second set leaves no temporary file');

  const made = await sh(`mkdir -p ${N}`, '/home/cmode');
  assert.equal(made.status, 0, made.stderr);
  await set('BKEY', 'b.age', 'mode-value-4', N, { FNOX_CONFIG_DIR: '/etc/fnoxmodes' });
  assert.equal(await modes('b.age fnox.toml', N), `600 ${ids} b.age\n644 ${ids} fnox.toml\n`, 'the source file is 0600 and the fnox.toml the same set creates after it is 0644, as upstream on Unix');
  const newToml = await sh('cat fnox.toml && ls -A', N);
  assert.equal(newToml.stdout, '[secrets]\nBKEY= { provider = "team", source = "b.age" }\nb.age\nfnox.toml\n', newToml.stderr);
  console.log(`modes: as cmode (umask 022) fnox set --source creates the source file 0600 and no temporary file is left, a set over a 0644 source file leaves it 0600, a 0600 fnox.toml stays 0600, and a fnox.toml the same set creates is 0644 (${ids})`);
}
