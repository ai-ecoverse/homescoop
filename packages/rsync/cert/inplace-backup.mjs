import { noise } from './lib/interrupt.mjs';

const SIZE = 300000;
const QUOTA = 1000000;

export default async function ({ page, run, addUser, assert, write }) {
  await addUser({ name: 'cone' });
  const cwd = '/home/cone/ib';
  const sh = (script) => run(['bash', '-c', script], { cwd, user: 'cone' });
  const root = async (...argv) => {
    const r = await run(argv, { cwd: '/' });
    assert.equal(r.status, 0, `${argv.join(' ')}: ${r.stderr}`);
  };
  await root('mkdir', '-p', `${cwd}/s`, `${cwd}/d`);
  await write(`${cwd}/old`, noise('rsync old', SIZE));
  await write(`${cwd}/s/f`, noise('rsync new', SIZE + 5));
  await root('chown', '-R', 'cone:', cwd);
  const quota = (bytes) => page.evaluate((n) => window.kernel.users.setQuota('cone', n), bytes);
  await quota(QUOTA);
  try {
    for (const mode of ['--whole-file', '--no-whole-file']) {
      const r = await sh(`rm -rf d/f b; cp old d/f && touch -d @1000000000 d/f || exit 9; rsync -a --inplace ${mode} --backup --backup-dir=${cwd}/b s/ d/; echo "rc=$?"; [ "$(sha256sum < d/f)" = "$(sha256sum < old)" ] && echo kept || echo changed`);
      assert.equal(r.stdout, 'rc=23\nkept\n', `rsync --inplace --backup ${mode} leaves a file alone when its backup can't be written: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /Quota exceeded/, r.stderr);
    }
  } finally {
    await quota(null);
  }
  const r = await sh(`rm -rf b; rsync -a --inplace --no-whole-file --backup --backup-dir=${cwd}/b s/ d/; echo "rc=$?"; [ "$(sha256sum < b/f)" = "$(sha256sum < old)" ] && [ "$(sha256sum < d/f)" = "$(sha256sum < s/f)" ] && echo both`);
  assert.equal(r.stdout, 'rc=0\nboth\n', `with room for the backup the file is updated: ${r.stdout}${r.stderr}`);
  console.log("rsync: --inplace --backup leaves a file alone when its backup can't be written, and exits with 23");
}
