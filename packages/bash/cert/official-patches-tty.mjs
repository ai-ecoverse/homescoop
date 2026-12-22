import { ttyRows } from './lib/tty-rows.mjs';

export default async function (ctx) {
  const { run, write, pty, assert, addUser } = ctx;
  const bad = [];
  const long = {
    id: 'bash53-018',
    what: 'a prompt of 300 wrapped rows is drawn, and commands run after it',
    cols: 40,
    steps: [
      { expect: '\\$ ' },
      { write: "PS1=$(printf 'x%.0s' {1..12000})'> '\r" },
      { expect: 'xxx(\x1b\\[K)?> ', timeoutMs: 15000 },
      { sleepMs: 200, write: 'echo a=$((6*7))\r' },
      { expect: 'a=42\r\n' },
      { expect: 'xxx(\x1b\\[K)?> ', timeoutMs: 15000 },
      { sleepMs: 200, write: 'exit 0\r' },
    ],
  };
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    const as = user ? { user } : {};
    if (user) await addUser({ name: user });
    const cwd = `/tmp/official-tty-${who}`;
    const made = await run(['bash', '-c', `mkdir ${cwd} && cd ${cwd} && : > alpha1 && : > alpha2`], { cwd: '/tmp', ...as });
    assert.equal(made.status, 0, made.stderr);
    for (const { id, what, cols, inputrc, steps, want } of [...ttyRows, long]) {
      const env = { PS1: '$ ' };
      if (inputrc) {
        env.INPUTRC = '/tmp/official-inputrc';
        await write(env.INPUTRC, inputrc);
      }
      const t = await pty(['bash', '--norc', '-i'], { cwd, env, cols, steps, timeoutMs: 15000, ...as });
      if (t.failedStep || t.status !== 0 || (want !== undefined && t.out !== want)) {
        const failed = t.failedStep ? `, no ${JSON.stringify(t.failedStep.expect)}` : '';
        bad.push(`${id} (${who}): ${what}: exit ${t.status}${failed}: ${JSON.stringify(t.out.length > 900 ? `${t.out.slice(0, 450)} ... ${t.out.slice(-450)}` : t.out)}${want === undefined ? '' : `; GNU bash 5.3.20 prints ${JSON.stringify(want)}`}`);
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length} of ${(ttyRows.length + 1) * 2} rows differ from GNU bash 5.3.20 in a pty:\n${bad.join('\n')}`);
  console.log('official-patches-tty: bash53-009, -017, -018 and -020, history and completion give the bytes GNU bash 5.3.20 gives in a pty, and a prompt of 300 wrapped rows is drawn; root and cone');
}
