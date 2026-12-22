export default async function terminal(ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'kim' });
  const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' };
  for (const user of ['root', 'kim']) {
    const who = user === 'root' ? { env } : { env, user };
    const home = user === 'root' ? '/root' : '/home/kim';
    const made = await run(['bash', '-c', 'mkdir ~/tt && cd ~/tt && git init -q -b main r && cd r && for i in 1 2 3; do git commit -q --allow-empty -m "line $i"; done && printf \'#!/bin/sh\\necho up >&2\\nexec sleep 60\\n\' > ../slow && chmod +x ../slow'], { cwd: '/tmp', ...who });
    assert.equal(made.status, 0, `${user}: ${made.stdout}${made.stderr}`);

    const paged = await pty(['git', '-c', 'core.pager=sed s/^/PAGED:/', 'log', '--format=%s'], { cwd: `${home}/tt/r`, ...who });
    assert.equal(paged.status, 0, `${user}: git log through a pager: ${JSON.stringify(paged)}`);
    assert.match(paged.out, /PAGED:line 3\r?\nPAGED:line 2\r?\nPAGED:line 1/, `${user}: ${JSON.stringify(paged.out)}`);

    const short = await pty(['git', '-c', 'core.pager=head -n 1', 'log', '-p', '--format=%s'], { cwd: `${home}/tt/r`, ...who });
    assert.notEqual(short.status, null, `${user}: a pager that stops early ends git: ${JSON.stringify(short)}`);
    assert.match(short.out, /line 3/, `${user}: ${JSON.stringify(short.out)}`);
    assert.doesNotMatch(short.out, /line 2/, `${user}: ${JSON.stringify(short.out)}`);

    const cut = await pty(['git', 'clone', '-u', `${home}/tt/slow`, `file://${home}/tt/r`, 'cut'], { cwd: `${home}/tt`, ...who, steps: [{ expect: 'up', timeoutMs: 20000 }, { sleepMs: 500 }, { write: '\x03' }] });
    assert.equal(cut.status, 130, `${user}: Ctrl-C ends a clone that waits for its remote: ${JSON.stringify(cut)}`);
    const left = await run(['bash', '-c', 'ls ~/tt && cd ~/tt && git clone -q r whole && git -C whole rev-list --count HEAD'], { cwd: '/tmp', ...who });
    assert.equal(left.stdout, 'r\nslow\n3\n', `${user}: Ctrl-C leaves no half-made clone, and the next clone works: ${left.stdout}${left.stderr}`);
  }
  console.log('git terminal: as root and kim, log runs through a pager, a pager that stops early ends git, and Ctrl-C ends a waiting clone with 130 and removes its directory');
}
