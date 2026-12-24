const SCRIPT = `s=$(ps -o lstart= -p $$) && d=$(( $(date +%s) - $(date -d "$s" +%s) )) && if (( d >= -5 && d <= 60 )); then echo started now; else echo "started $s, $d s ago"; fi && uptime | { read -r t rest; d=$(( $(date +%s) - $(date -d "$t" +%s) )); if (( d >= -5 && d <= 60 )); then echo now; else echo "uptime $t, $d s ago"; fi; }`;
const ZONES = ['UTC', 'Asia/Tokyo', 'America/New_York', 'IST-5:30'];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const tz of ZONES) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], ['started now\nnow\n', '', 0], `TZ='${tz}': ps -o lstart and uptime show the time in TZ`);
  }
  console.log(`ps -o lstart and uptime show the time in TZ: ${ZONES.join(', ')}`);
}
