const ZONES = ['UTC', 'Asia/Tokyo', 'America/New_York', 'IST-5:30'];
const SCRIPT = `screen -dmS zone sleep 60 && for i in 1 2 3 4 5 6 7 8 9 10; do [[ $(screen -ls) == *zone* ]] && break; sleep 0.2; done; t=$(screen -S zone -Q echo -p '%Y-%m-%d %0c') && d=$(( $(date +%s) - $(date -d "$t" +%s) )); screen -S zone -X quit; if (( d >= -5 && d <= 120 )); then echo now; else echo "$t is $d s ago"; fi`;

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const tz of ZONES) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/root', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], ['now\n', '', 0], `TZ='${tz}': screen's clock shows the time in TZ`);
  }
  console.log(`screen's clock shows the time in TZ: ${ZONES.join(', ')}`);
}
