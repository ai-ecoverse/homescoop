const CTRL_T = '\x14';
const CTRL_X = '\x18';

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const cwd = user === 'root' ? '/root' : '/home/cone';
    const as = { cwd, user, env: { HOME: cwd } };
    const setup = await run(['bash', '-c', 'printf \'syntax list "\\.list$"\\ncolor red "zzz"\\nformatter sort -o\\nlinter true\\n\' > .nanorc; ls -A /tmp'], as);
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);
    for (const [what, keys] of [
      ['Execute', 'touch ran\r'],
      ['Execute through a pipe', '|sort\r'],
      ['the formatter', '\x0f'],
      ['the linter', '\x19'],
    ]) {
      const reset = await run(['bash', '-c', 'printf "b\\na\\n" > f.list'], as);
      assert.equal(reset.status, 0, reset.stderr);
      const r = await pty(['nano', 'f.list'], {
        ...as,
        steps: [
          { expect: '\\[ Read 2 lines \\]' },
          { write: CTRL_T },
          { expect: 'Command to execute' },
          { write: keys },
          { expect: '\\[ Could not fork: Function not implemented \\]' },
          { write: 'x' },
          { sleepMs: 300, write: '\x0f' },
          { expect: 'Write to File: f\\.list' },
          { write: '\r' },
          { expect: '\\[ Wrote 2 lines \\]' },
          { write: CTRL_X },
        ],
      });
      assert.equal(r.status, 0, `${user}: ${what} says it can't start a program and nano goes on: status=${r.status} failed=${JSON.stringify(r.failedStep)}`);
      const after = await run(['bash', '-c', 'cat f.list; ls ran 2>/dev/null; ls -A /tmp'], as);
      assert.equal(after.stdout, `xb\na\n${setup.stdout}`, `${user}: ${what} leaves the text as it was, and no files behind`);
    }
  }
  console.log('programs: Execute, a pipe, the formatter and the linter each say "Could not fork", and nano goes on with the text unchanged, as root and as cone');
}
