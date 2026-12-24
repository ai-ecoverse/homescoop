const CTRL_O = '\x0f';
const CTRL_X = '\x18';
const CTRL_E = '\x05';

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const cwd = user === 'root' ? '/root/nano' : '/home/cone/nano';
    const as = { cwd, user };
    const go = (argv, o = {}) => run(argv, { ...as, ...o });
    const mk = await run(['mkdir', '-p', cwd], { cwd: '/', user });
    assert.equal(mk.status, 0, `${user}: mkdir stderr=${mk.stderr}`);
    const bytes = async (f) => {
      const r = await go(['base64', '-w0', f]);
      assert.equal(r.status, 0, `${user}: read ${f}: ${r.stderr}`);
      return Buffer.from(r.stdout, 'base64').toString('latin1');
    };

    const ver = await go(['nano', '--version']);
    assert.equal(ver.status, 0);
    assert.match(ver.stdout, /^ GNU nano, version 9\.4$/m, `${user}: --version`);
    assert.match(ver.stdout, /Compiled options: .*--enable-utf8/);

    const help = await go(['nano', '--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^Usage: nano \[OPTIONS\] \[\[\+LINE\[,COLUMN\]\] FILE\]\.\.\.$/m);
    assert.match(help.stdout, /^ -L +--nonewlines +Don't add an automatic newline$/m);

    const notty = await go(['nano', 'x.txt']);
    assert.equal(notty.status, 1, `${user}: non-tty rc=${notty.status}`);
    assert.equal(notty.stderr, 'Standard output is not a terminal\n');
    assert.notEqual((await go(['test', '-e', 'x.txt'])).status, 0, `${user}: the non-tty run created x.txt`);

    const created = await pty(['nano', 'new.txt'], {
      ...as,
      steps: [
        { expect: '\\[ New File \\]' },
        { write: 'hello nano\rsecond line' },
        { sleepMs: 200, write: CTRL_O },
        { expect: 'Write to File: new\\.txt' },
        { write: '\r' },
        { expect: '\\[ Wrote 2 lines \\]' },
        { write: CTRL_X },
      ],
    });
    assert.equal(created.status, 0, `${user}: new file status=${created.status} failed=${JSON.stringify(created.failedStep)}`);
    assert.equal(await bytes('new.txt'), 'hello nano\nsecond line\n');

    const w = await go(['bash', '-c', 'cat > edit.txt'], { stdin: 'first\nsecond\n' });
    assert.equal(w.status, 0);
    const edited = await pty(['nano', 'edit.txt'], {
      ...as,
      steps: [
        { expect: '\\[ Read 2 lines \\]' },
        { write: `${CTRL_E} grün` },
        { sleepMs: 200, write: CTRL_O },
        { expect: 'Write to File: edit\\.txt' },
        { write: '\r' },
        { expect: '\\[ Wrote 2 lines \\]' },
        { write: CTRL_X },
      ],
    });
    assert.equal(edited.status, 0, `${user}: edit status=${edited.status} failed=${JSON.stringify(edited.failedStep)}`);
    assert.equal(await bytes('edit.txt'), Buffer.from('first grün\nsecond\n').toString('latin1'));

    const discarded = await pty(['nano', 'edit.txt'], {
      ...as,
      steps: [
        { expect: '\\[ Read 2 lines \\]' },
        { write: 'scratch ' },
        { sleepMs: 200, write: CTRL_X },
        { expect: 'Save modified buffer\\?' },
        { write: 'n' },
      ],
    });
    assert.equal(discarded.status, 0, `${user}: discard status=${discarded.status} failed=${JSON.stringify(discarded.failedStep)}`);
    assert.equal(await bytes('edit.txt'), Buffer.from('first grün\nsecond\n').toString('latin1'));
  }
  console.log('checklist: --version, --help, the refusal without a terminal, a new file, an edited file and a discarded edit, as root and as cone');
}
