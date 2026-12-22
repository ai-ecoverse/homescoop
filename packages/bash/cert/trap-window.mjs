const probe = `export default async function (ctx) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const c = await ctx.spawn({ argv: ['bash', '-c', ctx.argv[1]], stdin: 'null', stdout: 'pipe', stderr: 'null' });
  const dec = new TextDecoder();
  const reader = c.stdout.getReader();
  let out = '';
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      out += dec.decode(value, { stream: true });
    }
  })();
  const start = Date.now();
  while (!out.includes('before\\n') && Date.now() - start < 20000) await sleep(5);
  await sleep(100);
  const at = out;
  await c.kill('SIGTERM');
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(null), 20000); });
  let w = await Promise.race([c.wait(), late]);
  clearTimeout(timer);
  if (!w) {
    await c.kill('SIGKILL');
    w = { ...(await c.wait()), hung: true };
  }
  await pump;
  ctx.sync.write(1, JSON.stringify({ at, out, status: w.status, signal: w.signal ?? null, hung: Boolean(w.hung) }) + '\\n');
}
`;

const spin = 'e=$(( ${EPOCHREALTIME/./} + 1000000 )); while (( ${EPOCHREALTIME/./} < e )); do :; done';

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await write('/node_modules/@cert/trap-window-probe/package.json', JSON.stringify({ name: '@cert/trap-window-probe', version: '0.0.0', slicc: { commands: { 'trap-window-probe': { abi: 'js', module: 'probe.mjs' } } } }));
  await write('/node_modules/@cert/trap-window-probe/probe.mjs', probe);
  const rows = [
    ['ignore', `echo before; trap "" TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\nafter\n', status: 0, signal: null, hung: false }],
    ['catch', `echo before; trap "echo caught" TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\ncaught\nafter\n', status: 0, signal: null, hung: false }],
    ['reset', `trap "" TERM; echo before; trap - TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\n', status: 143, signal: 15, hung: false }],
  ];
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    if (user) await addUser({ name: user });
    for (const [name, script, want] of rows) {
      const r = await run(['trap-window-probe', script], { cwd: '/tmp', ...(user && { user }) });
      assert.equal(r.status, 0, `${who} ${name}: the probe: ${r.stdout}${r.stderr}`);
      const got = JSON.parse(r.stdout);
      assert.deepEqual(got, want, `${who} ${name}: SIGTERM 100 ms after before, inside a 1 s loop with no system calls, after ${script}: ${JSON.stringify(got)}`);
    }
  }
  console.log('trap-window: SIGTERM 100 ms after before, while bash spins 1 s with no system calls: after trap "" TERM bash prints after and exits 0, after a TERM trap it runs the trap and goes on, after trap - TERM it ends by SIGTERM (143); root and cone');
}
