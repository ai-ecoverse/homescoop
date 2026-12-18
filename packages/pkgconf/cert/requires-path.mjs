const PC = {
  'inside/alias.pc': ['Name: alias', 'Description: requires itself under two path spellings', 'Version: 1', 'Requires: /alias ./alias'],
  'inside/file.pc': ['Name: file', 'Description: requires a module by filename', 'Version: 1', 'Requires: ${pcfiledir}/../outside/hidden.pc hidden-sibling'],
  'inside/traversal.pc': ['Name: traversal', 'Description: requires a module by relative path', 'Version: 1', 'Requires: ../outside/hidden'],
  'inside/private.pc': ['Name: private', 'Description: requires a module by relative path, privately', 'Version: 1', 'Requires.private: ../outside/hidden', 'Libs: -lprivate'],
  'outside/hidden-sibling.pc': ['Name: hidden-sibling', 'Description: only reachable if the search path grows', 'Version: 1', 'Cflags: -DHIDDEN_SIBLING'],
  'outside/hidden.pc': ['Name: hidden', 'Description: lives outside the search path', 'Version: 1', 'Cflags: -DHIDDEN'],
  'self/self.pc': ['Name: self', 'Description: requires itself by path', 'Version: 1', 'Requires: /home/pr/self/self.pc', 'Cflags: -DSELF'],
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  for (const [file, lines] of Object.entries(PC)) {
    await write(`home/pr/${file}`, `${lines.join('\n')}\n`);
  }

  async function pc(args, dir = 'inside') {
    const r = await run(['pkg-config', ...args], {
      cwd: '/home',
      env: { PKG_CONFIG_PATH: `/home/pr/${dir}`, PKG_CONFIG_LIBDIR: '/home/pr/none' },
    });
    return { ...r, what: `pkg-config ${args.join(' ')} (PKG_CONFIG_PATH=/home/pr/${dir})` };
  }

  async function works(args, stdout, dir) {
    const r = await pc(args, dir);
    assert.equal(r.status, 0, `${r.what}: exit ${r.status}: ${r.stderr}`);
    assert.equal(r.stdout.replace(/\n$/, ''), stdout, `${r.what}: stdout`);
  }

  async function refused(args, errors, dir) {
    const r = await pc(args, dir);
    assert.equal(r.status, 1, `${r.what}: a path in Requires is refused, exit 1, got exit ${r.status} and ${JSON.stringify(r.stdout)}`);
    assert.equal(r.stdout, '', `${r.what}: nothing on stdout`);
    if (!errors.length) assert.equal(r.stderr, '', `${r.what}: nothing on stderr`);
    for (const e of errors) assert.ok(r.stderr.includes(e), `${r.what}: stderr has ${JSON.stringify(e)}: ${r.stderr}`);
  }

  await works(['--cflags', '/home/pr/outside/hidden.pc', 'hidden-sibling'], '-DHIDDEN -DHIDDEN_SIBLING');
  await works(['--modversion', '/home/pr/outside/hidden.pc'], '1');
  await works(['--modversion', 'self'], '1', 'self');

  await refused(['--cflags', 'self'], ["Package '/home/pr/self/self.pc', required by 'self', not found"], 'self');
  await refused(['--cflags', '/home/pr/self/self.pc'], ["Package '/home/pr/self/self.pc', required by 'self', not found"], 'self');
  await refused(['--cflags', 'traversal'], ["Package '../outside/hidden', required by 'traversal', not found"]);
  await refused(['--exists', 'traversal'], []);
  await refused(['--libs', 'private'], ["Package '../outside/hidden', required by 'private', not found"]);
  await refused(['--cflags', 'file'], [
    "Package '/home/pr/inside/../outside/hidden.pc', required by 'file', not found",
    "Package 'hidden-sibling', required by 'file', not found",
  ]);
  await refused(['--cflags', 'alias'], [
    "Package '/alias', required by 'alias', not found",
    "Package './alias', required by 'alias', not found",
  ]);
  console.log('requires-path: a path is refused in Requires and Requires.private (self by absolute path, ../ traversal, ${pcfiledir}/….pc, /alias ./alias), a path on the command line still loads');
}
