export default async function (ctx) {
  const { run, assert, addUser, npmName } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const db = `/node_modules/${npmName}/share/terminfo`;
  const as = (argv, user, env = {}, stdin) => run(argv, { cwd: home, env, ...(user && { user }), ...(stdin !== undefined && { stdin }) });
  const exp = async (argv, user, env, status, stdout, stderr = '', stdin) => {
    const r = await as(argv, user, env, stdin);
    const what = `${user ?? 'root'}: ${Object.entries(env).map(([k, v]) => `${k}=${v} `).join('')}${argv.join(' ')}`;
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  };
  const sh = async (script, user) => {
    const r = await as(['bash', '-c', script], user);
    assert.equal(r.status, 0, `${user ?? 'root'}: ${script}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, '', `${user ?? 'root'}: ${script}: stderr`);
    return r.stdout;
  };
  const unknown = (t) => `tput: unknown terminal "${t}"\n`;
  const none = { TERMINFO: '/nonexistent' };
  const ids = `${cone.uid}:${cone.gid}`;

  await exp(['tput', 'colors'], 'cone', { TERM: 'xterm-256color' }, 0, '256\n');
  await exp(['tput', 'setaf', '1'], 'cone', { TERM: 'xterm-256color' }, 0, '\x1b[31m');
  await exp(['tput', 'longname'], 'cone', { TERM: 'screen-256color' }, 0, 'GNU Screen with 256 colors');
  await exp(['tput', '-S'], 'cone', { TERM: 'tmux-256color' }, 0, '256\n\x1b[31m', '', 'colors\nsetaf 1\n');
  await exp(['clear'], 'cone', { TERM: 'xterm-256color' }, 0, '\x1b[H\x1b[2J\x1b[3J');

  await exp(['tput', 'colors'], 'cone', { ...none, TERM: 'screen-256color' }, 3, '', unknown('screen-256color'));
  const mine = await sh(`mkdir -p ~/.terminfo/s && cp ${db}/s/screen-256color ~/.terminfo/s/ && stat -c "%a %u:%g %n" .terminfo/s/screen-256color`, 'cone');
  assert.equal(mine, `644 ${ids} .terminfo/s/screen-256color\n`, "cone: the entry cone copied into ~/.terminfo is cone's");
  await exp(['tput', 'colors'], 'cone', { ...none, TERM: 'screen-256color' }, 0, '256\n');

  await sh(`mkdir -p ti/t && cp ${db}/t/tmux-256color ti/t/`, 'cone');
  await exp(['tput', 'colors'], 'cone', { ...none, TERM: 'tmux-256color' }, 3, '', unknown('tmux-256color'));
  await exp(['tput', 'colors'], 'cone', { ...none, TERMINFO_DIRS: `${home}/ti`, TERM: 'tmux-256color' }, 0, '256\n');

  await exp(['tput', 'colors'], 'cone', { ...none, TERM: 'linux' }, 3, '', unknown('linux'));
  await sh(`mkdir -p /usr/share/terminfo/l && cp ${db}/l/linux /usr/share/terminfo/l/`);
  await exp(['tput', 'colors'], 'cone', { ...none, TERM: 'linux' }, 0, '8\n');

  const locked = await sh(`mkdir -p locked/v && cp ${db}/v/vt220 locked/v/ && chmod 700 locked && stat -c "%a %u:%g %n" locked`);
  assert.equal(locked, '700 0:0 locked\n', 'root: its 0700 terminfo directory in /home/cone');
  await exp(['tput', 'longname'], undefined, { TERMINFO: `${home}/locked`, TERM: 'vt220' }, 0, 'DEC VT220');
  await exp(['tput', 'longname'], 'cone', { TERMINFO: `${home}/locked`, TERM: 'vt220' }, 3, '', unknown('vt220'));
  await exp(['tput', 'longname'], 'cone', { ...none, TERMINFO_DIRS: `${home}/locked`, TERM: 'vt220' }, 3, '', unknown('vt220'));
  console.log("users: cone's tput and clear use the package's database; cone's ~/.terminfo, TERMINFO_DIRS and /usr/share/terminfo are searched after TERMINFO (rc 3 before each copy); root's 0700 terminfo directory is 'unknown terminal', rc 3, for cone and works for root");
}
