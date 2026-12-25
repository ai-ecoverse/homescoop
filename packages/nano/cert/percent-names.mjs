export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const cwd = user === 'root' ? '/root' : '/home/cone';
    const as = { cwd, user };
    const setup = await run(['bash', '-c', 'printf "one\\n" > f.txt; mkdir "20%off"'], as);
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);
    const message = "\\[ Directory '50%done' does not exist \\]";
    const two = await pty(['nano', '-U', 'f.txt', '50%done/a.txt'], {
      ...as,
      steps: [
        { expect: message },
        { write: '\x05' },
        { sleepMs: 300, write: '\x01' },
        { sleepMs: 300, write: '\x1b.' },
        { expect: "\\[ Directory '.*?' does not exist \\]" },
        { sleepMs: 300, write: '\x18' },
        { sleepMs: 300, write: '\x18' },
      ],
    });
    assert.equal(two.status, 0, `${user}: status=${two.status} failed=${JSON.stringify(two.failedStep)}`);
    const shown = [...two.out.matchAll(/\[ (Directory '.*?' does not exist) \]/g)].map((m) => m[1]);
    assert.deepEqual(shown, ["Directory '50%done' does not exist", "Directory '50%done' does not exist"], `${user}: nano shows a name with a % in it as it is, at the start and after a switch to that buffer`);
    const dir = await pty(['nano', 'f.txt', '20%off'], {
      ...as,
      steps: [{ expect: '20%off. is a directory \\]' }, { sleepMs: 300, write: '\x18' }],
    });
    assert.equal(dir.status, 0, `${user}: a directory named 20%off: status=${dir.status} failed=${JSON.stringify(dir.failedStep)}`);
  }
  console.log('percent-names: messages show a name with a % in it as it is, as root and as cone');
}
