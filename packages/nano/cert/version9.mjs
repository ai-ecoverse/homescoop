const CTRL_X = '\x18';
const text = (out) => out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b[()][A-Z0-9]/g, '');

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const cwd = user === 'root' ? '/root' : '/home/cone';
    const as = { cwd, user, env: { HOME: cwd } };
    const sh = (script) => run(['bash', '-c', script], as);
    const setup = await sh('printf "0123456789abcdefghij\\nABCDEFGHIJKLMNOPQRST%s\\n" "$(printf "%040d" 0)" > wide.txt; printf "other text\\n" > other.txt; printf "a\\rb\\r" > mac.txt; rm -f .nanorc');
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);

    const view = async (what, argv, keys) => {
      const r = await pty(argv, {
        ...as,
        cols: 40,
        steps: [{ expect: '\\[ Read ' }, { write: keys }, { sleepMs: 400, resize: [42, 24] }, { sleepMs: 600, write: CTRL_X }, { sleepMs: 200, write: CTRL_X }],
      });
      assert.equal(r.status, 0, `${user}: ${what}: status=${r.status} failed=${JSON.stringify(r.failedStep)}`);
      return text(r.out.slice(r.out.lastIndexOf('GNU nano')));
    };
    const right = await view('M->', ['nano', 'wide.txt'], '\x1b>');
    assert.match(right, /<9abcdefghij/, `${user}: M-> scrolls the view to the right`);
    assert.doesNotMatch(right, /01234567|ABCDEFGH/, `${user}: M-> scrolls every line`);
    const back = await view('M-> and M-<', ['nano', 'wide.txt'], '\x1b>\x1b<');
    assert.match(back, /0123456789abcdefghij/, `${user}: M-< scrolls the view back`);
    const end = await view('the end of a long line', ['nano', 'wide.txt'], '\x1b[B\x05');
    assert.doesNotMatch(end, /0123456789/, `${user}: every line scrolls with the cursor`);
    const solo = await view('--solosidescroll', ['nano', '--solosidescroll', 'wide.txt'], '\x1b[B\x05');
    assert.match(solo, /0123456789abcdefghij/, `${user}: with --solosidescroll only the cursor's line scrolls`);
    const next = await pty(['nano', 'wide.txt', 'other.txt'], {
      ...as,
      steps: [{ expect: '0123456789abcdefghij' }, { write: '\x1b.' }, { expect: 'other text' }, { write: '\x1b,' }, { expect: '0123456789abcdefghij' }, { write: CTRL_X }, { sleepMs: 200, write: CTRL_X }],
    });
    assert.equal(next.status, 0, `${user}: M-. and M-, switch between buffers: status=${next.status} failed=${JSON.stringify(next.failedStep)}`);

    const mac = await view('a lone carriage return', ['nano', 'mac.txt'], '');
    assert.match(mac, /a\^Mb\^M/, `${user}: a lone carriage return is shown as ^M, not taken as a line end`);

    const piped = await pty(['bash', '-c', 'nano f.txt > out.txt; echo "rc=$?"'], as);
    assert.match(piped.out, /^Standard output is not a terminal\r\nrc=1\r\n$/, `${user}: nano needs a terminal for its output`);

    const rc = await sh('printf "set modernbindings\\n" > .nanorc');
    assert.equal(rc.status, 0, rc.stderr);
    const modern = await pty(['nano', 'wide.txt'], { ...as, steps: [{ expect: '\\[ Read 2 lines \\]' }, { write: 'x\x13' }, { expect: '\\[ Wrote 2 lines \\]' }, { write: '\x11' }] });
    assert.equal(modern.status, 0, `${user}: with 'set modernbindings' in ~/.nanorc, ^S saves and ^Q quits: status=${modern.status} failed=${JSON.stringify(modern.failedStep)}`);
    assert.match((await sh('head -1 wide.txt')).stdout, /^x0123/, `${user}: ^S saved the edit`);
  }
  console.log('version9: sideways scrolling, buffer keys, lone carriage returns, the output check and modernbindings as in nano 9.4, as root and as cone');
}
