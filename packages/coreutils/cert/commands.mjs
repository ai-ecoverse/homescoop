const GONE = ['chcon', 'runcon'];
const NOT_LISTED = ['coreutils', 'ginstall'];
const NO_VERSION = ['test'];
const PROGRAMS = 102;

export default async function (ctx) {
  const { run, assert } = ctx;
  const manifest = (ctx.installed || []).find((m) => m.name === ctx.npmName);
  assert.ok(manifest, `${ctx.npmName} is among the installed tarballs`);
  const commands = manifest?.slicc?.commands || {};
  for (const name of GONE) {
    assert.ok(!(name in commands), `slicc.commands has no ${name}: the build has no SELinux, so the binary answers "coreutils: unknown program '${name}'" (homescoop#2430)`);
  }

  const list = await run(['coreutils', '--list'], { cwd: '/tmp' });
  assert.equal(list.status, 0, `coreutils --list: rc=${list.status} ${list.stderr}`);
  const listed = list.stdout.trim().split('\n');
  assert.deepEqual(
    Object.keys(commands).filter((name) => !NOT_LISTED.includes(name)).sort(),
    [...listed].sort(),
    `slicc.commands has every program of coreutils --list and nothing else but ${NOT_LISTED.join(' and ')}`,
  );
  for (const name of NOT_LISTED) assert.ok(name in commands, `slicc.commands has ${name}`);
  assert.equal(listed.length, PROGRAMS, `coreutils --list has the ${PROGRAMS} programs of 9.12`);
  for (const name of listed.filter((n) => !NO_VERSION.includes(n))) {
    const r = await run([name, '--version'], { cwd: '/tmp' });
    assert.match(r.stdout, /^\S+ \((GNU )?coreutils\) /, `${name} --version: rc=${r.status} ${r.stdout}${r.stderr}`);
  }
  for (const name of GONE) {
    const r = await run(['coreutils', `--coreutils-prog=${name}`, '--version'], { cwd: '/tmp' });
    assert.equal(r.status, 1, `coreutils --coreutils-prog=${name}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, `coreutils: unknown program '${name}'\n`, `${name} is not built, so it stays out of slicc.commands`);
  }

  const direct = await run(['[', '1', '=', '1', ']'], { cwd: '/tmp' });
  assert.equal(direct.status, 0, `the kernel runs [ 1 = 1 ] as a command (base-sweep's invocation): rc=${direct.status} ${direct.stderr}`);
  const script = [
    'test -x /usr/bin/[ && echo "listed=0"',
    '/usr/bin/[ 1 = 1 ]; echo "path=$?"',
    '/usr/bin/[ 1 = 2 ]; echo "path-false=$?"',
    'env [ 1 = 1 ]; echo "env=$?"',
    'env [ 1 = 2 ]; echo "env-false=$?"',
  ].join('; ');
  const bracket = await run(['bash', '-c', script], { cwd: '/tmp' });
  assert.equal(bracket.stdout, 'listed=0\npath=0\npath-false=1\nenv=0\nenv-false=1\n', `[ by path and through env (not bash's builtin): ${bracket.stdout}${bracket.stderr}`);
  assert.equal(bracket.stderr, '', `[ by path and through env: nothing on stderr: ${bracket.stderr}`);
  console.log(`commands: ${Object.keys(commands).length} slicc.commands checked against coreutils --list (${GONE.join(' and ')} must not be there); [ checked by name, by path and through env`);
}
