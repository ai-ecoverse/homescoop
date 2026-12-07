const GONE = ['chcon', 'runcon'];

export default async function (ctx) {
  const { run, assert } = ctx;
  const manifest = (ctx.installed || []).find((m) => m.name === ctx.npmName);
  assert.ok(manifest, `${ctx.npmName} is among the installed tarballs`);
  const commands = manifest?.slicc?.commands || {};
  for (const name of GONE) {
    assert.ok(!(name in commands), `slicc.commands has no ${name}: the build has no SELinux, so the binary answers "coreutils: unknown program '${name}'" (homescoop#2430)`);
  }

  const help = await run(['coreutils', '--help'], { cwd: '/tmp' });
  assert.equal(help.status, 0, `coreutils --help: rc=${help.status} ${help.stderr}`);
  const listed = /Built-in programs:\n([^\n]+)\n/.exec(help.stdout)?.[1].trim().split(/\s+/) || [];
  assert.ok(listed.includes('ls') && listed.includes('['), `coreutils --help lists its built-in programs: ${help.stdout}`);
  const unbuilt = Object.entries(commands)
    .filter(([name, c]) => name !== 'coreutils' && !listed.includes(c.argv0 || name))
    .map(([name, c]) => (c.argv0 && c.argv0 !== name ? `${name} (argv0 ${c.argv0})` : name));
  assert.deepEqual(unbuilt, [], `every slicc.commands entry is a program coreutils --help lists as built in: ${listed.join(' ')}`);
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
  console.log(`commands: ${Object.keys(commands).length} slicc.commands checked against coreutils --help (${GONE.join(' and ')} must not be there); [ checked by name, by path and through env`);
}
