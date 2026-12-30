const LIMIT = 3;
const STARTS = [0, 0.25, 0.5, 0.75];

export default async function timeout(ctx) {
  const { assert, hostUser, published, run } = ctx;
  const peer = `${hostUser}@sshd.cert.internal`;

  const idle = async (ssh) => {
    const script = [
      'for start in "$@"; do (',
      '  sleep $start; out=/tmp/timeout.$start; from=${EPOCHREALTIME/./}; ready= first= last=',
      `  ${ssh} -o BatchMode=yes -o ChannelTimeout=session=${LIMIT}s ${peer} 'echo ready; exec sleep 60' > $out 2>&1 & p=$!`,
      '  while read -r stat < /proc/$p/stat; do',
      '    set -- ${stat##*) }; used=$((${12} + ${13})); now=${EPOCHREALTIME/./}',
      '    [[ $ready || $(< $out) != *ready* ]] || ready=$now',
      '    if [[ $ready ]]; then',
      '      (( now - ready < 500000 )) || first=${first:-$used}',
      `      (( now - ready > ${LIMIT * 1e6 - 200000} )) || last=$used`,
      '    fi',
      '    sleep 0.05',
      '  done 2> /dev/null',
      '  wait $p; rc=$?; echo "rc=$rc ms=$(((${EPOCHREALTIME/./} - from) / 1000)) cpu=$(((last - first) * 10)) login=${first:+1}"',
      ') & done; wait',
    ].join('\n');
    const r = await run(['bash', '-c', script, 'idle', ...STARTS.map(String)]);
    assert.equal(r.status, 0, r.stderr);
    const rows = r.stdout.trim().split('\n').map((line) => Object.fromEntries([...line.matchAll(/(\w+)=(\d*)/g)].map(([, k, v]) => [k, Number(v)])));
    assert.equal(rows.length, STARTS.length, r.stdout);
    for (const row of rows) {
      assert.equal(row.login, 1, `${ssh} logged in: ${r.stdout}`);
      assert.equal(row.rc, 255, `${ssh} ends when its session has been idle for ${LIMIT} s: ${r.stdout}`);
      assert.ok(row.ms >= LIMIT * 1000 && row.ms < LIMIT * 1000 + 15000, `${ssh} ends after about ${LIMIT} s: ${r.stdout}`);
    }
    return rows.reduce((sum, row) => sum + row.cpu, 0);
  };
  const before = await published('ssh', '10.6.0-15');
  const pairs = [];
  const busy = ({ old, now }) => old > 600 && old > 2 * now;
  while (pairs.length < 3 && !(pairs.at(-1)?.now < 300 && busy(pairs.at(-1)))) pairs.push({ old: await idle(before), now: await idle('ssh') });
  const text = `CPU time of ${STARTS.length} sessions from 0.5 s after the login to 0.2 s before the timeout, the published ssh and this build: ${pairs.map(({ old, now }) => `${old} and ${now} ms`).join(', ')}`;
  assert.ok(pairs.at(-1).now < 300, `an idle session with ChannelTimeout waits for it without a busy loop. ${text}`);
  assert.ok(busy(pairs.at(-1)), `the published ssh is busy for up to a second before the timeout. ${text}`);
  console.log(`timeout: ssh closes a session that is idle for ChannelTimeout's ${LIMIT} s and waits without a busy loop. ${text}`);
}
