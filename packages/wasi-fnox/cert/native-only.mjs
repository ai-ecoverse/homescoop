const AGE_RECIPIENT = 'age106n8yr50p0cgudkw03ad2e92nk4fas5m8utmw0t4lm0dlc6pqg4scqmaup';

export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  await addUser({ name: 'cnative' });
  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  await write('home/rnative/.keep', '');
  const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1' };
  const flat = (s) => s.replace(/[\s│|]+/g, ' ');
  const PLACEHOLDER = 'seven_ph_gh_0153';

  for (const [who, user, home] of [['root', undefined, '/home/rnative'], ['cnative', 'cnative', '/home/cnative']]) {
    const P = `${home}/login`;
    const F = `${home}/file`;
    const RAN = `${P}/credential-command-ran`;
    const as = (argv, cwd, opts = {}) => run(argv, { cwd, env: { ...env, PWD: cwd, ...opts.env }, ...(user && { user }), ...(opts.stdin !== undefined && { stdin: opts.stdin }) });
    const sh = (script, cwd = home, opts) => as(['bash', '-c', script], cwd, opts);
    const put = async (path, text) => {
      const r = await sh(`cat > ${path}`, home, { stdin: text });
      assert.equal(r.status, 0, `${who}: write ${path}: ${r.stderr}`);
    };
    const refused = (r, what, message) => {
      assert.notEqual(r.status, 0, `${who}: ${what} must fail in seven`);
      assert.notEqual(r.status, 134, `${who}: ${what} trapped: ${r.stderr}`);
      assert.equal(r.stdout, '', `${who}: ${what} printed ${r.stdout}`);
      assert.ok(flat(r.stderr).includes(message), `${who}: ${what}: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /panicked|wasm trap|login-token-153|written-153/, `${who}: ${what}`);
    };

    const made = await sh(`mkdir -p ${P} ${F}/tmp`);
    assert.equal(made.status, 0, made.stderr);
    const vault = (name, token) => [`[providers.${name}]`, 'type = "vault"', 'address = "http://127.0.0.1:9"', `token = { secret = "${token}" }`, `credential_command = "echo ran > ${RAN}"`, ''];
    const toml = [
      '[providers.local]', 'type = "plain"', '',
      '[providers.team]', 'type = "age"', `recipients = ["${AGE_RECIPIENT}"]`, '',
      ...vault('empty', 'EMPTY_LOGIN'),
      ...vault('filled', 'FILLED_LOGIN'),
      '[providers.bw]', 'type = "bitwarden"', 'collection = "Team"', '',
      '[providers.bws]', 'type = "bitwarden-sm"', 'project_id = "p153"', '',
      '[providers.inf]', 'type = "infisical"', 'project_id = "p153"', '',
      '[daemon]', 'enabled = true', 'socket_scope = "user"', '',
      '[secrets]',
      'EMPTY_LOGIN = { provider = "team", env = false }',
      'FILLED_LOGIN = { provider = "local", value = "login-token-153", env = false }',
      'LVL = { provider = "local", value = "level-153" }',
      `GH = { provider = "seven", value = "${PLACEHOLDER}" }`,
      'V_EMPTY = { provider = "empty", value = "app/key", env = false }',
      'V_FILLED = { provider = "filled", value = "app/key", env = false }',
      'BW = { provider = "bw", value = "item/password", env = false }',
      'BWS = { provider = "bws", value = "vault-token/value", env = false }',
      'INF = { provider = "inf", value = "KEY", env = false }',
      '',
    ].join('\n');
    await put(`${P}/fnox.toml`, toml);

    const missing = "Failed to resolve secret 'EMPTY_LOGIN' for provider 'empty' configuration: Secret 'EMPTY_LOGIN' not found in config or environment";
    const notBuilt = (type) => `provider type '${type}' is not available in the WASI build of fnox`;
    const cases = [['V_EMPTY', missing], ['V_FILLED', notBuilt('vault')], ['BW', notBuilt('bitwarden')], ['BWS', notBuilt('bitwarden-sm')], ['INF', notBuilt('infisical')]];
    for (const [key, message] of cases) {
      refused(await as(['fnox', 'get', key], P), `fnox get ${key}`, message);
      refused(await as(['fnox', 'set', key], P, { stdin: 'written-153\n' }), `fnox set ${key}`, message);
    }
    assert.equal(await read(RAN.slice(1)), null, `${who}: a vault provider's credential_command ran`);
    assert.equal(await read(`${P.slice(1)}/fnox.toml`), toml, `${who}: fnox changed fnox.toml for a provider this build leaves out`);

    const cached = { FNOX_DAEMON: '1' };
    for (const policy of ['error', 'warn', 'ignore', 'Error']) {
      const got = await as(['fnox', '--verbose', '--if-missing', policy, 'get', 'LVL'], P, { env: cached });
      assert.equal(got.status, 0, `${who}: get --if-missing ${policy} with the daemon enabled: ${got.stderr}`);
      assert.equal(got.stdout, 'level-153\n', `${who}: get --if-missing ${policy} with the daemon enabled`);
      assert.doesNotMatch(got.stderr, /cache miss|daemon/, `${who}: get --if-missing ${policy} looked for a daemon: ${got.stderr}`);
    }
    const sealed = await as(['fnox', 'export', '--if-missing', 'error', '--format', 'env'], P, { env: cached });
    assert.equal(sealed.status, 0, `${who}: export --if-missing error with the daemon enabled: ${sealed.stderr}`);
    assert.equal(sealed.stdout, `LVL=level-153\nGH=${PLACEHOLDER}\n`, `${who}: export prints the plain value and the sealed placeholder`);
    refused(await as(['fnox', 'daemon', 'status', '--verbose'], P), 'fnox daemon status', "unrecognized subcommand 'daemon'");
    refused(await as(['fnox', 'scan', '--staged'], P), 'fnox scan --staged', 'Failed to run git: operation not supported on this platform');

    await put(`${F}/fnox.toml`, '[providers.local]\ntype = "plain"\n\n[secrets]\nCERT = { provider = "local", value = "pem-153", as_file = true }\nLVL = { provider = "local", value = "level-153" }\n');
    const TMP = { TMPDIR: `${F}/tmp` };
    const REFUSED = 'not available in seven: the value would be in a program (use a header rule)';
    refused(await as(['fnox', 'get', 'CERT'], F, { env: TMP }), 'fnox get of an as_file secret', REFUSED);
    const hook = await as(['fnox', 'hook-env', '-s', 'bash'], F, { env: TMP });
    assert.equal(hook.status, 0, `${who}: hook-env: ${hook.stderr}`);
    assert.doesNotMatch(hook.stdout, /CERT|pem-153/, `${who}: hook-env handed an as_file secret to the shell`);
    const exported = await as(['fnox', 'export', '--format', 'env'], F, { env: TMP });
    assert.equal(exported.stdout, 'CERT=pem-153\nLVL=level-153\n', `${who}: export: ${exported.stderr}`);
    const ex = await as(['fnox', 'exec', '--', 'printenv', 'LVL'], F, { env: TMP });
    assert.equal(ex.stdout, 'level-153\n', `${who}: exec: ${ex.stderr}`);
    const left = await sh(`ls -A ${F}; shopt -s nullglob dotglob; printf '%s\\n' ${F}/tmp/* /tmp/*fnox-* /tmp/*CERT*`);
    assert.equal(left.stderr, '', `${who}: ls`);
    assert.equal(left.stdout, 'fnox.toml\ntmp\n\n', `${who}: get, hook-env, export or exec left a file for an as_file secret`);
  }
  console.log('native-only: as root and as a user, a saved Vault login never runs credential_command and leaves fnox.toml as it was, bitwarden, bitwarden-sm and infisical stay left out, --if-missing with the daemon enabled resolves in place, fnox daemon is not built, scan --staged fails cleanly, and an as_file secret leaves no file');
}
