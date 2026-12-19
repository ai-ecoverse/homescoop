export default async function (ctx) {
  const { run, assert } = ctx;
  const env = { FOO: 'bar baz', BAR: 'x=y' };
  const r = await run(['bash', '-c', 'echo "[$FOO] [$BAR] [${NOPE-unset}]"; printenv FOO BAR'], { cwd: '/tmp', env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '[bar baz] [x=y] [unset]\nbar baz\nx=y\n', `the environment the kernel starts bash with becomes bash's variables, and bash passes it on to its children: ${JSON.stringify(r.stdout + r.stderr)}`);

  const names = ['HOME', 'USER', 'PATH', 'LOGNAME'];
  const outside = await run(['printenv', ...names], { cwd: '/tmp' });
  assert.equal(outside.status, 0, outside.stderr);
  const inside = await run(['bash', '-c', names.map((n) => `printf '%s\\n' "$${n}"`).join('; ')], { cwd: '/tmp' });
  assert.equal(inside.status, 0, inside.stderr);
  assert.equal(inside.stdout, outside.stdout, `bash's ${names.join(', ')} are the kernel's, as printenv sees them, and not bash's own defaults: ${JSON.stringify({ bash: inside.stdout, printenv: outside.stdout })}`);

  const child = await run(
    [
      'bash',
      '-c',
      [
        `FOO=one bash -c 'echo "a=[$FOO]"'`,
        `export A=two; bash -c 'echo "b=[$A]"'`,
        `f() { echo "c=[fn $1]"; }; export -f f; bash -c 'f three'`,
        `unset A; bash -c 'echo "d=[\${A-unset}]"'`,
        `env -u FOO bash -c 'echo "e=[\${FOO-unset}]"'`,
        `export -n BAR; bash -c 'echo "f=[\${BAR-unset}]"'`,
      ].join('; '),
    ],
    { cwd: '/tmp', env },
  );
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, 'a=[one]\nb=[two]\nc=[fn three]\nd=[unset]\ne=[unset]\nf=[unset]\n', `a child bash starts with what its parent exports: an assignment, export, export -f, and not what unset, env -u or export -n took away: ${JSON.stringify(child.stdout + child.stderr)}`);
  console.log('environ: bash -c sees the kernel\'s environment (FOO, HOME, USER, PATH, LOGNAME as printenv does) and passes it on; a child bash gets FOO=one, export A, export -f f, and not what unset, env -u or export -n removed');
}
