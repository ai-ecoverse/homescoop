const host = process.env.R53_HOST ?? 'sync';
export const kernelOptions = { users: 'enforce', ...(host === 'async' && { blocking: 'async' }) };

const RAN = 'handler ran 1';
const LATER = `0 after the other thread, ${RAN}`;
const INTERRUPTED = `Interrupted system call before the other thread, ${RAN}`;
const both = (flags, now, published = now) => ['sem_wait', 'sem_timedwait'].map((call) => [`${call}${flags}`, now, published]);

const SEM = [
  ...both('', INTERRUPTED, LATER),
  ...both(', SA_RESTART', LATER),
  ...both(', second thread', INTERRUPTED, LATER),
  ...both(', SA_RESTART, second thread', LATER),
  ...both(', SA_RESTART, another handler without it', LATER),
  ...both(', blocked', '0 after the other thread, handler ran 0'),
];
const OTHERS = [
  ...['pthread_mutex_lock', 'pthread_mutex_timedlock', 'pthread_rwlock_rdlock', 'pthread_rwlock_wrlock', 'pthread_cond_wait'].map((call) => [call, LATER]),
  ['pthread_cond_timedwait', `Operation timed out after the other thread, ${RAN}`],
  ['pthread_join', LATER],
  ['its result', '42, handler ran before the end: 1'],
];
const ZERO = [
  ['wait of 1 ns', 'Operation timed out'],
  ['wait of 0 ns, other value', 'Resource temporarily unavailable'],
  ['wait of 0 ns', 'Operation timed out', null],
  ['sem_timedwait until now', '2000 of 2000 time out', null],
  ['pthread_cond_timedwait until now', '2000 of 2000 time out', null],
];

export default async function ({ assert, run, variant, kernelVersion }) {
  const baseline = process.env.R53_BASELINE === '1';
  let rows = 0;
  for (const [mode, table] of [['sem', SEM], ['others', OTHERS], ['zero', ZERO]]) {
    const r = await run(['r53', mode], { cwd: '/tmp' });
    const want = table.map(([row, now, published = now]) => [row, baseline ? published : now]).filter(([, value]) => value !== null).map(([row, value]) => `${row}: ${value}`);
    const hangs = baseline && mode === 'zero';
    assert.deepEqual(r.stdout.trimEnd().split('\n'), [...want, ...(hangs ? [] : ['r53 done'])], `${mode}: ${r.stderr}`);
    assert.equal(r.status, hangs ? 142 : 0, `${mode}: ${r.stderr}`);
    rows += table.length;
  }
  console.log(`r53${baseline ? ' baseline' : ''} (${variant}, slicc-kernel ${kernelVersion}, ${host} host): ${baseline ? 'no wait for a semaphore is interrupted, and a wait of 0 ns never ends' : `${rows} rows`}`);
}
