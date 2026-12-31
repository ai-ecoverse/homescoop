export default async function (ctx) {
  const { run, write, assert } = ctx;
  await ctx.addUser({ name: 'mina' });
  const D = '/bloodnames/sub';
  const source = (word) => `pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    std.sys.Stdio.write_out("${word}\\n")?
}
`;
  await write('/which.blood', source('root'));
  await write(`${D}/which.blood`, source('here'));
  await write(`${D}/secret.blood`, source('secret-7731'));
  // Prints the file name given in the working directory and in /.
  await write(`${D}/cat.blood`, `pub fn main() fails { std.sys.IoError, std.Malformed } {
    provide { std.sys.Host } {
        for a in std.os.args() { std.sys.Stdio.write_out(std.sys.Fs.read_text(a)?)? }
    }
}
`);
  await write('/bloodword', 'root\n');
  await write(`${D}/bloodword`, 'here\n');
  const setup = await run(['bash', '-c', `chmod 600 ${D}/secret.blood`], { cwd: '/' });
  assert.equal(setup.status, 0, setup.stderr);
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-2000)}\n--- stderr\n${r.stderr.slice(-2000)}`;

  for (const user of [undefined, 'mina']) {
    const who = user ?? 'root';
    const sh = (script) => run(['bash', '-c', script], { cwd: D, ...(user && { user }) });
    for (const [name, want] of [['which.blood', 'here\n'], ['/which.blood', 'root\n'], ['../../which.blood', 'root\n']]) {
      const r = await sh(`PWD=/tmp blood run ${name}`);
      assert.equal(r.stdout, want, `${who}: blood run ${name}: ${out(r)}`);
    }
    const names = await sh('blood run cat.blood -- bloodword /bloodword ../../bloodword');
    assert.equal(names.stdout, 'here\nroot\nroot\n', `${who}: a program's names: ${out(names)}`);
  }

  const secret = await run(['bash', '-c', 'blood run secret.blood'], { cwd: D, user: 'mina' });
  assert.notEqual(secret.status, 0, out(secret));
  assert.doesNotMatch(secret.stdout + secret.stderr, /secret-7731/, out(secret));
  const P = '/bloodnames/pkg';
  await write(`${P}/package.blood`, 'Package {\n    name: "pkg"\n    version: "0.1.0"\n    entry: "pkg.main"\n}\n');
  await write(`${P}/main.blood`, `namespace pkg\n\n${source('built')}`);
  const own = await run(['chown', '-R', 'mina', P], { cwd: '/' });
  assert.equal(own.status, 0, own.stderr);
  const built = await run(['bash', '-c', 'blood build -o /tmp/bloodout && /tmp/bloodout && stat -c %U /tmp/bloodout'], { cwd: P, user: 'mina' });
  assert.equal(built.status, 0, out(built));
  assert.ok(built.stdout.endsWith('built\nmina\n'), out(built));
  const denied = await run(['bash', '-c', 'blood build -o /bloodout'], { cwd: P, user: 'mina' });
  assert.notEqual(denied.status, 0, out(denied));
  // EACCES, by its number.
  assert.match(denied.stdout + denied.stderr, /\/bloodout\nerrno 13\n/, out(denied));
  const there = await run(['bash', '-c', 'test -e /bloodout'], { cwd: '/' });
  assert.equal(there.status, 1, '/bloodout was written');
}
