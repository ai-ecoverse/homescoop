/**
 * wasi-fnox without a vault: placeholders from the config, the refusals,
 * age encryption, proxy rules and plain exec. The sealed-store cases
 * (seal, request, materialize) wait for slicc-kernel's /dev/sealed (KS-2)
 * and materialize tickets (KS-8); see meta.json certPending.
 */
import { readFileSync } from 'node:fs';

const AGE_RECIPIENT = 'age106n8yr50p0cgudkw03ad2e92nk4fas5m8utmw0t4lm0dlc6pqg4scqmaup';
const PQ_RECIPIENT = 'age1pq1yre9gccut867gj5x3wz0wu5vyk7qr24k0m7urnm8xwaxjmzmv3quyzghpjz3w4pkx5fl8ptm9ejc4j44nzhjzz6zsjzxsjfjenzzaef90n03ejtkg3ewm9z50we642ms30k2vxczqcshwfsykcfgmgn4ejf3twflsutvu6vqxzehcqy5wzdsw3fnyc7gvc9n3q3hecvtfwnvtfrtzvavug2vvegf3pxrh27qv2vlvjau6ugsjnzm030sxtw3nnpzkfkfhfcejqaspes3kdqth2ctapmczck0ap2f02g5yhyr8g6nerquxvmdyxt48a4y8ys3g4hz9nx0mpatgjde3j9ry88r20xfvfedajy6jgju03v5sd4pj2ucxtr0macuul958jurf4zhywus6znaeke65zj4ph4erwnmhzrg49zlajfewcdx38gc0rz9sexx23g0y9nt7txrajuz47krznlrjlrwv5dcu968da0ccn6xzp9nffccdpmq8kc64h59khgvcm6hgxjxaynlylusa7eusw92yz4gjutmz4vkyejv2tln0c6kjcp6nxam4pmky6qnp9ce347x834zkc9u0qe20qmnhjsn4n7twn3uv20xn3e2y8xrmz6rx80e3vrcgjywdxww595hdtjf55e25lvpkgmjd7px9a3pk49uz5pu9jwhvqvx0qvc8z9ecqx6rjdncnty7j9h6q7xg8mu04mjnlmp9925s7stppfpqrsg0h86whjxdpgg6z55edpkklvcdsfkkpktz3ps098f522dxavhlsd948e7nfne6cswuza5qh9sp3m9pkggq9ezw7m3zprrz7tmsgvgwcvwwkumv52hhkwtllw9at6hjl6sdgqesgfzz923l4duzy5y848lxhqgtzsd0hqdxf2kf204zuv7e2eqjsxlq2xr8w58urppglrr49447yy0w73qadg2u5x4kl7vg3m7mp87vawrzk2gsnwm9q2dyv4fr89puup2e2290rxhz23j43mkawj6vkqrxxucr28eh2420rtmh3zruumjgppg8cstzda3vu5v0wr5t9m5y27r29hhr7cmf9hc3wfyngq2l8pcwq6ngup4vl52kvht75uycanp4sqg3qz2ydnk43s6lpjw6gsptmmns9np82tnqjwx79uepy7vpwmtv5ke8plkmy8ckcq3pm436rrpge3fnswynjnv0zph5uegtqgf2z34w342va59tlpassnvyhrfyr9myxg7rfsjz5x0g8dn25m5w4sy8nzs4gkfckap8kp4apeyzfedctqrwwt7g3dxfwqzejwvpd26krx9wasnry6xvvydpy9n8g4qvf4azzmm3xvvupn2g2q4997tku0t3xfvrtr4zfae9xg38qe8r8at3ffc3cpdmsnyh05u8egx9r53ezqqczmxd4up0ms8wnmljdg2crzqhag8kz39uj6x8p0yzmdfygzqnpta95p88svjcl4zjychgf9faptkwde2fyff8flxwarwdgv7m73m6t5z6qks2mlew9g4ldfpazcm5gamyh8m9cld39qj6p3dhgzur7yyredxhza60gl7nqyzkkctgnc6dpnk2hh5e3g3gahyv45v88gnhg53k0ldy2yam2n5h4ux23nzzc7jzk8zqwxf6ke5w2fl7ts5gl8hnwgk2hxmgk4dnpnr5hczz2t8nk8usnuqj343e9zyl0tsnsrhv5mhva8eckwwkeg53agpv9jg9pu4s83jq2j0a9f25tf67hzrcjkh0s4c2kc2g3e73yyvl0gtraaacuvmfyrnlvjp4t2jzz29kvmnqp0ty43vu6sd52r6ltgfrry9zxf8g8fhpgfhjvhhz6v4rwum53awsc6h3mc95dsqu8a4c6ykpsqw3xq0u8hk9e0u8za538r9d8t62ll2enc02ccyjv3y';
// No vault: older kernels have no /dev/sealed; from 1.68.0 the device is
// there and answers ENOTCONN without the embedder's sealed hook.
const NO_VAULT = /not running in seven: \/dev\/sealed is missing|ENOTCONN: no vault is connected/;
const REFUSED = 'not available in seven: the value would be in a program (use a header rule)';
const AGE = "age secrets aren't supported in seven yet (slicc-vault#2)";
const flat = (s) => s.replace(/[\s│|]+/g, ' ');
const VERSION = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8').match(/^version: "([^"]+)"$/m)[1];

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1' };
  const fnox = (args, opts = {}) => run(['fnox', ...args], { cwd: '/home/demo', env, ...opts });

  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  await write(
    'home/demo/fnox.toml',
    [
      '[providers.team]',
      'type = "age"',
      `recipients = ["${AGE_RECIPIENT}"]`,
      '',
      '[providers.plain]',
      'type = "plain"',
      '',
      '[secrets]',
      'GH = { provider = "seven", value = "seven_ph_gh_0001" }',
      '',
      '[[proxy.rules]]',
      'secret = "GH"',
      'domain = "api.github.com"',
      'header = "authorization"',
      'env = "GITHUB_TOKEN"',
      '',
    ].join('\n'),
  );
  await write('home/demo/sub/dir/.keep', '');

  const ver = await fnox(['--version']);
  assert.equal(ver.status, 0, `--version: ${ver.stderr}`);
  assert.ok(ver.stdout.startsWith(`fnox ${VERSION}`), `--version names the recipe's ${VERSION}: ${ver.stdout}`);
  const help = await fnox(['--help']);
  assert.equal(help.status, 0);
  for (const cmd of ['exec', 'get', 'set', 'proxy']) assert.match(help.stdout, new RegExp(`\\n  ${cmd} `));
  for (const cmd of ['daemon', 'tui', 'mcp', 'plugin', 'push']) assert.doesNotMatch(help.stdout, new RegExp(`\\n  ${cmd} `));
  const add = await fnox(['provider', 'add', '--help']);
  assert.equal(add.status, 0, `provider add --help: ${add.stderr}`);
  assert.match(add.stdout, /\bsealed\b/, 'provider add offers sealed on WASI');

  const get = await fnox(['get', 'GH']);
  assert.equal(get.status, 0, `get: ${get.stderr}`);
  assert.equal(get.stdout.trim(), 'seven_ph_gh_0001');
  const sub = await fnox(['get', 'GH'], { cwd: '/home/demo/sub/dir' });
  assert.equal(sub.stdout.trim(), 'seven_ph_gh_0001', `get from a subdirectory: ${sub.stderr}`);
  const exp = await fnox(['export', '--format', 'env']);
  assert.match(exp.stdout, /^GH=seven_ph_gh_0001$/m);

  const piped = await fnox(['set', 'NEW_TOKEN'], { stdin: 'throwaway-123\n' });
  assert.notEqual(piped.status, 0);
  assert.match(flat(piped.stderr), NO_VAULT, `set without the device: ${piped.stderr}`);
  const argv = await fnox(['set', 'NEW_TOKEN', 'throwaway-123']);
  assert.notEqual(argv.status, 0);
  assert.match(flat(argv.stderr), /a value on the command line is visible to other processes/);
  const keyName = await fnox(['set', 'NEW_TOKEN', '--key-name', 'OTHER'], { stdin: 'x\n' });
  assert.notEqual(keyName.status, 0);
  assert.match(flat(keyName.stderr), /named after its secret/);

  const NO_ASK = /not running in seven: \/dev\/sealed is missing|ENOTCONN: no vault is connected|\/dev\/sealed refused ask: EINVAL/;
  for (const args of [['set', 'ASKED', '--ask'], ['set', 'ASKED', '--ask', '--provider', 'plain'], ['set', 'ASKED', '--ask', '--provider', 'team']]) {
    const asked = await fnox(args, { stdin: 'piped-but-ignored\n' });
    assert.notEqual(asked.status, 0, args.join(' '));
    assert.notEqual(asked.status, 134, `${args.join(' ')} trapped`);
    assert.match(flat(asked.stderr), NO_ASK, `${args.join(' ')} without a vault: ${asked.stderr}`);
    assert.equal(asked.stdout, '', `${args.join(' ')} printed ${asked.stdout}`);
  }
  const askValue = await fnox(['set', 'ASKED', 'throwaway-123', '--ask']);
  assert.notEqual(askValue.status, 0, 'set --ask with a VALUE');
  assert.ok(!(await read('home/demo/fnox.toml')).includes('ASKED'), 'set --ask without a vault wrote fnox.toml');

  const team = await fnox(['set', 'TEAM_KEY', '--provider', 'team'], { stdin: 'team-throwaway\n' });
  assert.equal(team.status, 0, `age set: ${team.stderr}`);
  const toml = await read('home/demo/fnox.toml');
  assert.match(toml, /TEAM_KEY/);
  assert.ok(!toml.includes('team-throwaway') && !toml.includes('throwaway-123'), 'a value reached fnox.toml');
  const ageGet = await fnox(['get', 'TEAM_KEY']);
  assert.notEqual(ageGet.status, 0);
  assert.ok(flat(ageGet.stderr).includes(AGE), `age get: ${ageGet.stderr}`);

  for (const cmd of ['sync', 'reencrypt']) {
    const r = await fnox([cmd]);
    assert.notEqual(r.status, 0, cmd);
    assert.ok(flat(r.stderr).includes(REFUSED), `${cmd}: ${r.stderr}`);
  }

  const check = await fnox(['check', '--all']);
  assert.notEqual(check.status, 0);
  assert.match(flat(check.stdout + check.stderr), NO_VAULT, `check --all: ${check.stdout}`);

  const exec = await fnox(['exec', '--', 'printenv', 'GH']);
  assert.notEqual(exec.status, 0);
  assert.match(flat(exec.stderr), NO_VAULT, `exec without the device: ${exec.stderr}`);

  const shell = await fnox(['exec', '--shell-grants', '--', 'printenv', 'HOME']);
  assert.notEqual(shell.status, 0);
  assert.match(flat(shell.stderr), NO_VAULT, `exec --shell-grants without the device: ${shell.stderr}`);

  const rules = await fnox(['proxy', 'rules', '--json']);
  assert.equal(rules.status, 0, `proxy rules --json: ${rules.stderr}`);
  const parsed = JSON.parse(rules.stdout);
  assert.equal(parsed.egress, 'strict');
  assert.deepEqual(
    parsed.rules.map((r) => [r.secret, r.domain, r.env, r.header]),
    [['GH', 'api.github.com', 'GITHUB_TOKEN', 'authorization']],
  );
  const proxied = await fnox(['proxy', 'run', '--', 'printenv', 'GITHUB_TOKEN']);
  assert.equal(proxied.status, 0, `proxy run: ${proxied.stderr}`);
  assert.equal(proxied.stdout.trim(), 'seven_ph_gh_0001');
  const scrubbed = await fnox(['proxy', 'run', '--', 'printenv', 'GH']);
  assert.notEqual(scrubbed.status, 0, 'the secret name itself must be scrubbed in proxy run');

  // homescoop#401: providers the WASI build compiles out keep their
  // env_dependencies(), so proxy run removes a configured provider's
  // credentials from the child as upstream does. The FNOX_* names and
  // VAULT_NAMESPACE are only in those lists, not in proxy's fixed one.
  await write(
    'home/scrub/fnox.toml',
    [
      '[providers.seven]', 'type = "sealed"', '',
      '[providers.op]', 'type = "1password"', '',
      '[providers.bw]', 'type = "bitwarden"', '',
      '[providers.vault]', 'type = "vault"', 'address = "https://vault.example"', '',
      '[providers.inf]', 'type = "infisical"', '',
      '[secrets]', 'GH = { provider = "seven", value = "seven_ph_gh_0001" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', 'env = "GITHUB_TOKEN"', '',
    ].join('\n'),
  );
  const creds = {
    OP_SERVICE_ACCOUNT_TOKEN: 'ops_ambient',
    FNOX_OP_SERVICE_ACCOUNT_TOKEN: 'fnox_ops_ambient',
    BW_SESSION: 'bw_ambient',
    FNOX_BW_SESSION: 'fnox_bw_ambient',
    VAULT_TOKEN: 'vault_ambient',
    FNOX_VAULT_NAMESPACE: 'fnox_ns_ambient',
    INFISICAL_CLIENT_SECRET: 'inf_secret_ambient',
    FNOX_INFISICAL_TOKEN: 'fnox_inf_ambient',
  };
  const scrub = await run(['fnox', 'proxy', 'run', '--', 'printenv'], { cwd: '/home/scrub', env: { ...env, ...creds } });
  assert.equal(scrub.status, 0, `proxy run with provider credentials: ${scrub.stderr}`);
  assert.match(scrub.stdout, /^GITHUB_TOKEN=seven_ph_gh_0001$/m);
  for (const name of Object.keys(creds)) {
    assert.doesNotMatch(scrub.stdout, new RegExp(`^${name}=`, 'm'), `proxy run handed ${name} to the child (homescoop#401)`);
  }

  await write('home/v140/.env', 'FROMFILE=from-the-file\n');
  await write('home/v140/conf/secrets.json', '{"FROMJSON": "from-the-json-file"}\n');
  await write('home/v140/sub/dir/.keep', '');
  await write(
    'home/v140/fnox.toml',
    [
      '[providers.k8s]', 'type = "kubernetes"', '',
      '[providers.lua]', 'type = "lua"', 'plugin = "my-plugin"', '',
      '[providers.envfile]', 'type = "plain"', 'file = "/home/v140/.env"', 'format = "env"', '',
      '[providers.jsonfile]', 'type = "plain"', 'file = "conf/secrets.json"', 'format = "json"', '',
      '[secrets]',
      'K8S = { provider = "k8s", value = "app-secret" }',
      'LUA = { provider = "lua", value = "app-secret" }',
      'FROMFILE = { provider = "envfile", value = "FROMFILE" }',
      'FROMJSON = { provider = "jsonfile", value = "FROMJSON" }', '',
    ].join('\n'),
  );
  const fromFile = await run(['fnox', 'get', 'FROMFILE'], { cwd: '/home/v140', env });
  assert.equal(fromFile.status, 0, `1.40.0 plain provider with a file: ${fromFile.stderr}`);
  assert.equal(fromFile.stdout.trim(), 'from-the-file', `1.40.0 plain provider reads the value from its file: ${fromFile.stdout}`);
  for (const cwd of ['/home/v140', '/home/v140/sub/dir']) {
    const rel = await run(['fnox', 'get', 'FROMJSON'], { cwd, env: { ...env, PWD: cwd } });
    assert.equal(rel.status, 0, `1.40.0 plain provider with a relative json file, from ${cwd}: ${rel.stderr}`);
    assert.equal(rel.stdout.trim(), 'from-the-json-file', `1.40.0 a relative plain file is read from the config's directory, not the cwd (${cwd}): ${rel.stdout}`);
  }
  for (const [key, type] of [['K8S', 'kubernetes'], ['LUA', 'lua']]) {
    const r = await run(['fnox', 'get', key], { cwd: '/home/v140', env });
    assert.notEqual(r.status, 0, `1.40.0 ${type} provider must fail in the WASI build`);
    assert.notEqual(r.status, 134, `1.40.0 ${type} provider trapped: ${r.stderr}`);
    assert.ok(flat(r.stderr).includes(`provider type '${type}' is not available in the WASI build of fnox`), `1.40.0 ${type} provider: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /panicked|wasm trap/);
  }
  const pluginCmd = await run(['fnox', 'plugin', 'list'], { cwd: '/home/v140', env });
  assert.notEqual(pluginCmd.status, 0, 'fnox plugin is not built on WASI');
  assert.notEqual(pluginCmd.status, 134, `fnox plugin trapped: ${pluginCmd.stderr}`);
  await write(
    'home/v140scrub/fnox.toml',
    [
      '[providers.seven]', 'type = "sealed"', '',
      '[providers.k8s]', 'type = "kubernetes"', '',
      '[providers.lua]', 'type = "lua"', 'plugin = "my-plugin"', '',
      '[providers.azsm]', 'type = "azure-sm"', 'vault_url = "https://example.vault.azure.net"', '',
      '[secrets]', 'GH = { provider = "seven", value = "seven_ph_gh_0001" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', 'env = "GITHUB_TOKEN"', '',
    ].join('\n'),
  );
  const k8sCreds = {
    FNOX_K8S_CONTEXT: 'k8s_context_ambient',
    KUBECONFIG: '/home/v140scrub/kubeconfig',
    AZURE_TENANT_ID: 'az_tenant_ambient',
    AZURE_CLIENT_ID: 'az_client_ambient',
    AZURE_CLIENT_SECRET: 'az_secret_ambient',
  };
  const scrub140 = await run(['fnox', 'proxy', 'run', '--', 'printenv'], { cwd: '/home/v140scrub', env: { ...env, ...k8sCreds } });
  assert.equal(scrub140.status, 0, `1.40.0 proxy run with kubernetes, lua and azure-sm providers: ${scrub140.stderr}`);
  assert.match(scrub140.stdout, /^GITHUB_TOKEN=seven_ph_gh_0001$/m);
  for (const name of Object.keys(k8sCreds)) {
    assert.doesNotMatch(scrub140.stdout, new RegExp(`^${name}=`, 'm'), `proxy run handed a configured provider's ${name} to the child (homescoop#401)`);
  }

  await write('home/v141gp/fnox.toml', '[providers.gp]\ntype = "gopass"\nmount = "company"\n\n[secrets]\nGP = { provider = "gp", value = "apps/db" }\n');
  const gp = await run(['fnox', 'get', 'GP'], { cwd: '/home/v141gp', env });
  assert.notEqual(gp.status, 0, '1.41.0 gopass provider must fail in the WASI build');
  assert.notEqual(gp.status, 134, `1.41.0 gopass provider trapped: ${gp.stderr}`);
  assert.ok(flat(gp.stderr).includes("provider type 'gopass' is not available in the WASI build of fnox"), `1.41.0 gopass provider: ${gp.stderr}`);
  assert.doesNotMatch(gp.stderr, /panicked|wasm trap/);
  await write('home/v141/conf/default.json', '{"TOKEN": "token-for-default"}\n');
  await write('home/v141/conf/staging.json', '{"TOKEN": "token-for-staging"}\n');
  await write(
    'home/v141/fnox.toml',
    [
      '[providers.tplfile]', 'type = "plain"', 'file = "conf/{{ fnox.profile }}.json"', 'format = "json"', '',
      '[secrets]',
      'STAGE = { default = "{{ fnox.profile }}" }',
      'RAW = { default = "{% raw %}{{ literal }}{% endraw %}" }',
      'BAD = { default = "{{ nope }}" }',
      'TPLTOKEN = { provider = "tplfile", value = "TOKEN" }', '',
      '[profiles.staging]', '',
    ].join('\n'),
  );
  const v141 = (args) => run(['fnox', ...args], { cwd: '/home/v141', env: { ...env, PWD: '/home/v141' } });
  for (const [args, want] of [
    [['get', 'STAGE'], 'default'],
    [['-P', 'staging', 'get', 'STAGE'], 'staging'],
    [['get', 'RAW'], '{{ literal }}'],
    [['get', 'TPLTOKEN'], 'token-for-default'],
    [['-P', 'staging', 'get', 'TPLTOKEN'], 'token-for-staging'],
  ]) {
    const r = await v141(args);
    assert.equal(r.status, 0, `1.41.0 template, fnox ${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), want, `1.41.0 template, fnox ${args.join(' ')}: ${r.stdout}`);
  }
  const bad = await v141(['get', 'BAD']);
  assert.notEqual(bad.status, 0, '1.41.0 a default with an undefined template variable must fail');
  assert.notEqual(bad.status, 134, `1.41.0 a bad template trapped: ${bad.stderr}`);
  assert.ok(flat(bad.stderr).includes("default of secret 'BAD'"), `1.41.0 a bad template names the field: ${bad.stderr}`);
  assert.doesNotMatch(bad.stderr, /panicked|wasm trap/);
  await write('home/v141exec/conf/staging.json', '{"TOKEN": "token-for-staging"}\n');
  await write(
    'home/v141exec/fnox.toml',
    [
      '[providers.tplfile]', 'type = "plain"', 'file = "conf/{{ fnox.profile }}.json"', 'format = "json"', '',
      '[secrets]',
      'STAGE = { default = "{{ fnox.profile }}" }',
      'TPLTOKEN = { provider = "tplfile", value = "TOKEN" }', '',
      '[profiles.staging]', '',
    ].join('\n'),
  );
  const execTpl = await run(['fnox', '-P', 'staging', 'exec', '--', 'printenv', 'STAGE', 'TPLTOKEN'], { cwd: '/home/v141exec', env: { ...env, PWD: '/home/v141exec' } });
  assert.equal(execTpl.status, 0, `1.41.0 exec with templated secrets: ${execTpl.stderr}`);
  assert.equal(execTpl.stdout, 'staging\ntoken-for-staging\n', `1.41.0 exec hands the rendered templates to the command: ${execTpl.stdout}`);
  assert.doesNotMatch(execTpl.stderr, /panicked|wasm trap/);
  await write(
    'home/v141unused/fnox.toml',
    [
      '[providers.k8s]', 'type = "kubernetes"', '',
      '[secrets]',
      'LVL = { default = "debug" }',
      'UNUSED = { provider = "k8s", value = "app-secret", env = false }', '',
    ].join('\n'),
  );
  const unusedEnv = { ...env, PWD: '/home/v141unused', UNUSED: 'unused_ambient' };
  const execUsed = await run(['fnox', 'exec', '--if-missing', 'error', '--', 'printenv', 'LVL'], { cwd: '/home/v141unused', env: unusedEnv });
  assert.equal(execUsed.status, 0, `1.41.0 exec resolves only what it injects, not an unused env = false secret: ${execUsed.stderr}`);
  assert.equal(execUsed.stdout, 'debug\n', `1.41.0 exec with an unused env = false secret: ${execUsed.stdout}`);
  assert.doesNotMatch(execUsed.stderr, /panicked|wasm trap/);
  const execUnused = await run(['fnox', 'exec', '--', 'printenv', 'UNUSED'], { cwd: '/home/v141unused', env: unusedEnv });
  assert.notEqual(execUnused.status, 0, `1.41.0 exec still removes an env = false secret's name from the command's environment: ${execUnused.stdout}`);
  assert.doesNotMatch(execUnused.stdout, /unused_ambient/);
  await write(
    'home/v141scrub/fnox.toml',
    [
      '[providers.seven]', 'type = "sealed"', '',
      '[providers.gp]', 'type = "gopass"', '',
      '[secrets]', 'GH = { provider = "seven", value = "seven_ph_gh_0001" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', 'env = "GITHUB_TOKEN"', '',
    ].join('\n'),
  );
  const gopassCreds = {
    GNUPGHOME: '/home/v141scrub/gnupg',
    GOPASS_HOMEDIR: '/home/v141scrub/gopass',
    GOPASS_CONFIG_NOWRAP: 'gopass_nowrap_ambient',
  };
  const scrub141 = await run(['fnox', 'proxy', 'run', '--', 'printenv'], { cwd: '/home/v141scrub', env: { ...env, ...gopassCreds } });
  assert.equal(scrub141.status, 0, `1.41.0 proxy run with a gopass provider: ${scrub141.stderr}`);
  assert.match(scrub141.stdout, /^GITHUB_TOKEN=seven_ph_gh_0001$/m);
  for (const name of Object.keys(gopassCreds)) {
    assert.doesNotMatch(scrub141.stdout, new RegExp(`^${name}=`, 'm'), `proxy run handed a configured gopass provider's ${name} to the child (homescoop#401)`);
  }

  await write(
    'home/v142exp/fnox.toml',
    [
      '[providers.k8s]', 'type = "kubernetes"', '',
      '[secrets]',
      'GH = { provider = "seven", value = "seven_ph_gh_0142" }',
      'LVL = { default = "debug" }',
      'HOST = { default = "db.internal" }',
      'URL = { default = "postgres://${HOST}/app" }',
      'HIDDEN = { default = "hidden-value", env = false }',
      'GF = { provider = "seven", value = "seven_ph_gf_0142", as_file = true }',
      'UNUSED = { provider = "k8s", value = "app-secret" }', '',
    ].join('\n'),
  );
  const v142 = (args) => run(['fnox', ...args], { cwd: '/home/v142exp', env: { ...env, PWD: '/home/v142exp' } });
  const lines = (s) => s.split('\n').filter(Boolean);
  const expAll = await v142(['export', '--if-missing', 'error']);
  assert.notEqual(expAll.status, 0, `1.42.0 export without keys still resolves the unresolvable UNUSED: ${expAll.stdout}`);
  assert.notEqual(expAll.status, 134, `1.42.0 export without keys trapped: ${expAll.stderr}`);
  const expOne = await v142(['export', '--if-missing', 'error', 'LVL']);
  assert.equal(expOne.status, 0, `1.42.0 export of a named key resolves only that key, not UNUSED: ${expOne.stderr}`);
  assert.deepEqual(lines(expOne.stdout), ['LVL=debug'], `1.42.0 export LVL prints only LVL: ${expOne.stdout}`);
  assert.doesNotMatch(expOne.stderr, /panicked|wasm trap/);
  const expJson = await v142(['export', '--if-missing', 'error', '--format', 'json', 'URL', 'GH']);
  assert.equal(expJson.status, 0, `1.42.0 export --format json URL GH: ${expJson.stderr}`);
  const expJsonSecrets = expJson.status === 0 ? JSON.parse(expJson.stdout).secrets : null;
  assert.deepEqual(expJsonSecrets, { URL: 'postgres://db.internal/app', GH: 'seven_ph_gh_0142' }, `1.42.0 export of named keys: the interpolated HOST is resolved but not exported, the sealed GH is its placeholder: ${expJson.stdout}`);
  const expHidden = await v142(['export', '--if-missing', 'error', 'HIDDEN']);
  assert.equal(expHidden.status, 0, `1.42.0 export of a named env = false key: ${expHidden.stderr}`);
  assert.deepEqual(lines(expHidden.stdout), ['HIDDEN=hidden-value'], `1.42.0 a named env = false secret is exported: ${expHidden.stdout}`);
  const expFileNamed = await v142(['export', '--if-missing', 'error', 'GF']);
  assert.equal(expFileNamed.status, 0, `1.42.0 export of a named sealed as_file key: ${expFileNamed.stderr}`);
  assert.deepEqual(lines(expFileNamed.stdout), ['GF=seven_ph_gf_0142'], `1.42.0 a named sealed as_file secret exports only its placeholder: ${expFileNamed.stdout}`);
  const expUnknown = await v142(['export', 'LVX']);
  assert.notEqual(expUnknown.status, 0, `1.42.0 export of an unknown key must fail: ${expUnknown.stdout}`);
  assert.notEqual(expUnknown.status, 134, `1.42.0 export of an unknown key trapped: ${expUnknown.stderr}`);
  assert.ok(flat(expUnknown.stderr).includes("Did you mean 'LVL'?"), `1.42.0 export of an unknown key suggests LVL: ${expUnknown.stderr}`);
  assert.equal(expUnknown.stdout, '', `1.42.0 export of an unknown key prints nothing: ${expUnknown.stdout}`);

  await write(
    'home/v142lease/fnox.toml',
    [
      '[secrets]', 'LVL = { default = "debug" }', '',
      '[leases.az]', 'type = "azure-token"', 'scope = "https://ai.azure.com/.default"', 'env_var = "AI_ACCESS_TOKEN"',
      'auth = "managed-identity"', 'managed_identity_client_id = "00000000-0000-0000-0000-000000000000"', '',
    ].join('\n'),
  );
  for (const args of [['exec', '--', 'printenv', 'LVL'], ['get', 'AI_ACCESS_TOKEN']]) {
    const r = await run(['fnox', ...args], { cwd: '/home/v142lease', env: { ...env, PWD: '/home/v142lease' } });
    assert.notEqual(r.status, 0, `1.42.0 azure-token lease with managed identity, fnox ${args.join(' ')}, must fail in the WASI build: ${r.stdout}`);
    assert.notEqual(r.status, 134, `1.42.0 azure-token managed identity trapped, fnox ${args.join(' ')}: ${r.stderr}`);
    assert.ok(flat(r.stderr).includes('leases are not available in the WASI build of fnox'), `1.42.0 azure-token managed identity, fnox ${args.join(' ')}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /panicked|wasm trap/);
    assert.equal(r.stdout, '', `1.42.0 azure-token managed identity, fnox ${args.join(' ')}, prints nothing: ${r.stdout}`);
  }
  const syncLocal = await fnox(['sync', '--local-file']);
  assert.notEqual(syncLocal.status, 0, 'sync --local-file');
  assert.ok(flat(syncLocal.stderr).includes(REFUSED), `1.42.0 sync --local-file: ${syncLocal.stderr}`);

  await write('home/plain/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nLOG_LEVEL = { provider = "plain", value = "debug" }\n');
  const plain = await run(['fnox', 'exec', '--', 'printenv', 'LOG_LEVEL'], { cwd: '/home/plain', env });
  assert.equal(plain.status, 0, `plain exec: ${plain.stderr}`);
  assert.equal(plain.stdout.trim(), 'debug');
  assert.match(plain.stderr, /LOG_LEVEL passed as plain values/);
  const edit = await run(['fnox', 'edit'], { cwd: '/home/plain', env: { ...env, EDITOR: 'true' } });
  assert.notEqual(edit.status, 134, `fnox edit trapped: ${edit.stderr}`);
  assert.notEqual(edit.status, 0, 'fnox edit must fail');
  assert.ok(flat(edit.stderr).includes('fnox edit is not available in seven: use fnox set'), `fnox edit: ${edit.stderr}`);
  assert.doesNotMatch(edit.stderr, /panicked|wasm trap/);
  const filesCmd = await run(['fnox', 'files'], { cwd: '/home/plain', env });
  assert.notEqual(filesCmd.status, 134, `fnox files trapped: ${filesCmd.stderr}`);
  assert.notEqual(filesCmd.status, 0, 'fnox files must fail');
  assert.ok(flat(filesCmd.stderr).includes('fnox files is not available in seven: use fnox set'), `fnox files: ${filesCmd.stderr}`);
  assert.doesNotMatch(filesCmd.stderr, /panicked|wasm trap/);
  const setFile = await run(['fnox', 'set', '--file', '/home/plain/secret.txt'], { cwd: '/home/plain', env });
  assert.notEqual(setFile.status, 134, `fnox set --file trapped: ${setFile.stderr}`);
  assert.notEqual(setFile.status, 0, 'fnox set --file must fail');
  assert.ok(flat(setFile.stderr).includes('fnox set --file is not available in seven: use fnox set'), `fnox set --file: ${setFile.stderr}`);
  assert.doesNotMatch(setFile.stderr, /panicked|wasm trap/);
  const getByFile = await run(['fnox', 'get', '--file', '/home/plain/secret.txt'], { cwd: '/home/plain', env });
  assert.notEqual(getByFile.status, 134, `fnox get --file trapped: ${getByFile.stderr}`);
  assert.notEqual(getByFile.status, 0, 'fnox get --file must fail');
  assert.ok(flat(getByFile.stderr).includes('fnox get --file is not available in seven: use fnox get'), `fnox get --file: ${getByFile.stderr}`);
  assert.doesNotMatch(getByFile.stderr, /panicked|wasm trap/);
  const pushCmd = await run(['fnox', 'push'], { cwd: '/home/plain', env });
  assert.notEqual(pushCmd.status, 134, `fnox push trapped: ${pushCmd.stderr}`);
  assert.notEqual(pushCmd.status, 0, 'fnox push must fail');
  assert.match(flat(pushCmd.stderr), /unrecognized subcommand|unexpected argument|no such subcommand|invalid subcommand/i, `fnox push compiled out: ${pushCmd.stderr}`);
  assert.doesNotMatch(pushCmd.stderr, /panicked|wasm trap/);
  await write(
    'home/v147targets/fnox.toml',
    [
      '[providers.plain]',
      'type = "plain"',
      '',
      '[targets.gh-prod]',
      'type = "github-actions"',
      'repo = "acme/api"',
      'environment = "production"',
      '',
      '[secrets]',
      'LVL = { provider = "plain", value = "from-targets-toml", push = ["gh-prod"] }',
      '',
    ].join('\n'),
  );
  const targetsGet = await run(['fnox', 'get', 'LVL'], { cwd: '/home/v147targets', env });
  assert.equal(targetsGet.status, 0, `1.47.0 [targets] get: ${targetsGet.stderr}`);
  assert.equal(targetsGet.stdout.trim(), 'from-targets-toml', `1.47.0 [targets] get value: ${targetsGet.stdout}`);
  assert.doesNotMatch(targetsGet.stderr, /unknown field `targets`|invalid_toml|panicked|wasm trap/);
  const targetsExec = await run(['fnox', 'exec', '--', 'printenv', 'LVL'], { cwd: '/home/v147targets', env });
  assert.equal(targetsExec.status, 0, `1.47.0 [targets] exec: ${targetsExec.stderr}`);
  assert.equal(targetsExec.stdout.trim(), 'from-targets-toml', `1.47.0 [targets] exec value: ${targetsExec.stdout}`);
  assert.doesNotMatch(targetsExec.stderr, /unknown field `targets`|invalid_toml|panicked|wasm trap/);
  await write(
    'home/v148url/fnox.toml',
    [
      '[providers.plain]',
      'type = "plain"',
      '',
      '[secrets]',
      'LVL = { provider = "plain", value = "from-url-toml", url = "https://a.io/t" }',
      '',
    ].join('\n'),
  );
  const urlGet = await run(['fnox', 'get', 'LVL'], { cwd: '/home/v148url', env });
  assert.equal(urlGet.status, 0, `1.48.0 secret url get: ${urlGet.stderr}`);
  assert.equal(urlGet.stdout.trim(), 'from-url-toml', `1.48.0 secret url get value: ${urlGet.stdout}`);
  assert.doesNotMatch(urlGet.stderr, /unknown field `url`|invalid_toml|panicked|wasm trap/);
  const urlList = await run(['fnox', 'list'], { cwd: '/home/v148url', env });
  assert.equal(urlList.status, 0, `1.48.0 list with a secret url: ${urlList.stderr}`);
  assert.ok(urlList.stdout.includes('https://a.io/t'), `1.48.0 list shows the secret's url: ${urlList.stdout}`);
  const urlOpen = await run(['fnox', 'set', 'LVL', '--open'], { cwd: '/home/v148url', env, stdin: '' });
  assert.notEqual(urlOpen.status, 0, `1.48.0 set --open must fail in seven: ${urlOpen.stdout}`);
  assert.notEqual(urlOpen.status, 134, `1.48.0 set --open trapped: ${urlOpen.stderr}`);
  assert.ok(flat(urlOpen.stderr).includes('fnox set --open is not available in seven: open the url yourself, then run fnox set'), `1.48.0 set --open refusal: ${urlOpen.stderr}`);
  assert.doesNotMatch(urlOpen.stderr, /panicked|wasm trap/);
  assert.ok((await read('home/v148url/fnox.toml')).includes('value = "from-url-toml"'), '1.48.0 set --open left the secret in place');
  const urlSet = await run(['fnox', 'set', 'LVL', '--url', 'https://a.io/n'], { cwd: '/home/v148url', env, stdin: '' });
  assert.equal(urlSet.status, 0, `1.48.0 set --url records the url: ${urlSet.stderr}`);
  assert.doesNotMatch(urlSet.stderr, /panicked|wasm trap/);
  const urlToml = await read('home/v148url/fnox.toml');
  assert.ok(urlToml.includes('https://a.io/n'), `1.48.0 set --url writes the new url: ${urlToml}`);
  assert.ok(urlToml.includes('from-url-toml'), `1.48.0 set --url keeps the value: ${urlToml}`);
  await write(
    'home/v150/fnox.toml',
    [
      '[providers.plain]',
      'type = "plain"',
      'cache_ttl = "5m"',
      'max_cache_ttl = "1h"',
      '',
      '[daemon]',
      'cache_ttl = "30m"',
      'max_cache_ttl = "8h"',
      '',
      '[secrets]',
      'LVL = { provider = "plain", value = "from-v150-toml", sensitive = false, cache_ttl = "1m", max_cache_ttl = "2m" }',
      'GH = { provider = "plain", value = "v150-token" }',
      '',
      '[proxy]',
      'max_body_bytes = 1048576',
      '[[proxy.rules]]',
      'secret = "GH"',
      'domain = "api.github.com"',
      'header = "authorization"',
      '',
    ].join('\n'),
  );
  await write('home/v150/sub/.keep', '');
  const v150Get = await run(['fnox', 'get', 'LVL'], { cwd: '/home/v150', env });
  assert.equal(v150Get.status, 0, `1.49.0 sensitive and cache ttls get: ${v150Get.stderr}`);
  assert.equal(v150Get.stdout.trim(), 'from-v150-toml', `1.49.0 sensitive and cache ttls get value: ${v150Get.stdout}`);
  assert.doesNotMatch(v150Get.stderr, /unknown field|invalid_toml|panicked|wasm trap/);
  const v150Exec = await run(['fnox', 'exec', '--', 'printenv', 'LVL'], { cwd: '/home/v150', env });
  assert.equal(v150Exec.status, 0, `1.49.0 sensitive and cache ttls exec: ${v150Exec.stderr}`);
  assert.equal(v150Exec.stdout.trim(), 'from-v150-toml', `1.49.0 sensitive and cache ttls exec value: ${v150Exec.stdout}`);
  const v150Mask = await run(['fnox', 'ci-redact'], { cwd: '/home/v150', env: { ...env, CI: 'true', GITHUB_ACTIONS: 'true' } });
  assert.equal(v150Mask.status, 0, `1.49.0 ci-redact: ${v150Mask.stderr}`);
  assert.match(v150Mask.stdout, /^::add-mask::v150-token$/m, `1.49.0 ci-redact masks a sensitive value: ${v150Mask.stdout}`);
  assert.ok(!v150Mask.stdout.includes('from-v150-toml'), `1.49.0 ci-redact leaves a sensitive = false value readable: ${v150Mask.stdout}`);
  const v150Rules = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v150', env });
  assert.equal(v150Rules.status, 0, `1.49.0 proxy max_body_bytes: ${v150Rules.stderr}`);
  assert.equal(JSON.parse(v150Rules.stdout).max_body_bytes, 1048576, `1.49.0 rules --json keeps max_body_bytes: ${v150Rules.stdout}`);
  const walked = await run(['fnox', 'set', '--walk-up', 'WALKED', '--provider', 'plain'], { cwd: '/home/v150/sub', env, stdin: 'walked-value\n' });
  assert.equal(walked.status, 0, `1.49.0 set --walk-up: ${walked.stderr}`);
  const viaEnv = await run(['fnox', 'set', 'VIA_ENV', '--provider', 'plain'], { cwd: '/home/v150/sub', env: { ...env, FNOX_WALK_UP: '1' }, stdin: 'via-env-value\n' });
  assert.equal(viaEnv.status, 0, `1.49.0 FNOX_WALK_UP=1 set: ${viaEnv.stderr}`);
  const walkedToml = await read('home/v150/fnox.toml');
  assert.ok(walkedToml.includes('WALKED') && walkedToml.includes('walked-value'), `1.49.0 set --walk-up writes the parent's fnox.toml: ${walkedToml}`);
  assert.ok(walkedToml.includes('VIA_ENV'), `1.49.0 FNOX_WALK_UP=1 writes the parent's fnox.toml: ${walkedToml}`);
  const walkedSub = await run(['ls', '-a', '/home/v150/sub'], { cwd: '/', env });
  assert.doesNotMatch(walkedSub.stdout, /fnox\.toml/, `1.49.0 set --walk-up created no fnox.toml in the subdirectory: ${walkedSub.stdout}`);
  await write(
    'home/v150zero/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]', 'GH = { provider = "plain", value = "token" }', '',
      '[proxy]', 'max_body_bytes = 0',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', '',
    ].join('\n'),
  );
  const zeroBody = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v150zero', env });
  assert.notEqual(zeroBody.status, 0, '1.49.0 max_body_bytes = 0 must fail');
  assert.notEqual(zeroBody.status, 134, `1.49.0 max_body_bytes = 0 trapped: ${zeroBody.stderr}`);
  assert.ok(flat(zeroBody.stderr).includes('proxy: max_body_bytes must be greater than zero'), `1.49.0 max_body_bytes = 0 refused: ${zeroBody.stderr}`);
  await write(
    'home/v150reserved/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]', 'GH = { provider = "plain", value = "token" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', 'env = "FNOX_PROXY_MCP_WALK_UP"', '',
    ].join('\n'),
  );
  const reserved = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v150reserved', env });
  assert.notEqual(reserved.status, 0, '1.49.0 a rule on FNOX_PROXY_MCP_WALK_UP must fail');
  assert.notEqual(reserved.status, 134, `1.49.0 reserved env trapped: ${reserved.stderr}`);
  assert.ok(
    flat(reserved.stderr).includes("rule for 'GH' can't use the environment variable 'FNOX_PROXY_MCP_WALK_UP', which fnox reserves"),
    `1.49.0 reserved FNOX_PROXY_MCP_WALK_UP refused: ${reserved.stderr}`,
  );
  await write(
    'home/v150check/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]',
      'LVL = { provider = "plain", value = "x" }',
      'GONE = { provider = "nope", value = "y", if_missing = "warn" }', '',
    ].join('\n'),
  );
  const lenient = await run(['fnox', 'check'], { cwd: '/home/v150check', env });
  assert.equal(lenient.status, 0, `1.50.0 check passes with a warning: ${lenient.stdout}${lenient.stderr}`);
  assert.match(flat(lenient.stdout + lenient.stderr), /Secret 'GONE' references unknown provider 'nope'/);
  const strict = await run(['fnox', 'check', '--strict'], { cwd: '/home/v150check', env });
  assert.equal(strict.status, 1, `1.50.0 check --strict fails on the warning: ${strict.stdout}${strict.stderr}`);
  assert.match(flat(strict.stdout + strict.stderr), /Secret 'GONE' references unknown provider 'nope'/);
  assert.doesNotMatch(strict.stderr, /unexpected argument|panicked|wasm trap/);
  const plainText = (s) => flat(s.replace(/\x1b\[[0-9;]*m/g, ''));
  const v151Help = await fnox(['--help']);
  for (const cmd of ['rename', 'git-credential']) {
    assert.match(v151Help.stdout, new RegExp(`\\n  ${cmd} `), `1.51.0 --help lists ${cmd}: ${v151Help.stdout}`);
  }
  await write(
    'home/v151ps/fnox.toml',
    [
      '[providers.seven]', 'type = "sealed"', '',
      '[providers.ps]', 'type = "passage"', '',
      '[providers.az]', 'type = "azure-sm"', 'vault_url = "https://example.vault.azure.net"', 'tenant_id = "00000000-0000-0000-0000-000000000151"', '',
      '[secrets]',
      'PS = { provider = "ps", value = "apps/db" }',
      'AZ = { provider = "az", value = "db" }',
      'GH = { provider = "seven", value = "seven_ph_gh_0151" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', 'env = "GITHUB_TOKEN"', '',
    ].join('\n'),
  );
  for (const [key, type] of [['PS', 'passage'], ['AZ', 'azure-sm']]) {
    const r = await run(['fnox', 'get', key], { cwd: '/home/v151ps', env });
    assert.notEqual(r.status, 0, `1.51.0 ${type} provider must fail in the WASI build: ${r.stdout}`);
    assert.notEqual(r.status, 134, `1.51.0 ${type} provider trapped: ${r.stderr}`);
    assert.ok(flat(r.stderr).includes(`provider type '${type}' is not available in the WASI build of fnox`), `1.51.0 ${type} provider: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /unknown field|unknown variant|panicked|wasm trap/);
    assert.equal(r.stdout, '', `1.51.0 ${type} provider prints nothing: ${r.stdout}`);
  }
  const passageCreds = {
    PASSAGE_DIR: '/home/v151ps/store',
    FNOX_PASSAGE_DIR: '/home/v151ps/fnox-store',
    PASSAGE_IDENTITIES_FILE: '/home/v151ps/identities',
    FNOX_PASSAGE_IDENTITIES_FILE: '/home/v151ps/fnox-identities',
  };
  const scrub151 = await run(['fnox', 'proxy', 'run', '--', 'printenv'], { cwd: '/home/v151ps', env: { ...env, ...passageCreds } });
  assert.equal(scrub151.status, 0, `1.51.0 proxy run with a passage provider: ${scrub151.stderr}`);
  assert.match(scrub151.stdout, /^GITHUB_TOKEN=seven_ph_gh_0151$/m);
  for (const name of Object.keys(passageCreds)) {
    assert.doesNotMatch(scrub151.stdout, new RegExp(`^${name}=`, 'm'), `1.51.0 proxy run handed a configured passage provider's ${name} to the child (homescoop#401)`);
  }
  await write(
    'home/v151git/fnox.toml',
    ['[leases.gl]', 'type = "gitlab"', 'url = "https://gitlab.example.com"', 'project = "group/app"', ''].join('\n'),
  );
  const gitRequest = 'protocol=https\nhost=gitlab.example.com\npath=group/app.git\n\n';
  const gitGlobal = await run(['fnox', 'git-credential', 'get'], { cwd: '/home/v151git', env, stdin: gitRequest });
  assert.equal(gitGlobal.status, 0, `1.51.0 git-credential get with no lease backend in the global config: ${gitGlobal.stderr}`);
  assert.equal(gitGlobal.stdout, '', `1.51.0 git-credential get ignores the repository's fnox.toml: ${gitGlobal.stdout}`);
  const gitLease = await run(['fnox', '-c', '/home/v151git/fnox.toml', 'git-credential', 'get'], {
    cwd: '/home/v151git',
    env: { ...env, GITLAB_TOKEN: 'glpat-parent-ambient' },
    stdin: gitRequest,
  });
  assert.notEqual(gitLease.status, 0, `1.51.0 git-credential get from a gitlab lease must fail in the WASI build: ${gitLease.stdout}`);
  assert.notEqual(gitLease.status, 134, `1.51.0 git-credential get trapped: ${gitLease.stderr}`);
  assert.ok(flat(gitLease.stderr).includes('leases are not available in the WASI build of fnox'), `1.51.0 git-credential get from a lease: ${gitLease.stderr}`);
  assert.equal(gitLease.stdout, '', `1.51.0 git-credential get printed credentials: ${gitLease.stdout}`);
  assert.doesNotMatch(gitLease.stderr, /glpat-parent-ambient|panicked|wasm trap/);
  for (const op of ['store', 'erase']) {
    const r = await run(['fnox', '-c', '/home/v151git/fnox.toml', 'git-credential', op], {
      cwd: '/home/v151git',
      env,
      stdin: 'protocol=https\nhost=gitlab.example.com\nusername=u\npassword=p\n\n',
    });
    assert.equal(r.status, 0, `1.51.0 git-credential ${op}: ${r.stderr}`);
    assert.equal(r.stdout, '', `1.51.0 git-credential ${op} prints nothing: ${r.stdout}`);
  }
  await write(
    'home/v151mv/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]',
      'OLD_LVL = {  provider = "plain",   value = "from-rename" }',
      'GH = { provider = "seven", value = "seven_ph_gh_0151" }',
      'GHD = { value = "seven_ph_ghd_0151" }', '',
    ].join('\n'),
  );
  const mvDry = await run(['fnox', 'rename', 'OLD_LVL', 'NEW_LVL', '--dry-run'], { cwd: '/home/v151mv', env });
  assert.equal(mvDry.status, 0, `1.51.0 rename --dry-run: ${mvDry.stderr}`);
  assert.match(plainText(mvDry.stdout), /\[dry-run\] Would rename secret OLD_LVL to NEW_LVL/, `1.51.0 rename --dry-run: ${mvDry.stdout}`);
  assert.ok((await read('home/v151mv/fnox.toml')).includes('OLD_LVL'), '1.51.0 rename --dry-run left fnox.toml as it was');
  const mv = await run(['fnox', 'rename', 'OLD_LVL', 'NEW_LVL'], { cwd: '/home/v151mv', env });
  assert.equal(mv.status, 0, `1.51.0 rename of a plain secret: ${mv.stderr}`);
  const mvToml = await read('home/v151mv/fnox.toml');
  assert.ok(mvToml.includes('NEW_LVL = {  provider = "plain",   value = "from-rename" }'), `1.51.0 rename keeps the value and the formatting: ${mvToml}`);
  assert.ok(!mvToml.includes('OLD_LVL'), `1.51.0 rename drops the old name: ${mvToml}`);
  const mvGet = await run(['fnox', 'get', 'NEW_LVL'], { cwd: '/home/v151mv', env });
  assert.equal(mvGet.stdout.trim(), 'from-rename', `1.51.0 get of the renamed secret: ${mvGet.stderr}`);
  for (const key of ['GH', 'GHD']) {
    const r = await run(['fnox', 'rename', key, `${key}_NEW`], { cwd: '/home/v151mv', env });
    assert.notEqual(r.status, 0, `1.51.0 rename of the sealed ${key} must fail in seven: ${r.stdout}`);
    assert.notEqual(r.status, 134, `1.51.0 rename of a sealed secret trapped: ${r.stderr}`);
    assert.ok(flat(r.stderr).includes('not available in seven: a sealed record is named after its secret'), `1.51.0 rename of the sealed ${key}: ${r.stderr}`);
  }
  const mvSealedToml = await read('home/v151mv/fnox.toml');
  assert.ok(mvSealedToml.includes('GH = { provider = "seven", value = "seven_ph_gh_0151" }') && mvSealedToml.includes('GHD = { value = "seven_ph_ghd_0151" }'), `1.51.0 a refused rename leaves fnox.toml: ${mvSealedToml}`);
  assert.ok(!mvSealedToml.includes('_NEW'), `1.51.0 a refused rename wrote a new name: ${mvSealedToml}`);
  await write('home/v151src/secrets/lvl.txt', 'from-source-file\n');
  await write(
    'home/v151src/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[providers.team]', 'type = "age"', `recipients = ["${AGE_RECIPIENT}"]`, '',
      '[secrets]',
      'LVL = { provider = "plain", source = "secrets/lvl.txt" }', '',
    ].join('\n'),
  );
  await write('home/v151srcph/gh.ph', 'seven_ph_gh_0151\n');
  await write('home/v151srcph/fnox.toml', '[secrets]\nGH = { provider = "seven", source = "gh.ph" }\n');
  const src = (args, opts = {}) => run(['fnox', ...args], { cwd: '/home/v151src', env, ...opts });
  const srcGet = await src(['get', 'LVL']);
  assert.equal(srcGet.status, 0, `1.51.0 a secret with a source file: ${srcGet.stderr}`);
  assert.equal(srcGet.stdout.trim(), 'from-source-file', `1.51.0 get reads the value from the source file: ${srcGet.stdout}`);
  const srcSealed = await run(['fnox', 'get', 'GH'], { cwd: '/home/v151srcph', env });
  assert.equal(srcSealed.stdout.trim(), 'seven_ph_gh_0151', `1.51.0 a sealed secret's placeholder from its source file: ${srcSealed.stderr}`);
  const srcExec = await src(['exec', '--', 'printenv', 'LVL']);
  assert.equal(srcExec.status, 0, `1.51.0 exec with a source file: ${srcExec.stderr}`);
  assert.equal(srcExec.stdout.trim(), 'from-source-file', `1.51.0 exec hands the source file's value to the command: ${srcExec.stdout}`);
  const srcAge = await src(['set', 'TEAM2', '--provider', 'team', '--source', 'secrets/team2.age'], { stdin: 'team2-throwaway\n' });
  assert.equal(srcAge.status, 0, `1.51.0 set --source with age: ${srcAge.stderr}`);
  const team2 = await read('home/v151src/secrets/team2.age');
  assert.ok(team2.trim().length > 0 && !team2.includes('team2-throwaway'), `1.51.0 set --source writes the ciphertext to the source file: ${team2}`);
  const srcToml = await read('home/v151src/fnox.toml');
  assert.ok(srcToml.includes('source = "secrets/team2.age"') && !srcToml.includes('team2-throwaway'), `1.51.0 set --source keeps the value out of fnox.toml: ${srcToml}`);
  const srcPlain = await src(['set', 'PLAIN2', '--provider', 'plain', '--source', 'plain2.txt'], { stdin: 'plain2-throwaway\n' });
  assert.notEqual(srcPlain.status, 0, '1.51.0 set --source with plain must fail');
  assert.ok(flat(srcPlain.stderr).includes('--source needs an encryption provider such as age'), `1.51.0 set --source with plain: ${srcPlain.stderr}`);
  const srcAsk = await src(['set', 'GH2', '--ask', '--source', 'gh2.ph']);
  assert.notEqual(srcAsk.status, 0, '1.51.0 set --ask --source for a sealed secret must fail');
  assert.notEqual(srcAsk.status, 134, `1.51.0 set --ask --source trapped: ${srcAsk.stderr}`);
  assert.ok(flat(srcAsk.stderr).includes("--source needs an encryption provider such as age; 'seven' does not encrypt 'GH2'"), `1.51.0 set --source for a sealed secret: ${srcAsk.stderr}`);
  assert.doesNotMatch(flat(srcAsk.stderr), NO_ASK, `1.51.0 set --ask --source asked the vault first: ${srcAsk.stderr}`);
  assert.ok(!(await read('home/v151src/fnox.toml')).includes('GH2'), '1.51.0 a refused set --source left fnox.toml');
  await write('home/v151esc/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nESC = { provider = "plain", source = "../v151src/secrets/lvl.txt" }\n');
  const srcEsc = await run(['fnox', 'get', 'ESC'], { cwd: '/home/v151esc', env });
  assert.notEqual(srcEsc.status, 0, '1.51.0 a source outside the config directory must fail');
  assert.ok(flat(srcEsc.stderr).includes('it must be a relative path inside the config directory'), `1.51.0 a source outside the config directory: ${srcEsc.stderr}`);
  assert.ok(!srcEsc.stdout.includes('from-source-file'), `1.51.0 a source outside the config directory was read: ${srcEsc.stdout}`);
  await write('home/v151fmt/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nLVL = { value = "old-order", description = "kept first", provider = "plain" }\n');
  const fmt = await run(['fnox', 'set', 'LVL', '--provider', 'plain'], { cwd: '/home/v151fmt', env, stdin: 'new-order\n' });
  assert.equal(fmt.status, 0, `1.51.0 set on an existing secret: ${fmt.stderr}`);
  const fmtToml = await read('home/v151fmt/fnox.toml');
  assert.ok(fmtToml.includes('LVL = { value = "new-order", description = "kept first", provider = "plain" }'), `1.51.0 set keeps the field order: ${fmtToml}`);
  await write(
    'home/v151sb/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[daemon]', 'share_across_commands = true', 'socket_scope = "user"', '',
      '[secrets]', 'GH = { provider = "plain", value = "v151-token" }', '',
      '[proxy]', 'sandbox_backend = "landlock"',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', '',
    ].join('\n'),
  );
  const sbGet = await run(['fnox', 'get', 'GH'], { cwd: '/home/v151sb', env });
  assert.equal(sbGet.status, 0, `1.51.0 [daemon] share_across_commands, socket_scope and [proxy] sandbox_backend load: ${sbGet.stderr}`);
  assert.equal(sbGet.stdout.trim(), 'v151-token');
  const sbRules = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v151sb', env });
  assert.equal(sbRules.status, 0, `1.51.0 proxy rules --json with sandbox_backend: ${sbRules.stderr}`);
  const sbRun = await run(['fnox', 'proxy', 'run', '--sandbox-backend', 'landlock', '--', 'printenv', 'GH'], { cwd: '/home/v151sb', env });
  assert.notEqual(sbRun.status, 0, '1.51.0 proxy run --sandbox-backend must fail in seven');
  assert.notEqual(sbRun.status, 134, `1.51.0 proxy run --sandbox-backend trapped: ${sbRun.stderr}`);
  assert.ok(flat(sbRun.stderr).includes('proxy OS sandbox is not available in seven'), `1.51.0 proxy run --sandbox-backend: ${sbRun.stderr}`);
  assert.equal(sbRun.stdout, '', `1.51.0 proxy run --sandbox-backend ran the command: ${sbRun.stdout}`);
  const v152 = (dir, args, opts = {}) => run(['fnox', ...args], { cwd: `/home/${dir}`, env, ...opts });
  const help152 = await fnox(['--help']);
  assert.match(help152.stdout, /\n  forward /, `1.52.0 --help lists forward: ${help152.stdout}`);
  await write(
    'home/v152fwd/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[forward]', 'secrets = ["LVL", "REMOTE_ONLY"]', '',
      '[secrets]',
      'LVL = { provider = "plain", value = "local-152" }',
      'GH = { provider = "seven", value = "seven_ph_gh_0152" }', '',
    ].join('\n'),
  );
  const FWD = { ...env, FNOX_FORWARD_SOCK: '/tmp/fnox-forward-152.sock' };
  const fwdLocal = await v152('v152fwd', ['get', 'LVL']);
  assert.equal(fwdLocal.status, 0, `1.52.0 a config with [forward] loads: ${fwdLocal.stderr}`);
  assert.equal(fwdLocal.stdout.trim(), 'local-152', `1.52.0 without FNOX_FORWARD_SOCK the secret resolves here: ${fwdLocal.stdout}`);
  for (const name of ['LVL', 'REMOTE_ONLY']) {
    const fwdGet = await v152('v152fwd', ['get', name], { env: FWD });
    assert.notEqual(fwdGet.status, 0, `1.52.0 get ${name} through FNOX_FORWARD_SOCK must fail in seven`);
    assert.notEqual(fwdGet.status, 134, `1.52.0 get ${name} through FNOX_FORWARD_SOCK trapped: ${fwdGet.stderr}`);
    assert.ok(flat(fwdGet.stderr).includes('forwarding is only supported on Unix'), `1.52.0 get ${name} through FNOX_FORWARD_SOCK: ${fwdGet.stderr}`);
    assert.equal(fwdGet.stdout, '', `1.52.0 get ${name} through FNOX_FORWARD_SOCK printed ${fwdGet.stdout}`);
  }
  const fwdSealed = await v152('v152fwd', ['get', 'GH'], { env: FWD });
  assert.equal(fwdSealed.stdout.trim(), 'seven_ph_gh_0152', `1.52.0 a secret not in [forward] secrets keeps its placeholder: ${fwdSealed.stderr}`);
  for (const args of [['forward', 'serve'], ['forward', 'serve', '--socket', '/tmp/fnox-serve-152.sock']]) {
    const serve = await v152('v152fwd', args);
    assert.notEqual(serve.status, 0, `1.52.0 fnox ${args.join(' ')} must fail in seven`);
    assert.notEqual(serve.status, 134, `1.52.0 fnox ${args.join(' ')} trapped: ${serve.stderr}`);
    assert.ok(flat(serve.stderr).includes('fnox forward is only supported on Unix'), `1.52.0 fnox ${args.join(' ')}: ${serve.stderr}`);
    assert.equal(serve.stdout, '', `1.52.0 fnox ${args.join(' ')} printed ${serve.stdout}`);
  }
  assert.equal(await read('tmp/fnox-serve-152.sock'), null, '1.52.0 fnox forward serve left a socket');
  await write(
    'home/v152px/fnox.toml',
    [
      '[secrets]', 'GH = { provider = "seven", value = "seven_ph_gh_px152" }', '',
      '[[proxy.rules]]', 'secret = "GH"', 'domain = "api.github.com"', 'header = "authorization"', '',
    ].join('\n'),
  );
  const pxEnv = { ...FWD, KEEP_152: 'kept-152' };
  const pxSock = await v152('v152px', ['proxy', 'run', '--', 'printenv', 'FNOX_FORWARD_SOCK'], { env: pxEnv });
  assert.notEqual(pxSock.status, 0, `1.52.0 proxy run keeps FNOX_FORWARD_SOCK from the child: ${pxSock.stdout}`);
  assert.equal(pxSock.stdout, '', `1.52.0 proxy run handed the child FNOX_FORWARD_SOCK: ${pxSock.stdout}`);
  const pxKeep = await v152('v152px', ['proxy', 'run', '--', 'printenv', 'KEEP_152'], { env: pxEnv });
  assert.equal(pxKeep.stdout.trim(), 'kept-152', `1.52.0 proxy run passes other variables: ${pxKeep.stderr}`);
  await write('home/v152to/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nLVL = { provider = "plain", value = "timed-152" }\n');
  const toGet = await v152('v152to', ['get', 'LVL', '--timeout', '5s']);
  assert.equal(toGet.status, 0, `1.52.0 get --timeout: ${toGet.stderr}`);
  assert.equal(toGet.stdout.trim(), 'timed-152');
  const toExec = await v152('v152to', ['exec', '--timeout', '5s', '--', 'printenv', 'LVL']);
  assert.equal(toExec.status, 0, `1.52.0 exec --timeout: ${toExec.stderr}`);
  assert.equal(toExec.stdout.trim(), 'timed-152');
  const toExport = await v152('v152to', ['export', '--format', 'env'], { env: { ...env, FNOX_TIMEOUT: '5s' } });
  assert.match(toExport.stdout, /^LVL=timed-152$/m, `1.52.0 export under FNOX_TIMEOUT: ${toExport.stderr}`);
  const toBad = await v152('v152to', ['get', 'LVL', '--timeout', 'soon']);
  assert.notEqual(toBad.status, 0, '1.52.0 get --timeout soon must fail');
  assert.ok(flat(toBad.stderr).includes('--timeout: Configuration error: Invalid duration: soon'), `1.52.0 get --timeout soon: ${toBad.stderr}`);
  assert.equal(toBad.stdout, '');
  const RO = "is read-only, so fnox will not write it";
  await write(
    'home/v152ro/fnox.toml',
    [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]',
      'LVL = { provider = "plain", value = "ro-152", read_only = true }',
      'GH = { provider = "seven", value = "seven_ph_gh_ro152", read_only = true }', '',
    ].join('\n'),
  );
  const roGet = await v152('v152ro', ['get', 'LVL']);
  assert.equal(roGet.stdout.trim(), 'ro-152', `1.52.0 a read_only secret is read: ${roGet.stderr}`);
  const roSet = await v152('v152ro', ['set', 'LVL', '--provider', 'plain'], { stdin: 'overwrite-152\n' });
  assert.notEqual(roSet.status, 0, '1.52.0 set of a read_only secret must fail');
  assert.ok(flat(roSet.stderr).includes(`Secret 'LVL' ${RO}`), `1.52.0 set of a read_only secret: ${roSet.stderr}`);
  for (const args of [['set', 'GH'], ['set', 'GH', '--ask'], ['set', 'GH', '--ask', '--description', 'token']]) {
    const roSealed = await v152('v152ro', args, { stdin: 'overwrite-152\n' });
    assert.notEqual(roSealed.status, 0, `1.52.0 ${args.join(' ')} of a read_only sealed secret must fail`);
    assert.notEqual(roSealed.status, 134, `1.52.0 ${args.join(' ')} trapped: ${roSealed.stderr}`);
    assert.ok(flat(roSealed.stderr).includes(`Secret 'GH' ${RO}`), `1.52.0 ${args.join(' ')} of a read_only sealed secret: ${roSealed.stderr}`);
    assert.doesNotMatch(flat(roSealed.stderr), NO_ASK, `1.52.0 ${args.join(' ')} asked the vault before refusing: ${roSealed.stderr}`);
  }
  const roDesc = await v152('v152ro', ['set', 'LVL', '--description', 'level']);
  assert.equal(roDesc.status, 0, `1.52.0 set --description on a read_only secret: ${roDesc.stderr}`);
  const roToml = await read('home/v152ro/fnox.toml');
  assert.ok(roToml.includes('value = "ro-152"') && roToml.includes('description = "level"') && roToml.includes('seven_ph_gh_ro152'), `1.52.0 read_only values stay: ${roToml}`);
  assert.ok(!roToml.includes('overwrite-152') && !roToml.includes('token'), `1.52.0 a refused set wrote fnox.toml: ${roToml}`);
  await write('home/v152exp/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nOLD = { provider = "plain", value = "old-152", expires = "2020-01-01" }\n');
  const expGet = await v152('v152exp', ['get', 'OLD']);
  assert.equal(expGet.stdout.trim(), 'old-152', `1.52.0 a secret with expires loads: ${expGet.stderr}`);
  const expList = await v152('v152exp', ['list']);
  assert.match(expList.stdout, /2020-01-01 \(expired\)/, `1.52.0 list shows an expired date: ${expList.stdout}`);
  assert.ok(flat(expList.stderr).includes("Secret 'OLD' expired"), `1.52.0 list warns about an expired secret: ${expList.stderr}`);
  const expCheck = await v152('v152exp', ['check']);
  assert.equal(expCheck.status, 0, `1.52.0 check with an expired secret: ${expCheck.stdout} ${expCheck.stderr}`);
  assert.ok(flat(expCheck.stdout + expCheck.stderr).includes("Secret 'OLD' expired"), `1.52.0 check warns about an expired secret: ${expCheck.stderr}`);
  const expSet = await v152('v152exp', ['set', 'OLD', '--expires', '2031-02-03']);
  assert.equal(expSet.status, 0, `1.52.0 set --expires: ${expSet.stderr}`);
  const expToml = await read('home/v152exp/fnox.toml');
  assert.ok(expToml.includes('expires = 2031-02-03') && expToml.includes('value = "old-152"'), `1.52.0 set --expires records the date and keeps the value: ${expToml}`);
  const describe = await fnox(['env', '--json', '--describe']);
  assert.equal(describe.status, 0, `1.52.0 env --json --describe: ${describe.stderr}`);
  const ghKey = JSON.parse(describe.stdout).keys.find((k) => k.key === 'GH');
  assert.equal(ghKey?.storage, 'provider', `1.52.0 env --json --describe names the storage kind: ${describe.stdout}`);
  assert.equal(ghKey?.provider, 'seven', `1.52.0 env --json --describe names the provider: ${describe.stdout}`);
  await write('home/v152pq/fnox.toml', `[providers.pq]\ntype = "age"\nrecipients = ["${PQ_RECIPIENT}"]\n`);
  const pqSet = await v152('v152pq', ['set', 'PQ_KEY', '--provider', 'pq'], { stdin: 'pq-throwaway-152\n' });
  assert.equal(pqSet.status, 0, `1.52.0 set with a post-quantum age recipient: ${pqSet.stderr}`);
  const pqToml = await read('home/v152pq/fnox.toml');
  assert.match(pqToml, /PQ_KEY ?= \{[^}]*provider = "pq"[^}]*value = "[A-Za-z0-9+/=]{200,}"/, `1.52.0 a post-quantum ciphertext in fnox.toml: ${pqToml.slice(-300)}`);
  assert.ok(!pqToml.includes('pq-throwaway-152'), '1.52.0 the value reached fnox.toml');
  const pqGet = await v152('v152pq', ['get', 'PQ_KEY']);
  assert.notEqual(pqGet.status, 0);
  assert.ok(flat(pqGet.stderr).includes(AGE), `1.52.0 get of a post-quantum age secret: ${pqGet.stderr}`);
  await write('home/v152b64/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\n');
  await write('home/v152b64/bin.dat', new Uint8Array([0, 1, 0xff, 0x0a, 0xfe]));
  const b64Set = await v152('v152b64', ['set', 'BIN', '--provider', 'plain', '--base64-encode', '--from-file', 'bin.dat']);
  assert.equal(b64Set.status, 0, `1.52.0 set --base64-encode of binary data: ${b64Set.stderr}`);
  assert.ok((await read('home/v152b64/fnox.toml')).includes('value = "AAH/Cv4="'), '1.52.0 set --base64-encode stores the bytes as base64');
  const b64Raw = await v152('v152b64', ['set', 'RAW', '--provider', 'plain', '--from-file', 'bin.dat']);
  assert.notEqual(b64Raw.status, 0, '1.52.0 set of binary data without --base64-encode must fail');
  assert.ok(flat(b64Raw.stderr).includes("The value for 'RAW' is not valid UTF-8; pass --base64-encode to store binary data"), `1.52.0 set of binary data: ${b64Raw.stderr}`);
  const b64Get = await run(['bash', '-c', 'fnox get BIN --base64-decode | od -An -tx1'], { cwd: '/home/v152b64', env });
  assert.equal(b64Get.stdout.trim().replace(/\s+/g, ' '), '00 01 ff 0a fe', `1.52.0 get --base64-decode gives the bytes back: ${b64Get.stdout} ${b64Get.stderr}`);
  await write('etc/fnox152/config.toml', `[providers.team]\ntype = "age"\nmerge = true\nrecipients = ["${AGE_RECIPIENT}"]\n`);
  await write('home/v152merge/fnox.toml', '[providers.team]\ntype = "age"\nmerge = true\n');
  const merged = await run(['fnox', 'set', 'MERGED', '--provider', 'team'], { cwd: '/home/v152merge', env: { ...env, FNOX_CONFIG_DIR: '/etc/fnox152' }, stdin: 'merged-throwaway-152\n' });
  assert.equal(merged.status, 0, `1.52.0 merge = true combines the project's age provider with the global recipients: ${merged.stderr}`);
  const mergedToml = await read('home/v152merge/fnox.toml');
  assert.match(mergedToml, /MERGED ?= \{[^}]*provider = "team"[^}]*value = "[A-Za-z0-9+/=]{40,}"/, `1.52.0 merge = true: ${mergedToml}`);
  assert.ok(!mergedToml.includes('merged-throwaway-152'), '1.52.0 the merged provider wrote the value');
  await write('home/v152op/fnox.toml', '[secrets]\n');
  const opAdd = await v152('v152op', ['provider', 'add', 'op', '1password', '--vault', 'Engineering']);
  assert.equal(opAdd.status, 0, `1.52.0 provider add 1password --vault: ${opAdd.stderr}`);
  assert.match(await read('home/v152op/fnox.toml'), /\[providers\.op\]\ntype = "1password"\nvault = "Engineering"/, '1.52.0 provider add 1password --vault records the vault');
  await write('home/v152nv/fnox.toml', '[providers.plain]\ntype = "plain"\n\n[secrets]\nNOVAL = { provider = "plain" }\n');
  const noVal = await v152('v152nv', ['get', 'NOVAL']);
  assert.ok(flat(noVal.stderr).includes("it uses provider 'plain' but has no `value`, so the provider was not asked"), `1.52.0 a provider secret without a value: ${noVal.stderr}`);
  await write(
    'home/v146lease/fnox.toml',
    [
      '[providers.plain]',
      'type = "plain"',
      '',
      '[leases.forge]',
      'type = "gitlab"',
      'url = "https://gitlab.example.com"',
      'project = "acme/api"',
      'scopes = ["api"]',
      'duration = "1h"',
      '',
      '[proxy]',
      '[[proxy.rules]]',
      'lease = "forge"',
      'domain = "forge.example.com"',
      'header = "private-token"',
      '',
    ].join('\n'),
  );
  const leaseRules = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v146lease', env });
  assert.notEqual(leaseRules.status, 134, `1.46.0 proxy lease rule trapped: ${leaseRules.stderr}`);
  assert.notEqual(leaseRules.status, 0, '1.46.0 proxy lease rule must fail');
  assert.ok(
    flat(leaseRules.stderr).includes("rule for lease 'forge' is not available in seven"),
    `1.46.0 proxy lease rule refused: ${leaseRules.stderr}`,
  );
  assert.doesNotMatch(leaseRules.stderr, /panicked|wasm trap/);
  await write(
    'home/v146port/fnox.toml',
    [
      '[providers.plain]',
      'type = "plain"',
      '',
      '[secrets]',
      'GH = { provider = "plain", value = "token" }',
      '',
      '[proxy]',
      'allow_private = ["127.0.0.1:4790"]',
      '[[proxy.rules]]',
      'secret = "GH"',
      'domain = "api.github.com"',
      'header = "authorization"',
      '',
    ].join('\n'),
  );
  const portRules = await run(['fnox', 'proxy', 'rules', '--json'], { cwd: '/home/v146port', env });
  assert.equal(portRules.status, 0, `1.46.0 allow_private with a port: ${portRules.stderr}`);
  assert.match(portRules.stdout, /127\.0\.0\.1:4790/, `1.46.0 allow_private port kept in rules --json: ${portRules.stdout}`);
  const missing = await run(['fnox', 'exec', '--', 'no-such-command'], { cwd: '/home/plain', env });
  assert.equal(missing.status, 127, `missing command: ${missing.stderr}`);

  // homescoop#400: the shell integration. hook-env (what activate's prompt
  // hook runs) trapped on std::process::id(); activate printed a bare
  // `fnox`, which the fnox() wrapper it defines would call recursively.
  // An as_file secret is refused (no file in seven) and skipped.
  await write(
    'home/hook/fnox.toml',
    '[providers.plain]\ntype = "plain"\n\n[secrets]\nLVL = { provider = "plain", value = "debug" }\nCERT = { provider = "plain", value = "pem-data", as_file = true }\n',
  );
  const hook = await run(['fnox', 'hook-env', '-s', 'bash'], { cwd: '/home/hook', env });
  assert.notEqual(hook.status, 134, `hook-env trapped: ${hook.stderr}`);
  assert.equal(hook.status, 0, `hook-env: ${hook.stderr}`);
  assert.doesNotMatch(hook.stderr, /panicked|wasm trap/);
  assert.match(hook.stdout, /^export LVL=debug$/m);
  assert.match(hook.stdout, /^export __FNOX_SESSION=\S+$/m);
  assert.doesNotMatch(hook.stdout, /CERT|pem-data/, 'an as_file secret reached the shell');
  assert.ok(flat(hook.stderr).includes(`'CERT': ${REFUSED}`), `hook-env as_file: ${hook.stderr}`);
  const activate = await run(['fnox', 'activate', 'bash'], { cwd: '/home/hook', env });
  assert.equal(activate.status, 0, `activate: ${activate.stderr}`);
  assert.match(activate.stdout, /eval "\$\(\/usr\/bin\/fnox hook-env -s bash\)"/);
  assert.doesNotMatch(activate.stdout, /(^|[\s(])fnox "\$command"/m, 'activate calls a bare fnox inside its fnox() wrapper');
  const noPath = await run(['/usr/bin/fnox', 'activate', 'bash'], { cwd: '/home/hook', env: { ...env, PATH: '/nonexistent' } });
  assert.equal(noPath.status, 0, `activate with no fnox on PATH: ${noPath.stderr}`);
  assert.match(noPath.stdout, /eval "\$\(\/usr\/bin\/fnox hook-env -s bash\)"/, `activate with no fnox on PATH: ${noPath.stdout}`);
  assert.doesNotMatch(noPath.stdout, /(^|[\s(])fnox "\$command"/m, 'activate with no fnox on PATH calls a bare fnox inside its fnox() wrapper');
  // homescoop#1129 (1.39.0-6, 0016): a fnox earlier on PATH that isn't
  // executable is passed over; activate names the one the kernel would run.
  await write('tmp/bin/fnox', '#!/bin/sh\necho not-fnox\n');
  await run(['chmod', '644', '/tmp/bin/fnox'], { cwd: '/' });
  const shadow = await run(['fnox', 'activate', 'bash'], { cwd: '/home/hook', env: { ...env, PATH: '/tmp/bin:/usr/bin:/bin' } });
  assert.equal(shadow.status, 0, `activate with a non-executable fnox first on PATH: ${shadow.stderr}`);
  assert.match(shadow.stdout, /eval "\$\(\/usr\/bin\/fnox hook-env -s bash\)"/, `#1129 activate skips /tmp/bin/fnox (mode 644): ${shadow.stdout.slice(0, 400)}`);
  assert.doesNotMatch(shadow.stdout, /\/tmp\/bin\/fnox/, '#1129 the non-executable fnox is not pinned into the hook');
  await run(['chmod', '755', '/tmp/bin/fnox'], { cwd: '/' });
  const shadowX = await run(['fnox', 'activate', 'bash'], { cwd: '/home/hook', env: { ...env, PATH: '/tmp/bin:/usr/bin:/bin' } });
  assert.match(shadowX.stdout, /\/tmp\/bin\/fnox hook-env/, `#1129 an executable fnox first on PATH is the one named: ${shadowX.stdout.slice(0, 400)}`);
  // homescoop#945 (1.39.0-6, 0016): exec in a project with an as_file
  // secret runs the command; the as_file secret is left unset, with a
  // warning naming it, instead of the whole command being refused.
  const execFile = await run(['fnox', 'exec', '--', 'printenv', 'LVL'], { cwd: '/home/hook', env });
  assert.equal(execFile.status, 0, `#945 fnox exec with an as_file secret in the project: ${execFile.stderr}`);
  assert.equal(execFile.stdout, 'debug\n', `#945 the plain secret reaches the command: ${execFile.stdout}`);
  assert.match(execFile.stderr, /CERT is not set: it is an as_file secret/, `#945 the as_file secret is named in a warning: ${execFile.stderr}`);
  assert.doesNotMatch(execFile.stderr, /the value would be in a program/, '#945 not the misleading refusal');
  const execCert = await run(['fnox', 'exec', '--', 'printenv', 'CERT'], { cwd: '/home/hook', env });
  assert.notEqual(execCert.status, 0, `#945 the as_file secret isn't in the command's environment: ${execCert.stdout}`);
  assert.doesNotMatch(execCert.stdout, /pem-data/);
  const expFile = await run(['fnox', 'export', '--format', 'env'], { cwd: '/home/hook', env });
  assert.equal(expFile.status, 0, `export with an as_file secret: ${expFile.stderr}`);
  assert.notEqual(expFile.status, 134, `export as_file trapped: ${expFile.stderr}`);
  assert.match(expFile.stdout, /^CERT=pem-data$/m, `export prints an as_file secret's value, as upstream does when the file can't be written: ${expFile.stdout}`);
  assert.match(expFile.stdout, /^LVL=debug$/m);
  const bash = await run(
    [
      'bash',
      '-c',
      'eval "$(fnox activate bash)"; _fnox_hook; echo "in=$LVL"; cd /; _fnox_hook; echo "out=${LVL-unset}"; cd /home/hook; _fnox_hook; fnox deactivate; echo "rc=$? off=${LVL-unset} ${__FNOX_SESSION-nosession}"',
    ],
    { cwd: '/home/hook', env: { ...env, PWD: '/home/hook' } },
  );
  assert.equal(bash.status, 0, `activate in bash: ${bash.stderr}`);
  assert.doesNotMatch(bash.stderr, /panicked|wasm trap|RangeError/);
  assert.equal(bash.stdout, 'in=debug\nout=unset\nrc=0 off=unset nosession\n', `activate in bash: ${bash.stderr}`);
  const gone = await run(
    [
      'bash',
      '-c',
      'eval "$(/usr/bin/fnox activate bash --no-hook-env)"; rm /tmp/bin/fnox; fnox deactivate; rc=$?; declare -F fnox _fnox_hook; echo "rc=$rc shell=${FNOX_SHELL-unset}"',
    ],
    { cwd: '/home/hook', env: { ...env, PATH: '/tmp/bin:/usr/bin:/bin', PWD: '/home/hook' } },
  );
  assert.equal(gone.stdout, 'rc=0 shell=unset\n', `1.42.1 fnox deactivate after the binary is gone removes the hooks and the function: ${gone.stdout} ${gone.stderr}`);
  const getFile = await run(['fnox', 'get', 'CERT'], { cwd: '/home/hook', env });
  assert.notEqual(getFile.status, 0, 'get of an as_file secret must fail in seven');
  assert.notEqual(getFile.status, 134, `get as_file trapped: ${getFile.stderr}`);
  assert.ok(flat(getFile.stderr).includes(REFUSED), `get as_file: ${getFile.stderr}`);
}
