export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = (script, opts = {}) => run(['bash', '-c', script], { cwd: '/tmp/ffd', ...opts });
  const waitFor = (marker) => `for i in $(seq 200); do [ -e ${marker} ] && break; sleep 0.05; done; [ -e ${marker} ] || { echo "no ${marker}"; exit 9; }`;
  const until = (file, rc) => `for i in $(seq 200); do flock -n ${file} true; r=$?; [ $r = ${rc} ] && break; sleep 0.05; done; echo "$r"`;

  const setup = await run(['bash', '-c', 'rm -rf /tmp/ffd && mkdir -p /tmp/ffd'], { cwd: '/tmp' });
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);

  const idiom = await sh([
    `( flock -n 9 || exit 1; echo first; : > held; ${waitFor('go')}; echo first-done ) 9>fd.lock &`,
    waitFor('held'),
    '( flock -n 9 || exit 1; echo second ) 9>fd.lock',
    'echo "second rc $?"',
    ': > go',
    'wait $!',
    'echo "holder rc $?"',
    '( flock -n 9 || exit 1; echo third ) 9>fd.lock',
    'echo "third rc $?"',
  ].join('\n'));
  assert.equal(idiom.status, 0, `fd idiom: ${idiom.stderr}`);
  assert.equal(idiom.stdout, 'first\nsecond rc 1\nfirst-done\nholder rc 0\nthird\nthird rc 0\n', `( flock -n 9 || exit 1; … ) 9>fd.lock: ${JSON.stringify(idiom.stdout)}`);
  assert.equal(idiom.stderr, '');

  const unlock = await sh([
    'exec 9>u.lock',
    'flock -n 9; echo "lock $?"',
    'flock -n u.lock true; echo "other $?"',
    'flock -n 9; echo "again $?"',
    'flock -u 9; echo "unlock $?"',
    'flock -n u.lock true; echo "after $?"',
    'exec 9>&-',
  ].join('\n'));
  assert.equal(unlock.status, 0, `exec 9>; flock -u 9: ${unlock.stderr}`);
  assert.equal(unlock.stdout, 'lock 0\nother 1\nagain 0\nunlock 0\nafter 0\n', `exec 9>u.lock; flock -n 9 … flock -u 9: ${JSON.stringify(unlock.stdout)}`);

  const shared = await sh([
    ': > s.lock',
    'exec 8<s.lock 9<s.lock',
    'flock -s 8; echo "shared $?"',
    'flock -n -s 9; echo "second shared $?"',
    'flock -n -s s.lock true; echo "other shared $?"',
    'flock -n -x s.lock true; echo "other exclusive $?"',
    'flock -n -E 3 s.lock true; echo "conflict -E $?"',
    'flock -u 8; flock -u 9',
    'flock -n -x s.lock true; echo "exclusive after -u $?"',
  ].join('\n'));
  assert.equal(shared.status, 0, `fd mode -s: ${shared.stderr}`);
  assert.equal(shared.stdout, 'shared 0\nsecond shared 0\nother shared 0\nother exclusive 1\nconflict -E 3\nexclusive after -u 0\n', `fd mode -s/-x: ${JSON.stringify(shared.stdout)}`);

  const close = await sh([
    `flock -o o.lock bash -c '( ${waitFor('o.go')} ) >/dev/null 2>&1 &'`,
    'echo "-o rc $?"',
    'flock -n o.lock true; echo "-o after $?"',
    `flock n.lock bash -c '( ${waitFor('n.go')} ) >/dev/null 2>&1 &'`,
    'echo "no -o rc $?"',
    'flock -n n.lock true; echo "no -o after $?"',
    ': > o.go; : > n.go',
    `echo "no -o once the child ends $(${until('n.lock', 0)})"`,
  ].join('\n'));
  assert.equal(close.status, 0, `-o: ${close.stderr}`);
  assert.equal(close.stdout, '-o rc 0\n-o after 0\nno -o rc 0\nno -o after 1\nno -o once the child ends 0\n', `-o closes the lock fd in the command: ${JSON.stringify(close.stdout)}`);

  const killed = await sh([
    `flock k.lock bash -c ': > k.held; ${waitFor('k.go')}' &`,
    'pid=$!',
    waitFor('k.held'),
    'kill -9 $pid',
    'wait $pid 2>/dev/null',
    'echo "flock killed $?"',
    'flock -n k.lock true; echo "while the child runs $?"',
    ': > k.go',
    `echo "once the child ends $(${until('k.lock', 0)})"`,
  ].join('\n'));
  assert.equal(killed.status, 0, `killed flock: ${killed.stderr}`);
  assert.equal(killed.stdout, 'flock killed 137\nwhile the child runs 1\nonce the child ends 0\n', `the lock outlives a killed flock while its child runs: ${JSON.stringify(killed.stdout)}`);

  const noDir = await sh('flock no-such-dir/l.lock -c "echo ran"');
  assert.equal(noDir.status, 66, `a lock file that cannot be opened: rc ${noDir.status}`);
  assert.equal(noDir.stdout, '');
  assert.equal(noDir.stderr, 'flock: cannot open lock file no-such-dir/l.lock: No such file or directory\n');
  for (const opt of [[], ['-F']]) {
    const noCmd = await run(['flock', ...opt, '/tmp/ffd/c.lock', 'no-such-command-x'], { cwd: '/tmp/ffd' });
    assert.equal(noCmd.status, 69, `flock ${opt.join(' ')} with a missing command: rc ${noCmd.status}`);
    assert.equal(noCmd.stderr, 'flock: failed to execute no-such-command-x: No such file or directory\n', `flock ${opt.join(' ')} with a missing command`);
    const free = await run(['flock', '-n', '/tmp/ffd/c.lock', 'true'], { cwd: '/tmp/ffd' });
    assert.equal(free.status, 0, `the lock is free after flock ${opt.join(' ')} fails to execute`);
  }
  const usage = await run(['flock'], { cwd: '/tmp/ffd' });
  assert.equal(usage.status, 64, `flock with no arguments: rc ${usage.status}`);
  assert.equal(usage.stderr, "flock: not enough arguments\nTry 'flock --help' for more information.\n");
  const badFd = await run(['flock', '-n', '77'], { cwd: '/tmp/ffd' });
  assert.equal(badFd.status, 65, `flock on a closed fd: rc ${badFd.status}`);
  assert.equal(badFd.stderr, 'flock: 77: Bad file descriptor\n');

  const stdin = await sh('echo abc | flock -F f.lock rev; echo abc | flock f.lock rev; printf "x\\ny\\n" | flock f.lock -c "wc -l"');
  assert.equal(stdin.status, 0, `stdin reaches the command: ${stdin.stderr}`);
  assert.equal(stdin.stdout, 'cba\ncba\n2\n', `stdin reaches the command: ${JSON.stringify(stdin.stdout)}`);

  const verbose = await run(['flock', '--verbose', '/tmp/ffd/v.lock', 'true'], { cwd: '/tmp/ffd' });
  assert.equal(verbose.status, 0, `flock --verbose: ${verbose.stderr}`);
  assert.match(verbose.stdout, /^flock: getting lock took 0\.\d{6} seconds\nflock: executing true\n$/, `flock --verbose on a free lock: ${JSON.stringify(verbose.stdout)}`);
  assert.equal(verbose.stderr, '');
  const vBusy = await sh([
    `flock -x v.lock bash -c ': > v.held; ${waitFor('v.go')}' &`,
    waitFor('v.held'),
    'flock --verbose -n v.lock true; echo "-n rc $?"',
    'flock --verbose -w 0.3 v.lock true; echo "-w rc $?"',
    ': > v.go',
    'wait',
  ].join('\n'));
  assert.equal(vBusy.status, 0, `flock --verbose on a held lock: ${vBusy.stderr}`);
  assert.equal(vBusy.stdout, '-n rc 1\n-w rc 1\n');
  assert.equal(vBusy.stderr, 'flock: failed to get lock\nflock: timeout while waiting to get lock\n');

  console.log('flock-fd: ( flock -n 9 || exit 1; … ) 9>file refuses a second holder and frees on exit; exec 9>; flock -n 9 / flock -u 9; fd-mode -s and -x; -o keeps a background child from holding the lock; a killed flock leaves the lock to its child until it exits; rc 66, 69, 64 and 65; stdin reaches the command; --verbose lines');
}
