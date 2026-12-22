import { rows } from './lib/rows.mjs';

export default async function (ctx) {
  const { addUser } = ctx;
  const row = rows(ctx);
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    if (user) await addUser({ name: user });
    await row(who, user, 'ulimit -n 10; n=0; for i in $(seq 3 22); do eval "exec $i</dev/null" || break; n=$((n+1)); done; echo "opened $n"', 'opened 7 | stderr: bash: line 1: /dev/null: No file descriptors available');
    await row(who, user, 'ulimit -n 10; exec 12</dev/null; echo "rc=$?"', 'rc=1 | stderr: bash: line 1: 12: Bad file descriptor');
    await row(who, user, 'd=/tmp/nofile-$(id -u); mkdir -p $d; cd $d; touch $(seq 20); ulimit -n 10; paste $(seq 20) >/dev/null; echo "rc=$?"', 'rc=1 | stderr: paste: 8: No file descriptors available');
    await row(who, user, 'f=/tmp/fd20-$(id -u); echo kept > $f; exec 20<$f; ulimit -n 10; read -r -u 20 x; echo "$x"', 'kept');
  }
  console.log('ulimit-nofile: under ulimit -n 10 bash opens fds 3 to 9 and the eighth is EMFILE (No file descriptors available), exec 12< is EBADF, a paste child fails on its eighth file, and fd 20 opened before the limit stays readable; root and cone');
}
