export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1' };
  const REFUSED = 'not available in seven: the value would be in a program (use a header rule)';

  await write('home/np/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nLVL = { provider = "plain", value = "debug" }\nGF = { provider = "seven", value = "seven_ph_gf_0001", as_file = true }\n');
  const np = { ...env, PATH: '/nonexistent', PWD: '/home/np' };
  const hook = await run(['/usr/bin/bash', '-c', 'eval "$(/usr/bin/fnox activate bash)"; _fnox_hook; echo "in=$LVL"; fnox get LVL; cd /; _fnox_hook; echo "out=$LVL"'], { cwd: '/home/np', env: np });
  assert.doesNotMatch(hook.stderr, /RangeError|panicked|wasm trap/, `activate with PATH=/nonexistent, in bash: ${hook.stderr}`);
  assert.equal(hook.stdout, 'in=debug\ndebug\nout=\n', `activate with PATH=/nonexistent, in bash: the hook loads LVL, fnox get works through the fnox() wrapper, and leaving the project drops LVL: ${hook.stderr}`);
  assert.equal(hook.status, 0, `activate with PATH=/nonexistent, in bash: ${hook.stderr}`);
  assert.match(hook.stderr, new RegExp(`failed to create temp file for secret 'GF': ${REFUSED.replace(/[()]/g, '\\$&')}`), `the hook skips the sealed as_file secret: ${hook.stderr}`);
  assert.doesNotMatch(hook.stdout, /seven_ph_gf_0001/);

  const exp = await run(['/usr/bin/fnox', 'export', '--format', 'env'], { cwd: '/home/np', env: np });
  assert.equal(exp.status, 0, `export with a sealed as_file secret: ${exp.stderr}`);
  assert.equal(exp.stdout, 'LVL=debug\nGF=seven_ph_gf_0001\n', `export prints a sealed as_file secret's placeholder, nothing else: ${exp.stdout}`);
  const json = await run(['/usr/bin/fnox', 'export', '--format', 'json'], { cwd: '/home/np', env: np });
  assert.equal(json.status, 0, `export --format json: ${json.stderr}`);
  assert.deepEqual(JSON.parse(json.stdout).secrets, { LVL: 'debug', GF: 'seven_ph_gf_0001' }, `export --format json: ${json.stdout}`);

  await write('home/asfile/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nLVL = { provider = "plain", value = "debug" }\nCERT = { provider = "plain", value = "pem-data", as_file = true }\nKEY = { provider = "plain", value = "key-data", as_file = true }\n');
  for (const parent of [{ CERT: 'parent-cert' }, { CERT: 'parent-cert', KEY: 'parent-key' }]) {
    const label = `exec -- env with ${Object.keys(parent).join(' and ')} in the parent's environment`;
    const r = await run(['fnox', 'exec', '--', 'env'], { cwd: '/home/asfile', env: { ...env, PWD: '/home/asfile', ...parent } });
    assert.equal(r.status, 0, `${label}: ${r.stderr}`);
    assert.match(r.stdout, /^LVL=debug$/m, `${label}: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /^(CERT|KEY)=/m, `${label}: an as_file secret's name reached the child: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /pem-data|key-data|parent-cert|parent-key/, `${label}: a value reached the child: ${r.stdout}`);
    assert.match(r.stderr, /CERT is not set: it is an as_file secret/, `${label}: ${r.stderr}`);
    assert.match(r.stderr, /KEY is not set: it is an as_file secret/, `${label}: ${r.stderr}`);
  }
  console.log('shell: with PATH=/nonexistent, eval "$(/usr/bin/fnox activate bash)" loads LVL at the hook, fnox get runs, leaving drops it, no RangeError; export prints the sealed as_file GF as its placeholder; exec -- env with two as_file secrets and CERT (and KEY) in the parent gives neither value nor name');
}
