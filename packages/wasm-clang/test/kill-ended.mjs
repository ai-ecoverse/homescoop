export default async function ({ assert, run, kernelVersion }) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(kernelVersion);
  assert.ok(m, `the kernel's version ${JSON.stringify(kernelVersion)} is not x.y.z`);
  const [major, minor, patch] = m.slice(1).map(Number);
  const linux = major > 1 || minor > 224 || (minor === 224 && patch >= 1);
  const ended = linux ? '0 -' : '-1 No such process';
  const r = await run(['kill-ended'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `kill-ended: rc=${r.status}\n${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trimEnd().split('\n'), [
    `ended child, 0: ${ended}`,
    `ended child, TERM: ${ended}`,
    `ended child, KILL: ${ended}`,
    `ended child, TERM in a thread: ${ended}`,
    'waitpid: the child 7',
    'waited for, 0: -1 No such process',
  ], `a child that has ended but hasn't been waited for, on slicc-kernel ${kernelVersion}`);
  console.log(`kill-ended (slicc-kernel ${kernelVersion}): kill of a child that has ended ${linux ? 'succeeds until it is waited for, as on Linux' : 'is ESRCH before it is waited for, as on kernels before 1.224.1'}`);
}
