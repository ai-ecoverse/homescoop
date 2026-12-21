export default async function (ctx) {
  const { run, assert, addUser, npmName } = ctx;
  await addUser({ name: 'cone' });
  const home = '/home/cone';
  const entry = `/node_modules/${npmName}/share/terminfo/s/screen-256color`;
  const built = '/tmp/homescoop-work/ncurses-utils/wasm-prefix/share/terminfo';
  const lookup = async (where, user, extra, status, stdout, stderr) => {
    const env = { TERMINFO: '/nonexistent', ...extra, TERM: 'screen-256color' };
    const r = await run(['tput', 'colors'], { cwd: home, env, ...(user && { user }) });
    const what = `${where}: ${user ?? 'root'}: ${Object.entries(env).map(([k, v]) => `${k}=${v}`).join(' ')} tput colors`;
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  };
  const found = (where, user, extra = {}) => lookup(where, user, extra, 0, '256\n', '');
  const missing = (where, user, extra = {}) => lookup(where, user, extra, 3, '', 'tput: unknown terminal "screen-256color"\n');
  const sh = async (script, user) => {
    const r = await run(['bash', '-c', script], { cwd: home, ...(user && { user }) });
    assert.equal(r.status, 0, `${user ?? 'root'}: ${script}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, '', `${user ?? 'root'}: ${script}: stderr`);
  };

  await missing('before any copy', 'cone');
  await missing('before any copy', undefined);

  await sh(`mkdir -p /usr/share/terminfo/s && cp ${entry} /usr/share/terminfo/s/`);
  await found('/usr/share/terminfo', 'cone');
  await found('/usr/share/terminfo', undefined);
  await sh('rm /usr/share/terminfo/s/screen-256color');
  await missing('/usr/share/terminfo, the copy removed', 'cone');

  await sh(`mkdir -p ~/.terminfo/s && cp ${entry} ~/.terminfo/s/`, 'cone');
  await found('$HOME/.terminfo', 'cone');
  await missing('$HOME/.terminfo, another HOME', 'cone', { HOME: '/tmp' });
  await sh('rm -r ~/.terminfo', 'cone');
  await missing('$HOME/.terminfo, the copy removed', 'cone');

  await missing('TERMINFO_DIRS, before the copy', 'cone', { TERMINFO_DIRS: `${home}/ti` });
  await sh(`mkdir -p ti/s && cp ${entry} ti/s/`, 'cone');
  await missing('TERMINFO_DIRS, unset', 'cone');
  await found('TERMINFO_DIRS', 'cone', { TERMINFO_DIRS: `${home}/ti` });
  await found('TERMINFO_DIRS, second entry', 'cone', { TERMINFO_DIRS: `/nonexistent:${home}/ti` });
  await sh('rm -r ti', 'cone');

  await sh(`mkdir -p ${built}/s && cp ${entry} ${built}/s/`);
  await missing(`the build directory 6.5.0-4 searched, ${built} (homescoop#1009)`, 'cone');
  await missing(`the build directory 6.5.0-4 searched, ${built} (homescoop#1009)`, undefined);
  await sh('rm -r /tmp/homescoop-work');

  console.log("search-list: TERMINFO=/nonexistent TERM=screen-256color tput colors is rc 3, and 256 with the package's entry in /usr/share/terminfo, $HOME/.terminfo or TERMINFO_DIRS; 6.5.0-4's build directory is not searched (homescoop#1009)");
}
