import { rows } from '../lib/rows.mjs';

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const row = rows(ctx);
  const denied = (what, why) => `bash: line 1: ulimit: ${what}: cannot modify limit: ${why}`;
  const eperm = 'Operation not permitted';
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    if (user) await addUser({ name: user });
    await row(who, user, 'ulimit -S -n; ulimit -H -n; ulimit -c; ulimit -t; ulimit -v; ulimit -s', '4096 | 4096 | unlimited | unlimited | unlimited | 1024');
    await row(who, user, 'ulimit -S -n 64; ulimit -S -n; ulimit -H -n', '64 | 4096');
    await row(who, user, 'ulimit -S -n 64; echo "$(ulimit -n)"; ( ulimit -n ); bash -c \'ulimit -n\'; exec bash -c \'ulimit -n\'', '64 | 64 | 4096 | 4096');
    await row(who, user, "ulimit -c 0; ulimit -v 100000; ulimit -c; ulimit -v; bash -c 'ulimit -c; ulimit -v'", '0 | 100000 | unlimited | unlimited');
    await row(who, user, 'ulimit -c 100; ulimit -H -c unlimited 2>&1; echo "rc=$?"; ulimit -H -c', `${denied('core file size', eperm)} | rc=1 | 100`);
    await row(who, user, 'ulimit -n 1024; ulimit -n 2048 2>&1; echo "rc=$?"; ulimit -S -n; ulimit -H -n', `${denied('open files', eperm)} | rc=1 | 1024 | 1024`);
    await row(who, user, 'ulimit -H -n 8192 2>&1; echo "rc=$?"; ulimit -H -n', `${denied('open files', eperm)} | rc=1 | 4096`);
    await row(who, user, 'ulimit -S -n 5000 2>&1; echo "rc=$?"; ulimit -S -n', `${denied('open files', 'Invalid argument')} | rc=1 | 4096`);
  }
  const a = await run(['bash', '-c', 'ulimit -S -n 64; ulimit -S -c 0; ulimit -a'], { cwd: '/tmp' });
  assert.deepEqual([a.status, a.stderr], [0, ''], `ulimit -a: ${a.stdout}${a.stderr}`);
  assert.match(a.stdout, /^open files +\(-n\) 64$/m, a.stdout);
  assert.match(a.stdout, /^core file size +\(blocks, -c\) 0$/m, a.stdout);
  assert.match(a.stdout, /^stack size +\(kbytes, -s\) 1024$/m, a.stdout);
  console.log(`ulimit on slicc-kernel ${ctx.kernel.version}, which has no resource limits: each bash keeps its own, as 5.3.0-25 did; $(...) and ( ) keep ulimit -S -n 64, a child bash and exec bash start at 4096; hard limits only go down, for root too; stack size 1024`);
}
