const REFUSED = 'not available in seven: the value would be in a program (use a header rule)';
const PLACEHOLDER = 'seven_ph_gh_0154';

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await addUser({ name: 'cfields' });
  await write('etc/fnox/config.toml', 'default_provider = "seven"\n\n[providers.seven]\ntype = "sealed"\n');
  await write('home/rfields/.keep', '');
  const flat = (s) => s.replace(/[\s│|]+/g, ' ');

  for (const [who, user, home] of [['root', undefined, '/home/rfields'], ['cfields', 'cfields', '/home/cfields']]) {
    const env = { FNOX_CONFIG_DIR: '/etc/fnox', NO_COLOR: '1', PWD: home };
    const as = (argv, stdin = '') => run(argv, { cwd: home, env, stdin, ...(user && { user }) });
    const fnox = (...args) => as(['fnox', ...args]);
    const toml = async () => (await as(['cat', 'fnox.toml'])).stdout;
    const start = [
      '[providers.plain]', 'type = "plain"', '',
      '[secrets]',
      `GH = { provider = "seven", value = "${PLACEHOLDER}" }`,
      'DB = { provider = "plain", value = \'{"user":"u-154","pass":"p-154"}\' }', '',
    ].join('\n');
    const put = await as(['bash', '-c', 'cat > fnox.toml'], start);
    assert.equal(put.status, 0, `${who}: ${put.stderr}`);

    for (const [args, want] of [
      [['--env', 'exec'], 'env = "exec"'],
      [['--daemon-cache', 'false'], 'daemon_cache = false'],
      [['--cache-ttl', '5m', '--max-cache-ttl', '1h'], 'cache_ttl = "5m"'],
      [['--as-file', 'true'], 'as_file = true'],
      [['--read-only', 'true'], 'read_only = true'],
    ]) {
      const r = await fnox('set', 'GH', ...args);
      assert.equal(r.status, 0, `${who}: set GH ${args.join(' ')}: ${r.stderr}`);
      const now = await toml();
      const line = now.split('\n').find((l) => l.startsWith('GH ')) ?? '';
      assert.ok(line.includes(want), `${who}: set GH ${args.join(' ')} records ${want}: ${now}`);
      assert.ok(line.includes(`value = "${PLACEHOLDER}"`) && line.includes('provider = "seven"'), `${who}: set GH ${args.join(' ')} keeps the placeholder: ${now}`);
    }
    const file = await fnox('get', 'GH');
    assert.notEqual(file.status, 0, `${who}: get of a sealed secret after --as-file true must fail`);
    assert.notEqual(file.status, 134, `${who}: get trapped: ${file.stderr}`);
    assert.equal(file.stdout, '', `${who}: get printed ${file.stdout}`);
    assert.ok(flat(file.stderr).includes(REFUSED), `${who}: get of an as_file secret: ${file.stderr}`);
    const locked = await as(['fnox', 'set', 'GH'], 'piped-154\n');
    assert.notEqual(locked.status, 0, `${who}: a value for a secret marked --read-only true is refused`);
    assert.ok(flat(locked.stderr).includes("Secret 'GH' is read-only"), `${who}: set of a read-only secret: ${locked.stderr}`);

    const part = await fnox('set', 'DB', '--json-path', 'pass');
    assert.equal(part.status, 0, `${who}: set DB --json-path: ${part.stderr}`);
    assert.equal((await fnox('get', 'DB')).stdout, 'p-154\n', `${who}: get reads the part --json-path names`);
    const line = await fnox('set', 'DB', '--line', '1');
    assert.equal(line.status, 0, `${who}: set DB --line: ${line.stderr}`);
    assert.doesNotMatch(await toml(), /json_path/, `${who}: --line replaces json_path`);
    assert.equal((await fnox('get', 'DB')).stdout, '{"user":"u-154","pass":"p-154"}\n', `${who}: get reads line 1`);

    const before = await toml();
    for (const [args, message] of [
      [['--line', '0'], '--line starts at 1'],
      [['--json-path', ''], '--json-path must not be empty'],
      [['--cache-ttl', 'soon'], '--cache-ttl: '],
    ]) {
      const r = await fnox('set', 'DB', ...args);
      assert.notEqual(r.status, 0, `${who}: set DB ${args.join(' ')} must fail`);
      assert.ok(flat(r.stderr).includes(message), `${who}: set DB ${args.join(' ')}: ${r.stderr}`);
    }
    assert.equal(await toml(), before, `${who}: a refused flag leaves fnox.toml as it was`);
  }
  console.log('set-fields: as root and as a user, fnox set changes env, as_file, read_only, daemon_cache, the TTLs, json_path and line of an existing secret; a sealed secret keeps its placeholder, as_file still writes no file, and a refused flag changes nothing');
}
