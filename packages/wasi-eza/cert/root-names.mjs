const PASSABLE = '/ezashut';
const CWD = `${PASSABLE}/sub`;
const LONG = ['-l', '-B', '--no-permissions', '--no-user', '--no-time', '--color=never'];

export default async function (ctx) {
  const { run, write, addUser, assert } = ctx;
  for (const [path, size] of [
    ['/ezaboth.txt', 1], [`${CWD}/ezaboth.txt`, 2], [`${CWD}/ezahere.txt`, 3], ['/tmp/ezaboth.txt', 4],
  ]) await write(path, 'x'.repeat(size));
  await addUser({ name: 'ezauser' });
  const setup = await run(['bash', '-c', `chown 0:0 ${PASSABLE} && chmod 711 ${PASSABLE} && chmod 755 ${CWD}`], { cwd: '/' });
  assert.equal(setup.status, 0, setup.stderr);

  const wrong = [];
  let rows = 0;
  for (const user of [undefined, 'ezauser']) {
    for (const PWD of [CWD, '', '/', '/tmp', '/ezanone']) {
      const row = async (args, status, matches) => {
        const r = await run(['eza', ...args], { cwd: CWD, env: { PWD }, ...(user && { user }) });
        rows++;
        if (r.status !== status || !matches(r)) {
          wrong.push(`${user ?? 'root'}, PWD=${JSON.stringify(PWD)}: eza ${args.at(-1)}: rc=${r.status} ${JSON.stringify(r.stdout + r.stderr)}`);
        }
      };
      const size = (path, n) => row([...LONG, path], 0, (r) => r.stdout === `${n} ${path}\n` && r.stderr === '');
      await row(['-1', '/'], 0, (r) => {
        const names = r.stdout.split('\n');
        return ['dev', 'home', 'tmp', 'ezashut', 'ezaboth.txt'].every((n) => names.includes(n)) && !names.includes('ezahere.txt');
      });
      await size('/ezaboth.txt', 1);
      await size('ezaboth.txt', 2);
      await size('/tmp/ezaboth.txt', 4);
      await size('../../ezaboth.txt', 1);
      await row(['-1', '.'], 0, (r) => r.stdout === 'ezaboth.txt\nezahere.txt\n');
      await row([...LONG, '/ezahere.txt'], 2, (r) => r.stdout === '' && r.stderr === '"/ezahere.txt": No such file or directory (os error 44)\n');
      if (user) await row(['-1', '..'], 0, (r) => (r.stdout + r.stderr).startsWith('Permission denied: ..'));
      else await row(['-1', '..'], 0, (r) => r.stdout === 'sub\n');
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${rows} rows, root and a user below a folder with mode 711: eza / is the root and /name its file, whatever PWD says`);
}
