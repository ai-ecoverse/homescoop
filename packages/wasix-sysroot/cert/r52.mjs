export const build = { asyncify: true };
export const kernelOptions = { users: 'enforce' };

const HELD_SINCE = '1.228.0';
const NONE = '0 in the first thread, 0 in another, SI_USER';
const FIRST = '1 in the first thread, 0 in another, SI_TKILL from us';
const PROCESS = '1 in the first thread, 0 in another, SI_USER from us';
const OTHER = '0 in the first thread, 1 in another, SI_TKILL from us';
const errors = (who) => [`${who} thread`, 'raise(0) 0, raise(65) -1 Invalid argument, pthread_kill(first, 0) 0, pthread_kill(first, 65) Invalid argument'];

const BASIC = [
  errors('first'),
  errors('second'),
  ['pthread_kill to the first thread by itself', `0, ${FIRST}`, `0, ${PROCESS}`],
  ['pthread_kill to the first thread by another', FIRST, PROCESS],
  ['pthread_kill, blocked, no other thread', `pending 1, meanwhile ${NONE}`],
  ['after unblocking', FIRST, PROCESS],
  ['raise in the first thread', '200 of 200 before it returns, 200 in the first thread, 0 in another, SI_TKILL from us', '200 of 200 before it returns, 200 in the first thread, 0 in another, SI_USER from us'],
  ['forked child', 'raise 0 1, pthread_kill 0 1, 2 in the first thread, 0 in another, SI_TKILL from us'],
];
const SECOND = [
  ['raise in a second thread', '200 of 200 before it returns'],
  ['in all', '0 in the first thread, 200 in another, SI_TKILL from us'],
  ['raise in a second thread that blocks it', `pending 1, meanwhile ${NONE}`],
  ['after unblocking', OTHER],
];
const HELD = [
  ['blocked, sent by itself', `pending 1, in the other thread 0, meanwhile ${NONE}`],
  ['after unblocking', FIRST],
  ['blocked, sent by another', `pending 1, in the other thread 0, meanwhile ${NONE}`],
  ['after unblocking', FIRST],
  ['SIGTERM without a handler, blocked', 'alive, pending 1'],
];
const RANDOM = ['first', 'second'].map((who) => [`random bytes after fork in the ${who} thread`, 'the child has its own']);
const ENDS = [['ABRT', 6, 134], ['TERM', 15, 143], ['KILL', 9, 137], ['INT', 2, 130], ['SEGV', 11, 139], ['PIPE', 13, 141], ['CHLD', 17, 0]];
const STOPS = [['STOP', 19], ['TSTP', 20]];

const since = (version, want) => {
  const [a, b] = [version, want].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at < 0 || a[at] > b[at];
};

export default async function ({ assert, run, pty, variant, kernelVersion }) {
  const baseline = process.env.R52_BASELINE === '1';
  let rows = 0;
  const table = async (mode, list) => {
    const r = await run(['r52', mode], { cwd: '/tmp' });
    const want = [...list.map(([row, linux, published]) => `${row}: ${baseline ? published ?? linux : linux}`), 'r52 done'];
    assert.deepEqual(r.stdout.trimEnd().split('\n'), want, `${mode}: ${r.stderr}`);
    assert.equal(r.status, 0, mode);
    rows += list.length;
  };
  await table('basic', BASIC);
  if (baseline) {
    const r = await run(['r52', 'second'], { cwd: '/tmp' });
    assert.match(r.stdout, /^raise in a second thread: (?!200 )\d+ of 200 before it returns\n/, r.stdout);
    console.log(`r52 baseline (${variant}, slicc-kernel ${kernelVersion}): raise() signals the process, and so does pthread_kill() to the first thread`);
    return;
  }
  await table('second', SECOND);
  await table('random', RANDOM);
  const held = since(kernelVersion, HELD_SINCE);
  if (held) await table('held', HELD);

  for (const who of ['first', 'second']) {
    for (const [how, sig, status] of [['abort', 6, 134], ...['raise', 'kill'].flatMap((how) => ENDS.map(([, sig, status]) => [how, sig, status]))]) {
      const r = await run(['bash', '-c', `r52 die ${how} ${sig} ${who}; echo "status $?"`], { cwd: '/tmp' });
      assert.equal(r.stdout, `start\n${status ? '' : 'went on\n'}status ${status}\n`, `${how} ${sig}, ${who} thread: ${r.stderr}`);
      rows++;
    }
    for (const how of ['raise', 'kill']) {
      for (const [name, sig] of STOPS) {
        const t = await pty(['bash', '--norc', '--noediting', '-i'], {
          cwd: '/tmp',
          env: { PS1: '$ ' },
          steps: [{ expect: '\\$ ' }, { write: `r52 die ${how} ${sig} ${who}\n` }, { expect: 'Stopped' }, { expect: '\\$ ' }, { write: 'echo "status $?"\n' }, { expect: `status ${128 + sig}` }, { write: 'fg\n' }, { expect: 'went on' }, { write: 'exit\n' }],
        });
        assert.ok(!t.failedStep, `${how} SIG${name}, ${who} thread: stuck at ${JSON.stringify(t.failedStep)}: ${t.out}`);
        rows++;
      }
    }
  }
  console.log(`r52 (${variant}, slicc-kernel ${kernelVersion}): ${rows} rows${held ? '' : '; this kernel gives a signal for the first thread to the process'}`);
}
