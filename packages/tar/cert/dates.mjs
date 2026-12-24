const SETUP = "rm -rf /tmp/tar-dates && mkdir /tmp/tar-dates && cd /tmp/tar-dates && echo old > old && echo new > new && touch -d '2024-02-29 12:34:56 UTC' old && touch -d '2024-08-01 00:00:00 UTC' new";
const LIST = "tar --utc -tvf a.tar | { while read -r a b c d e f; do echo $d $e $f; done; }";
const ROWS = [
  ["tar --mtime='2024-07-01 12:00 UTC' -cf a.tar old && " + LIST, '2024-07-01 12:00 old\n'],
  ["tar --mtime=2024-07-01 -cf a.tar old && " + LIST, '2024-07-01 00:00 old\n'],
  ["tar --mtime='2024-07-01 +2 days' -cf a.tar old && " + LIST, '2024-07-03 00:00 old\n'],
  ["tar --mtime=yesterday -cf a.tar old && tar -tf a.tar", 'old\n'],
  ["tar --clamp-mtime --mtime='2024-07-01 12:00 UTC' -cf a.tar old new && " + LIST, '2024-02-29 12:34 old\n2024-07-01 12:00 new\n'],
  ["tar --newer-mtime='2024-07-01 12:00:00 UTC' -cf a.tar old new 2>/dev/null; tar -tf a.tar", 'new\n'],
  ["tar --newer='2024-07-01 12:00:00 UTC' -cf a.tar old new && tar -tf a.tar", 'old\nnew\n'],
  ["tar --after-date='2024-07-01 12:00:00 UTC' -cf a.tar old new && tar -tf a.tar", 'old\nnew\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = (script) => run(['bash', '-c', script], { cwd: '/tmp', env: { TZ: 'UTC' } });
  const setup = await sh(SETUP);
  assert.equal(setup.status, 0, setup.stderr);
  for (const [script, out] of ROWS) {
    const r = await sh(`cd /tmp/tar-dates && rm -f a.tar; ${script}`);
    assert.deepEqual([r.stdout, r.status], [out, 0], `tar with a date: ${script}: ${r.stderr}`);
  }
  console.log(`tar with a date: ${ROWS.length} commands with --mtime, --clamp-mtime, --newer-mtime, --newer and --after-date`);
}
