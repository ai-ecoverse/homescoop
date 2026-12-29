export default async function ({ run, assert }) {
  const cwd = '/home/rsdu';
  const sh = (script) => run(['bash', '-c', script], { cwd });
  assert.equal((await run(['mkdir', '-p', cwd], { cwd: '/home' })).status, 0);
  const suffix = `--backup --suffix=${'x'.repeat(8192)}`;
  for (const [opts, says] of [
    [`--delay-updates --partial-dir=${cwd}/missing/partial`, /Unable to create partial-dir/],
    [`--delay-updates ${suffix}`, /backup filename too long/],
    [`--inplace ${suffix}`, /backup filename too long/],
    [`--inplace --no-whole-file ${suffix}`, /backup filename too long/],
  ]) {
    const what = `rsync -a ${opts.replace(/x{99,}/, '<8192 x>')}`;
    const r = await sh(`rm -rf s d && mkdir s d && echo new contents > s/f && echo old > d/f && touch -d @1000000000 d/f || exit 9; rsync -a ${opts} s/ d/; echo "rc=$?"; cat d/f`);
    assert.equal(r.stdout, 'rc=23\nold\n', `${what} exits with 23 when it discards an update: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, says, `${what}: ${r.stderr}`);
  }
  console.log('rsync: exit code 23 when an update is discarded');
}
