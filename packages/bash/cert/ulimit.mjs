import { rows } from './lib/rows.mjs';

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const row = rows(ctx);
  const eperm = (what) => `bash: line 1: ulimit: ${what}: cannot modify limit: Operation not permitted`;
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    if (user) await addUser({ name: user });
    await row(who, user, "ulimit -S -n 64; bash -c 'ulimit -n'", '64');
    await row(who, user, 'ulimit -S -n 64; echo "$(ulimit -n)"; ( ulimit -n ); bash -c \'bash -c "ulimit -n"\'; exec bash -c \'ulimit -n\'', '64 | 64 | 64 | 64');
    await row(who, user, "ulimit -c 0; ulimit -v 100000; ulimit -c; ulimit -v; bash -c 'ulimit -c; ulimit -v'", '0 | 100000 | 0 | 100000');
    await row(who, user, 'ulimit -c 100; ulimit -H -c unlimited 2>&1; echo "rc=$?"; ulimit -H -c', user ? `${eperm('core file size')} | rc=1 | 100` : 'rc=0 | unlimited');
    await row(who, user, 'ulimit -n 1024; bash -c \'ulimit -H -n; ulimit -H -n 2048 2>&1; echo "rc=$?"; ulimit -H -n\'', user ? `1024 | ${eperm('open files')} | rc=1 | 1024` : '1024 | rc=0 | 2048');
    await row(who, user, 'ulimit -H -n 8192 2>&1; echo "rc=$?"; ulimit -H -n', `${eperm('open files')} | rc=1 | 4096`);
    await row(who, user, 'ulimit -S -n 5000 2>&1; echo "rc=$?"; ulimit -S -n', 'bash: line 1: ulimit: open files: cannot modify limit: Invalid argument | rc=1 | 4096');
    await row(who, user, 'ulimit -S -n; ulimit -H -n; ulimit -c; ulimit -t; ulimit -v; ulimit -s', '4096 | 4096 | unlimited | unlimited | unlimited | 8192');
  }
  const a = await run(['bash', '-c', 'ulimit -S -n 64; ulimit -S -c 0; ulimit -a'], { cwd: '/tmp' });
  assert.equal(a.status, 0, `${a.stdout}${a.stderr}`);
  assert.match(a.stdout, /^open files +\(-n\) 64$/m, a.stdout);
  assert.match(a.stdout, /^core file size +\(blocks, -c\) 0$/m, a.stdout);
  console.log('ulimit: limits live in the kernel: a child bash, $(...), ( ), exec and a nested bash see ulimit -S -n 64; -c 0 and -v 100000 are kept and inherited; root raises a hard limit, cone gets EPERM, also in a child; open files stop at 4096 for both');
}
