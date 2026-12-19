const echoed = (line) => `\u001b[?2004h$ ${line}\r\n\u001b[?2004l\r`;

export default async function (ctx) {
  const { pty, assert } = ctx;
  const z = 'echo "z=$((6*7))"';
  const y = 'echo "y=$((5*5))"';
  const kept = `${echoed('sleep 0.1')}${echoed(z)}z=42\r\n${echoed(y)}y=25\r\n${echoed('exit 0')}exit\r\n`;
  const gnu = {
    '^Z': kept,
    '^\\': kept,
    '^C': `${echoed('sleep 0.1')}\u001b[?2004h$ ech^C\u001b[?2004l\r\u001b[?2004h\u001b[?2004l\r\r\n${echoed('o "z=$((6*7))"')}bash: o: command not found\r\n${echoed(y)}y=25\r\n${echoed('exit 0')}exit\r\n`,
  };
  for (const [name, key] of [['^Z', '\x1a'], ['^\\', '\x1c'], ['^C', '\x03']]) {
    const t = await pty(['bash', '--norc', '-i'], {
      cwd: '/tmp',
      env: { PS1: '$ ' },
      steps: [
        { expect: '\\$ ' },
        { write: 'sleep 0.1\r' },
        { sleepMs: 500, write: 'ech' },
        { sleepMs: 200, write: key },
        { sleepMs: 300, write: 'o "z=$((6*7))"\r' },
        { sleepMs: 500, write: `${y}\r` },
        { expect: 'y=25', timeoutMs: 5000 },
        { sleepMs: 300, write: 'exit 0\r' },
      ],
      timeoutMs: 8000,
    });
    assert.ok(!t.failedStep, `${name} at the prompt: step ${JSON.stringify(t.failedStep)}\n${JSON.stringify(t.out.slice(-400))}`);
    assert.equal(t.out, gnu[name], `${name} typed into the line at the prompt, after a job: the same bytes as GNU bash 5.3.15 in a pty (^Z and ^\\ do nothing, ^C drops the line)`);
    assert.equal(t.status, 0, `${name} at the prompt: bash exited ${t.status}`);
  }

  for (const [what, line] of [
    ['a command substitution reads the terminal', 'x=$(head -n1); sleep 1; echo "rs=$? x=$x"'],
    ['the read builtin waits', 'read x; sleep 1; echo "rs=$? x=$x"'],
  ]) {
    for (let i = 0; i < 3; i++) {
      const t = await pty(['bash', '--norc', '-i'], {
        cwd: '/tmp',
        steps: [
          { expect: '[$#] ' },
          { write: `${line}\r` },
          { expect: 'x=\\$x"\r\n' },
          { sleepMs: 300, write: '\x1a' },
          { sleepMs: 150, write: 'hello\r' },
          { expect: 'rs=\\d+', timeoutMs: 8000 },
          { expect: '[$#] ', timeoutMs: 5000 },
          { write: 'exit 0\r' },
        ],
        timeoutMs: 15000,
      });
      const after = t.out.split('x=$x"\r\n').pop();
      assert.ok(!t.failedStep, `${line} round ${i}: step ${JSON.stringify(t.failedStep)}\n${JSON.stringify(after.slice(0, 300))}`);
      assert.match(after, /rs=0 x=hello\r\n/, `a ^Z typed while ${what} belongs to the shell's process group, which ignores it, so the next job of the line (sleep 1) runs, as GNU bash 5.3; 5.3.0-24 stopped it, rs=148 (round ${i}): ${JSON.stringify(after.slice(0, 300))}`);
      assert.doesNotMatch(after, /Stopped/, `a ^Z typed while ${what} stopped a job (round ${i}): ${JSON.stringify(after.slice(0, 300))}`);
      assert.equal(t.status, 0, `${line} round ${i}: bash exited ${t.status}`);
    }
  }

  const steps = [{ expect: '[$#] ' }, { write: "P=$(printf '/nx%d:' {1..3000})/usr/bin:/bin\r" }, { expect: '[$#] ' }];
  for (let i = 0; i < 3; i++) {
    steps.push(
      { write: `PATH=$P sleep 3${i}\r` },
      { expect: `sleep 3${i}\r\n` },
      { sleepMs: 30, write: '\x1a' },
      { expect: 'Stopped', timeoutMs: 8000 },
      { write: 'kill -KILL %1\r' },
      { expect: 'Killed', timeoutMs: 5000 },
      { write: `echo "k${i}=$((6*7))"\r` },
      { expect: `k${i}=42`, timeoutMs: 5000 },
      { expect: '[$#] ', timeoutMs: 5000 },
    );
  }
  steps.push({ write: 'exit 0\r' });
  const lookup = await pty(['bash', '--norc', '-i'], { cwd: '/tmp', steps, timeoutMs: 15000 });
  assert.ok(!lookup.failedStep, `a ^Z typed right after Enter, while bash still looks the command up (3000 PATH directories before /usr/bin), stops that job once it starts: step ${JSON.stringify(lookup.failedStep)}\n${JSON.stringify(lookup.out.slice(-500))}`);
  console.log('tty-keys: ^Z, ^\\ and ^C typed at the prompt give the bytes GNU bash 5.3 gives; a ^Z while $(head -n1) or the read builtin reads the terminal is ignored and the next job (sleep 1) runs, 3 of 3 each; a ^Z right after Enter, while bash looks the command up, stops the job, 3 of 3');
}
