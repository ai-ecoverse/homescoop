const WINTER = 1766534400;
const SUMMER = 1751328000;
const ROWS = [
  ['UTC', '2025-12-24 00:00 +0000', '2025-07-01 00:00 +0000'],
  ['Asia/Tokyo', '2025-12-24 09:00 +0900', '2025-07-01 09:00 +0900'],
  ['Europe/Berlin', '2025-12-24 01:00 +0100', '2025-07-01 02:00 +0200'],
  ['America/New_York', '2025-12-23 19:00 -0500', '2025-06-30 20:00 -0400'],
  [':Australia/Sydney', '2025-12-24 11:00 +1100', '2025-07-01 10:00 +1000'],
  ['IST-5:30', '2025-12-24 05:30 +0530', '2025-07-01 05:30 +0530'],
  ['', '2025-12-24 00:00 +0000', '2025-07-01 00:00 +0000'],
];
const FORMAT = '%(%F %H:%M %z)T';
const HISTORY = '/tmp/bash-tz-history';

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const bad = [];
  const check = async (what, script, want, env = {}) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp', env });
    if (r.stdout !== want || r.stderr !== '' || r.status !== 0) bad.push(`${what}: rc ${r.status} ${JSON.stringify(r.stdout)}${r.stderr ? ` stderr ${JSON.stringify(r.stderr)}` : ''}; want ${JSON.stringify(want)}`);
  };
  for (const [tz, winter, summer] of ROWS) await check(`TZ='${tz}' printf %()T`, `printf '${FORMAT}|${FORMAT}\\n' ${WINTER} ${SUMMER}`, `${winter}|${summer}\n`, { TZ: tz });
  await check('TZ set in the shell, twice, and for a child', `TZ=Asia/Tokyo; printf '%(%H)T\\n' 0; TZ=UTC; printf '%(%H)T\\n' 0; TZ=IST-5:30 bash -c "printf '%(%H:%M)T\\n' 0"; printf '%(%H)T\\n' 0`, '09\n00\n05:30\n00\n', { TZ: 'America/New_York' });
  await check('the prompt', 'PS1="\\D{%z}"; echo "${PS1@P}"; PS1="\\A"; [[ ${PS1@P} == $(date +%H:%M) || ${PS1@P} == $(date +%H:%M) ]] && echo same', '+0545\nsame\n', { TZ: 'Asia/Kathmandu' });
  await write(HISTORY, `#${WINTER}\nls\n#${SUMMER}\npwd\n`);
  await check('HISTTIMEFORMAT', `set -o history; HISTTIMEFORMAT='%F %T '; history -c; history -r ${HISTORY}; history | head -2`, '    1  2025-12-23 19:00:00 ls\n    2  2025-06-30 20:00:00 pwd\n', { TZ: 'America/New_York' });
  assert.equal(bad.length, 0, `${bad.length} of ${ROWS.length + 3} rows differ:\n${bad.join('\n')}`);
  console.log(`timezone: printf %()T, the prompt and HISTTIMEFORMAT use TZ: ${ROWS.map(([tz]) => tz || 'empty').join(', ')}; a TZ set in the shell counts at once`);
}
