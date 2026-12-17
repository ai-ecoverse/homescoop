const UPSTREAM = String.raw`upstream procps-ng 4.0.8's src/pidof.c writes the empty separator with printf("\\0"), the two bytes 5c 30, not a NUL (homescoop#2550)`;

export default async function (ctx) {
  const { run, assert } = ctx;

  const start = await run(['bash', '-c', 'sleep 102 & a=$!; sleep 102 & echo "$a $!"'], { cwd: '/tmp' });
  assert.equal(start.status, 0, `start two sleeps: ${start.stdout}${start.stderr}`);
  const pids = start.stdout.trim().split(' ');
  assert.equal(pids.length, 2, `two pids: ${JSON.stringify(start.stdout)}`);
  for (const pid of pids) assert.match(pid, /^\d+$/, `pid: ${JSON.stringify(start.stdout)}`);

  try {
    const seen = await run(
      ['bash', '-c', `for i in $(seq 50); do p=" $(pidof sleep) "; [[ $p == *" ${pids[0]} "* && $p == *" ${pids[1]} "* ]] && exit 0; sleep 0.1; done; echo "$p"; exit 1`],
      { cwd: '/tmp' },
    );
    assert.equal(seen.status, 0, `pidof sleep never listed both ${pids.join(' and ')}: ${seen.stdout}${seen.stderr}`);

    const r = await run(['bash', '-c', "pidof -S '' sleep | od -An -tx1 -v"], { cwd: '/tmp' });
    assert.equal(r.status, 0, `pidof -S '' sleep | od: ${r.stdout}${r.stderr}`);
    const hex = r.stdout.replace(/\s+/g, '');
    assert.doesNotMatch(hex, /^(?:..)*?00/, `pidof -S '' put a NUL between PIDs (${hex}): upstream fixed ${UPSTREAM}. Update this spec, NEGATIVE.md and the README`);
    assert.match(hex, /^(?:3[0-9])+(?:5c30(?:3[0-9])+)+0a$/, `pidof -S '' separates PIDs with 5c 30 because ${UPSTREAM}; got ${hex}`);

    const listed = Buffer.from(hex, 'hex').toString('latin1').trimEnd().split('\\0');
    for (const pid of pids) assert.ok(listed.includes(pid), `pidof -S '' sleep lists ${pid}: ${JSON.stringify(listed)}`);
  } finally {
    await run(['bash', '-c', `kill ${pids.join(' ')} 2>/dev/null; exit 0`], { cwd: '/tmp' });
  }
}
