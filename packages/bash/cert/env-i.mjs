export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const r = await run(['env', '-i', 'bash', '-c', 'echo "[$PATH] [$HOME] [$USER] [$LOGNAME] [$LANG]"; export -p'], { cwd: '/tmp' });
  assert.equal(r.status, 0, r.stderr);
  const [line, ...exports] = r.stdout.trimEnd().split('\n');
  assert.equal(line, '[/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin:.] [] [] [] []', `env -i bash: bash's own default PATH and no HOME, USER, LOGNAME or LANG, as GNU bash on Linux; Emscripten's getEnvStrings gave PATH=/, HOME=/home/web_user, USER=LOGNAME=web_user and LANG (homescoop#1418): ${JSON.stringify(line)}`);
  const names = exports.map((l) => /^declare -x ([A-Za-z_][A-Za-z0-9_]*)/.exec(l)?.[1]).filter(Boolean).sort();
  for (const n of names) assert.ok(['HOSTNAME', 'OLDPWD', 'PWD', 'SHLVL'].includes(n), `env -i bash exports only what bash itself sets: ${names.join(' ')}`);
  for (const n of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG']) assert.ok(!names.includes(n), `${n} is not exported: ${names.join(' ')}`);

  const cd = await run(['env', '-i', 'bash', '-c', 'cd; echo "rc=$?"'], { cwd: '/tmp' });
  assert.equal(cd.stdout, 'rc=1\n', `env -i bash -c cd: ${JSON.stringify(cd.stdout + cd.stderr)}`);
  assert.match(cd.stderr, /cd: HOME not set\n$/, `env -i bash -c cd fails with HOME not set, as GNU bash; 5.3.0-22 went to /home/web_user: ${JSON.stringify(cd.stderr)}`);

  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = user === 'cone' ? { user } : {};
    const unset = await run(['bash', '-c', `unset HOME; bash -c 'echo "[\${HOME-unset}]"'`], { cwd: '/tmp', ...as });
    assert.equal(unset.stdout, '[unset]\n', `${user}: after unset HOME a child bash has no HOME, as GNU bash: ${JSON.stringify(unset.stdout + unset.stderr)}`);
    const env = await run(['env', '-i', 'bash', '-c', 'env'], { cwd: '/tmp', ...as });
    assert.equal(env.status, 0, `${user}: env -i bash -c env: ${env.stderr}`);
    const vars = env.stdout.trimEnd().split('\n');
    const keys = vars.map((l) => l.slice(0, l.indexOf('='))).sort();
    assert.deepEqual(keys.filter((k) => k !== 'HOSTNAME'), ['PWD', 'SHLVL', '_'], `${user}: a child of env -i bash gets only what bash exports (PWD, SHLVL, _; HOSTNAME is the kernel's), as GNU bash: ${JSON.stringify(env.stdout)}`);
    assert.ok(vars.includes('PWD=/tmp'), `${user}: ${JSON.stringify(env.stdout)}`);
    assert.doesNotMatch(env.stdout, /web_user/, `${user}: no Emscripten placeholder reaches the child: ${JSON.stringify(env.stdout)}`);
  }
  console.log(`env-i: env -i bash has bash's default PATH, no HOME/USER/LOGNAME/LANG, exports only ${names.join(' ')}, and cd says HOME not set; after unset HOME a child bash has none; env -i bash -c env, as root and as cone, prints only PWD, SHLVL and _ (and the kernel's HOSTNAME)`);
}
