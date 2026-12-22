export default async function fastImport(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'gus' });
  const LINES = [
    ['option git export-pack-edges=edges.list', "option 'export-pack-edges'"],
    ['feature rewrite-submodules-to=sub:marks', "feature 'rewrite-submodules-to'"],
    ['feature rewrite-submodules-from=sub:marks', "feature 'rewrite-submodules-from'"],
  ];
  for (const user of ['root', 'gus']) {
    const sh = (cmd, stdin) => run(['bash', '-c', cmd], { cwd: '/tmp', stdin, ...(user !== 'root' && { user }) });
    const made = await sh('git init -q -b main ~/fi && cd ~/fi && : > marks');
    assert.equal(made.status, 0, `${user}: ${made.stdout}${made.stderr}`);
    for (const [line, named] of LINES) {
      const no = await sh('cd ~/fi && git fast-import --quiet; echo rc=$?; ls', `${line}\n`);
      assert.match(no.stdout, /^rc=[1-9]\d*\n/, `${user}: git fast-import refuses "${line}" in its input (CVE-2026-114466): ${no.stdout}${no.stderr}`);
      assert.ok(no.stderr.includes(`${named} forbidden in input without --allow-unsafe-features`), `${user}: ${no.stderr}`);
      assert.doesNotMatch(no.stdout, /edges\.list/, `${user}: ${no.stdout}`);
    }
    const yes = await sh('cd ~/fi && git fast-import --quiet --allow-unsafe-features; echo rc=$?; ls', LINES.map(([line]) => `${line}\n`).join(''));
    assert.equal(yes.stdout, 'rc=0\nedges.list\nmarks\n', `${user}: all three with --allow-unsafe-features: ${yes.stdout}${yes.stderr}`);
    const plain = await sh(
      'cd ~/fi && git fast-import --quiet && git show main:f',
      'commit refs/heads/main\ncommitter G <g@x> 1700000000 +0000\ndata 3\none\nM 100644 inline f\ndata 6\nhello\n\n',
    );
    assert.equal(plain.status, 0, `${user}: ${plain.stdout}${plain.stderr}`);
    assert.equal(plain.stdout, 'hello\n', `${user}: an ordinary stream imports`);
  }
  console.log('git fast-import: as root and gus, export-pack-edges and rewrite-submodules-to/-from in the input need --allow-unsafe-features; an ordinary stream imports');
}
