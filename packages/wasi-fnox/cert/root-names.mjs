const KNOWN_BEFORE_1_195_3 = 'slicc-kernel before 1.195.3 lets a user leave a folder it may not search through .. (slicc-kernel#1975)';

const before = (version, limit) => {
  const [a, b] = [version, limit].map((v) => v.split('.').map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] < b[at];
};

const config = (entries, head = '') =>
  `${head}[providers.plain]\ntype = "plain"\n\n[secrets]\n${Object.entries(entries).map(([k, v]) => `${k} = { provider = "plain", value = "${v}" }\n`).join('')}`;

export default async function (ctx) {
  const { run, assert } = ctx;
  const P = '/fnnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const version = /slicc-kernel (\d+\.\d+\.\d+)/.exec(await sh('cat /proc/version'))[1];
  const known = before(version, '1.195.3');
  const { uid, gid } = await ctx.addUser({ name: 'fnuser' });
  for (const [path, who] of Object.entries({
    '/fnn.toml': 'root', '/tmp/fnn.toml': 'tmp', '/fnnroot.toml': 'root only', '/fnnsecret.toml': 'secret', '/fnnlocked/in.toml': 'locked',
    [`${P}/fnn.toml`]: 'top', [`${P}/tmp/fnn.toml`]: 'top tmp', [`${P}/a/fnn.toml`]: 'a',
    [`${D}/fnn.toml`]: 'b', [`${D}/tmp/fnn.toml`]: 'b tmp', [`${D}/fnnhere.toml`]: 'b here', [`${D}/fnnsecret.toml`]: 'b open',
  })) await ctx.write(path, config({ WHO: who }));
  await sh(`chmod 600 /fnnsecret.toml && chmod 700 /fnnlocked && ln -s ${D} /tmp/fnnlink && ln -s ${D} /fnnlink`);

  const wrong = [];
  let checked = 0;
  let recorded = 0;
  const fnox = async (args, { cwd, user }) => {
    const r = await run(['fnox', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', NO_COLOR: '1' }, ...(user && { user }) });
    return { status: r.status, stdout: r.stdout.trim(), errno: Number(/\(os error (\d+)\)/.exec(r.stderr)?.[1] ?? 0), stderr: r.stderr };
  };
  const expect = (what, got, want, isKnown = false) => {
    if (isKnown) recorded++;
    else checked++;
    const { stderr, ...seen } = got;
    if (JSON.stringify(seen) !== JSON.stringify(want)) wrong.push(`${what}${isKnown ? ` (known result, not a permission check: ${KNOWN_BEFORE_1_195_3})` : ''}: got ${JSON.stringify(seen)}, want ${JSON.stringify(want)} ${stderr.trim().slice(0, 200)}`);
  };
  const reads = (who) => ({ status: 0, stdout: who, errno: 0 });
  const fails = (errno) => ({ status: 1, stdout: '', errno });

  for (const user of [undefined, 'fnuser']) {
    const mine = (who) => (user ? fails(2) : reads(who));
    for (const [cwd, rows] of [
      [D, [['fnn.toml', reads('b')], ['tmp/fnn.toml', reads('b tmp')], ['../fnn.toml', reads('a')], ['../../fnn.toml', reads('top')], ['../../../fnn.toml', reads('root')], ['fnnhere.toml', reads('b here')], ['fnnsecret.toml', reads('b open')], ['fnnroot.toml', fails(44)]]],
      [P, [['fnn.toml', reads('top')], ['tmp/fnn.toml', reads('top tmp')], ['../fnn.toml', reads('root')], ['../../fnn.toml', reads('root')], ['a/b/../../fnn.toml', reads('top')]]],
      ['/', [['fnn.toml', reads('root')], ['tmp/fnn.toml', reads('tmp')], ['../fnn.toml', reads('root')], ['fnnsecret.toml', mine('secret')]]],
    ]) {
      const out = `${cwd === D ? '../../../' : cwd === P ? '../' : ''}fnnlocked/../fnn.toml`;
      for (const [path, want] of [
        ...rows,
        ['/fnn.toml', reads('root')],
        ['/tmp/fnn.toml', reads('tmp')],
        ['/fnnroot.toml', reads('root only')],
        ['/fnnhere.toml', fails(44)],
        ['/fnnsecret.toml', mine('secret')],
        ['/fnnlocked/in.toml', mine('locked')],
        ['/tmp/../fnn.toml', reads('root')],
        ['/tmp/../../fnn.toml', reads('root')],
        [`${D}/../fnn.toml`, reads('a')],
        ['/tmp/fnnlink/../fnn.toml', reads('a')],
        ['/fnnlink/../fnn.toml', reads('a')],
        ['/fnnroot.toml/../fnn.toml', fails(54)],
        ['/fnnnone/../fnn.toml', fails(44)],
        ['/fnnlocked/../fnn.toml', known ? reads('root') : mine('root')],
        [out, known ? reads('root') : mine('root')],
      ]) {
        const isKnown = Boolean(known && user && path.includes('fnnlocked/..'));
        expect(`${user ?? 'root'} in ${cwd}: fnox -c ${path} get WHO`, await fnox(['-c', path, 'get', 'WHO'], { cwd, user }), want, isKnown);
      }
    }
  }

  for (const user of [undefined, 'fnuser']) {
    const id = user ?? 'root';
    const cwd = `/fnwork-${id}/a`;
    await ctx.write(`${cwd}/fnn.toml`, config({ WHO: id }));
    if (user) await sh(`chown -R ${uid}:${gid} /fnwork-${id}`);
    const where = (needle, ...files) => sh(`for f in ${files.join(' ')}; do if [[ -e $f && "$(<$f)" == *${needle}* ]]; then stat -c '%n %a' $f; fi; done`);
    let r = await fnox(['-c', '/fnn.toml', 'set', `NEW_${id}`, 'v', '--provider', 'plain'], { cwd, user });
    expect(`${id}: -c /fnn.toml set`, { ...r, stdout: await where(`NEW_${id}`, '/fnn.toml', `${cwd}/fnn.toml`) }, user ? fails(2) : reads('/fnn.toml 644'));
    r = await fnox(['-c', 'fnn.toml', 'export', '-o', `/fnexport-${id}`], { cwd, user });
    expect(`${id}: export -o /name`, { ...r, stdout: await where('WHO', `/fnexport-${id}`, `${cwd}/fnexport-${id}`) }, user ? fails(2) : reads(`/fnexport-${id} 644`));
    r = await fnox(['-c', 'fnn.toml', 'set', `REL_${id}`, 'v', '--provider', 'plain'], { cwd, user });
    expect(`${id}: -c fnn.toml set`, { ...r, stdout: await where(`REL_${id}`, '/fnn.toml', `${cwd}/fnn.toml`) }, reads(`${cwd}/fnn.toml 644`));
  }

  const none = await fnox(['get', 'TOP'], { cwd: D });
  assert.match(none.stderr, /No configuration file found in \/fnnames\/a\/b or any parent directory/);
  try {
    await ctx.write('/fnox.toml', config({ TOP: 'from the root', MINE: 'root' }));
    await ctx.write(`${P}/own/fnox.toml`, config({ MINE: 'own' }));
    await ctx.write(`${P}/alone/fnox.toml`, config({ MINE: 'alone' }, 'root = true\n\n'));
    for (const user of [undefined, 'fnuser']) {
      const id = user ?? 'root';
      expect(`${id}: get, only /fnox.toml above ${D}`, await fnox(['get', 'TOP'], { cwd: D, user }), reads('from the root'));
      expect(`${id}: get, the project's fnox.toml wins over /fnox.toml`, await fnox(['get', 'MINE'], { cwd: `${P}/own`, user }), reads('own'));
      expect(`${id}: get, /fnox.toml fills in under the project's`, await fnox(['get', 'TOP'], { cwd: `${P}/own`, user }), reads('from the root'));
      expect(`${id}: get, root = true stops below /`, await fnox(['get', 'MINE'], { cwd: `${P}/alone`, user }), reads('alone'));
    }
    await sh('chmod 600 /fnox.toml');
    expect('fnuser: get in a project, /fnox.toml root 0600', await fnox(['get', 'MINE'], { cwd: `${P}/own`, user: 'fnuser' }), fails(2));
    expect('fnuser: get in a project with root = true, /fnox.toml root 0600', await fnox(['get', 'MINE'], { cwd: `${P}/alone`, user: 'fnuser' }), reads('alone'));
  } finally {
    await sh('rm -f /fnox.toml');
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked + recorded} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows checked on slicc-kernel ${version}: fnox reads and writes /name in / and name in the working directory, and finds /fnox.toml`);
  if (recorded) console.log(`root-names: ${recorded} rows recorded as a known result and not checked: ${KNOWN_BEFORE_1_195_3}`);
}
