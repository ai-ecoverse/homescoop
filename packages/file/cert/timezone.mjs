const SCRIPT = `file -b -m /tmp/file-tz.magic /tmp/file-tz`;
const ROWS = [
  ['UTC', 'made Thu Feb 29 12:34:56 2024\n'],
  ['Asia/Tokyo', 'made Thu Feb 29 21:34:56 2024\n'],
  ['America/New_York', 'made Thu Feb 29 07:34:56 2024\n'],
  ['IST-5:30', 'made Thu Feb 29 18:04:56 2024\n'],
];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('tmp/file-tz.magic', '0\tstring\tTZTEST\tmade\n>8\tleldate\tx\t%s\n');
  const data = Buffer.from('TZTEST\0\0\0\0\0\0');
  data.writeUInt32LE(1709210096, 8);
  await write('tmp/file-tz', data);
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': file prints a magic file's local dates in TZ`);
  }
  console.log(`file prints a magic file's local dates in TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
