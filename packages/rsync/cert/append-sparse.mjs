import { noise } from './lib/interrupt.mjs';

const PREFIX = 262161;

export default async function ({ run, assert, write }) {
  const cwd = '/home/rsas';
  const sh = (script) => run(['bash', '-c', script], { cwd });
  assert.equal((await run(['mkdir', '-p', cwd], { cwd: '/home' })).status, 0);
  await write(`${cwd}/prefix`, noise('rsync append', PREFIX));
  await write(`${cwd}/tail`, noise('rsync tail', 8192));
  const made = await sh('head -c 131075 /dev/zero > gap && mkdir s && cat prefix gap > s/zeros && cat prefix gap tail gap tail > s/data');
  assert.equal(made.status, 0, made.stderr);
  for (const opts of ['--append', '--append --no-whole-file', '--append-verify', '--append-verify --no-whole-file']) {
    const r = await sh(`rm -rf d && mkdir d && cp prefix d/zeros && cp prefix d/data && rsync -a --sparse ${opts} s/ d/; echo "rc=$?"; (cd s && sha256sum *) > want; (cd d && sha256sum *) > got; [ "$(<want)" = "$(<got)" ] && echo same || echo lost`);
    assert.equal(r.stdout, 'rc=0\nsame\n', `rsync -a --sparse ${opts} keeps the data a file already has: ${r.stdout}${r.stderr}`);
  }
  console.log('rsync: --sparse with --append and --append-verify keeps the data a file already has');
}
