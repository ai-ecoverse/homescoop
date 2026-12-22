import { rows } from './lib/rows.mjs';

const watched = (inner) => `s=$SECONDS; bash -c '${inner}' & p=$!; { sleep 15; kill -KILL $p; } >/dev/null 2>&1 & w=$!; wait $p; echo "rc=$?"; t=$((SECONDS - s)); kill $w 2>/dev/null; [ $t -lt 8 ] || echo "took $t s"`;

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const row = rows(ctx);
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    if (user) await addUser({ name: user });
    await row(who, user, watched('ulimit -S -t 1; while :; do :; done'), "rc=152 | stderr: bash: line 1: PID CPU time limit exceeded bash -c 'ulimit -S -t 1; while :; do :; done'");
    await row(who, user, watched('ulimit -t 1; while :; do :; done'), "rc=137 | stderr: bash: line 1: PID Killed bash -c 'ulimit -t 1; while :; do :; done'");
    await row(who, user, watched('trap "" XCPU; ulimit -S -t 1; ulimit -H -t 2; ulimit -S -t; ulimit -H -t; echo ignoring; while :; do :; done'), `1 | 2 | ignoring | rc=137 | stderr: bash: line 1: PID Killed bash -c 'trap "" XCPU; ulimit -S -t 1; ulimit -H -t 2; ulimit -S -t; ulimit -H -t; echo ignoring; while :; do :; done'`);
    const self = await run(['bash', '-c', 'ulimit -S -t 1; while :; do :; done'], { cwd: '/tmp', ...(user && { user }) });
    assert.deepEqual([self.status, self.signal ?? null, self.stdout, self.stderr], [152, 'SIGXCPU', '', ''], `${who}: bash -c 'ulimit -S -t 1; while :; do :; done' ends by SIGXCPU: ${JSON.stringify(self)}`);
  }
  console.log('ulimit-cpu: a busy bash under ulimit -S -t 1 ends by SIGXCPU (152, "CPU time limit exceeded") about a second in, under ulimit -t 1 (soft = hard) by SIGKILL, and while it ignores SIGXCPU by SIGKILL at its hard limit of 2 s; root and cone');
}
