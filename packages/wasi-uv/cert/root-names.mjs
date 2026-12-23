import { pythonUnderTest } from './lib/version.mjs';

const settings = (who) => `cache-dir = "/seen/${who}"\n`;

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const project = (name) => `[project]\nname = "${name}"\nversion = "1.2.3"\nrequires-python = ">=${minor}"\ndependencies = []\n`;
  const P = '/uvnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'uvname' });
  for (const [path, who] of Object.entries({
    '/uvn.toml': 'root', '/tmp/uvn.toml': 'tmp', '/uvnroot.toml': 'root-only', '/uvnsecret.toml': 'secret', '/uvnlocked/in.toml': 'locked',
    [`${P}/uvn.toml`]: 'top', [`${P}/tmp/uvn.toml`]: 'top-tmp', [`${P}/a/uvn.toml`]: 'a',
    [`${D}/uvn.toml`]: 'b', [`${D}/tmp/uvn.toml`]: 'b-tmp', [`${D}/uvnhere.toml`]: 'b-here', [`${D}/uvnsecret.toml`]: 'b-open',
  })) await write(path, settings(who));
  await sh(`chmod 600 /uvnsecret.toml && chmod 700 /uvnlocked && ln -s ${D} /tmp/uvnlink && ln -s ${D} /uvnlink`);

  const wrong = [];
  let checked = 0;
  const uv = async (args, { cwd, user }) => {
    const r = await run(['uv', '--offline', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', NO_COLOR: '1', UV_NO_PROGRESS: '1' }, ...(user && { user }) });
    return { status: r.status, stdout: r.stdout.trim(), errno: Number(/\(os error (\d+)\)/.exec(r.stderr)?.[1] ?? 0), stderr: r.stderr };
  };
  const expect = (what, got, want) => {
    checked++;
    const { stderr, ...seen } = got;
    if (JSON.stringify(seen) !== JSON.stringify(want)) wrong.push(`${what}: got ${JSON.stringify(seen)}, want ${JSON.stringify(want)} ${stderr.trim().slice(0, 200)}`);
  };
  const gives = (stdout) => ({ status: 0, stdout, errno: 0 });
  const reads = (who) => gives(`/seen/${who}`);
  const fails = (errno, status = 2) => ({ status, stdout: '', errno });

  for (const user of [undefined, 'uvname']) {
    const mine = (who) => (user ? fails(2) : reads(who));
    for (const [cwd, up, rows] of [
      [D, '../../../', [['uvn.toml', reads('b')], ['tmp/uvn.toml', reads('b-tmp')], ['../uvn.toml', reads('a')], ['../../uvn.toml', reads('top')], ['uvnhere.toml', reads('b-here')], ['uvnsecret.toml', reads('b-open')], ['uvnroot.toml', fails(44)]]],
      [P, '../', [['uvn.toml', reads('top')], ['tmp/uvn.toml', reads('top-tmp')], ['../../uvn.toml', reads('root')], ['a/b/../../uvn.toml', reads('top')]]],
      ['/', '', [['tmp/uvn.toml', reads('tmp')], ['../uvn.toml', reads('root')]]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}uvn.toml`, reads('root')],
        [`${up}uvnsecret.toml`, mine('secret')],
        [`${up}uvnlocked/../uvn.toml`, mine('root')],
        ['/uvn.toml', reads('root')],
        ['/tmp/uvn.toml', reads('tmp')],
        ['/uvnroot.toml', reads('root-only')],
        ['/uvnhere.toml', fails(44)],
        ['/uvnsecret.toml', mine('secret')],
        ['/uvnlocked/in.toml', mine('locked')],
        ['/uvnlocked/../uvn.toml', mine('root')],
        ['/tmp/../uvn.toml', reads('root')],
        ['/tmp/../../uvn.toml', reads('root')],
        [`${D}/../uvn.toml`, reads('a')],
        ['/tmp/uvnlink/../uvn.toml', reads('a')],
        ['/uvnlink/../uvn.toml', reads('a')],
        ['/uvnroot.toml/../uvn.toml', fails(54)],
        ['/uvnnone/../uvn.toml', fails(44)],
      ]) expect(`${user ?? 'root'} in ${cwd}: uv --config-file ${path} cache dir`, await uv(['--config-file', path, 'cache', 'dir'], { cwd, user }), want);
    }
  }

  const where = (file, id) => sh(`for d in / /uvwork-${id}/a/; do if [[ -e "$d"${file} ]]; then stat -c '%n %U' "$d"${file}; fi; done`);
  for (const user of [undefined, 'uvname']) {
    const id = user ?? 'root';
    const cwd = `/uvwork-${id}/a`;
    await write(`${cwd}/reqs.in`, '# none\n');
    if (user) await sh(`chown -R ${uid}:${gid} /uvwork-${id}`);
    for (const [what, args, file, there] of [
      ['pip compile -o', (to) => ['pip', 'compile', '--no-index', '-q', '--no-header', 'reqs.in', '-o', to], 'uvout', (to) => to],
      ['init --bare', (to) => ['init', '--bare', '--no-workspace', '-q', to], 'uvinit', (to) => `${to}/pyproject.toml`],
      ['venv', (to) => ['venv', '-q', to], 'uvvenv', (to) => `${to}/pyvenv.cfg`],
    ]) {
      for (const [name, base] of [[`/${file}-${id}`, '/'], [`${file}rel-${id}`, `${cwd}/`]]) {
        const plain = name.replace('/', '');
        const r = await uv(args(name), { cwd, user });
        const landed = await where(there(plain), id);
        const refused = base === '/' && user;
        expect(`${id}: ${what} ${name}`, { ...r, stdout: landed }, refused ? fails(2) : gives(`${base}${there(plain)} ${id}`));
      }
    }
  }

  const none = await uv(['version'], { cwd: D });
  assert.match(none.stderr, /No `pyproject\.toml` found in current directory or any parent directory/);
  try {
    await write('/pyproject.toml', project('at-the-root'));
    await write('/uv.toml', settings('root-uv-toml'));
    await write(`${P}/own/pyproject.toml`, project('own'));
    for (const user of [undefined, 'uvname']) {
      const id = user ?? 'root';
      expect(`${id}: version, only /pyproject.toml above ${D}`, await uv(['version'], { cwd: D, user }), gives('at-the-root 1.2.3'));
      expect(`${id}: version, the project's pyproject.toml wins over /pyproject.toml`, await uv(['version'], { cwd: `${P}/own`, user }), gives('own 1.2.3'));
      expect(`${id}: cache dir, only /uv.toml above ${D}`, await uv(['cache', 'dir'], { cwd: D, user }), reads('root-uv-toml'));
      expect(`${id}: cache dir --no-config, /uv.toml above ${D}`, await uv(['--no-config', 'cache', 'dir'], { cwd: D, user }), gives(`${user ? `/home/${user}` : '/root'}/.cache/uv`));
    }
    await sh('rm /uv.toml && chmod 600 /pyproject.toml');
    expect('uvname: version in a project, /pyproject.toml root 0600', await uv(['version'], { cwd: `${P}/own`, user: 'uvname' }), fails(2));
    await write(`${P}/workspace/pyproject.toml`, `${project('workspace')}\n[tool.uv.workspace]\n`);
    expect('uvname: version in a workspace root, /pyproject.toml root 0600', await uv(['version'], { cwd: `${P}/workspace`, user: 'uvname' }), gives('workspace 1.2.3'));
    await sh('rm /pyproject.toml');
    await write('/uv.toml', settings('root-uv-toml'));
    await sh('chmod 600 /uv.toml');
    expect('uvname: version in a project, /uv.toml root 0600', await uv(['version'], { cwd: `${P}/own`, user: 'uvname' }), fails(2));
    expect('uvname: version --no-config in a project, /uv.toml root 0600', await uv(['--no-config', 'version'], { cwd: `${P}/own`, user: 'uvname' }), gives('own 1.2.3'));
  } finally {
    await sh('rm -f /pyproject.toml /uv.toml');
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: uv reads and writes /name in / and name in the working directory, and finds /pyproject.toml and /uv.toml`);
}
