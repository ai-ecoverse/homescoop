export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const script = (path, body, mode = 755) => `printf '#!/bin/sh\\n${body}\\n' > ${path} && chmod ${mode} ${path}`;
  const setup = [
    'mkdir -p /tmp/hs1165/pbin /tmp/hs1165/rel /tmp/hs1165/dbin/hs1165script /tmp/hs1165/dbin/hs1165dironly',
    'mkdir -p /tmp/hs1165/first /tmp/hs1165/second /tmp/hs1165/cwd /tmp/hs1165/relpath /tmp/hs1165/shadow /tmp/hs1165/locked',
    script('/tmp/hs1165/pbin/hs1165script', 'echo path-ran'),
    script('/tmp/hs1165/rel/script', 'echo rel-ran'),
    script('/tmp/hs1165/pbin/hs1165noexec', 'echo never', 644),
    script('/tmp/hs1165/first/hs1165order', 'echo first'),
    script('/tmp/hs1165/second/hs1165order', 'echo second'),
    script('/tmp/hs1165/first/hs1165skip', 'echo never', 644),
    script('/tmp/hs1165/second/hs1165skip', 'echo second-ran'),
    script('/tmp/hs1165/cwd/hs1165here', 'echo cwd-ran'),
    script('/tmp/hs1165/second/hs1165here', 'echo later-ran'),
    script('/tmp/hs1165/relpath/hs1165relpath', 'echo relpath-ran'),
    script('/tmp/hs1165/shadow/seq', 'echo shadow-seq "$@"'),
    script('/tmp/hs1165/pbin/hs1165slow', 'sleep 5\\necho late'),
    script('/tmp/hs1165/pbin/hs1165args', 'for a in "$@"; do echo "[$a]"; done'),
    script('/tmp/hs1165/locked/hs1165locked', 'echo locked-ran'),
    script('/tmp/hs1165/locked/hs1165script', 'echo locked-ran'),
    'chmod 000 /tmp/hs1165/locked',
  ].join(' && ');
  const ready = await run(['bash', '-c', setup], { cwd: '/tmp', user: 'cone' });
  assert.equal(ready.status, 0, `setup stderr=${ready.stderr}`);
  const at = async (path, cmd, cwd = '/tmp/hs1165') => {
    const t0 = Date.now();
    const r = await run(['bash', '-c', `export PATH="${path}"; cd ${cwd}; timeout ${cmd}`], { cwd: '/tmp', user: 'cone' });
    return { ...r, secs: (Date.now() - t0) / 1000, all: `PATH=${path.slice(0, 80)} timeout ${cmd}: rc=${r.status} stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)}` };
  };
  const timed = (cmd) => at('/tmp/hs1165/dbin:/tmp/hs1165/pbin:$PATH', cmd);
  const ran = (r, out) => {
    assert.equal(r.status, 0, r.all);
    assert.equal(r.stdout, out, r.all);
  };

  ran(await timed('5 hs1165script'), 'path-ran\n');
  ran(await timed('5 ./rel/script'), 'rel-ran\n');
  ran(await timed('5 seq 2'), '1\n2\n');

  const noexec = await timed('5 hs1165noexec');
  assert.equal(noexec.status, 126, noexec.all);
  assert.match(noexec.stderr, /Permission denied/, noexec.all);
  const dirOnly = await timed('5 hs1165dironly');
  assert.equal(dirOnly.status, 126, dirOnly.all);
  assert.match(dirOnly.stderr, /Permission denied/, dirOnly.all);
  const missing = await timed('5 hs1165-no-such-command');
  assert.equal(missing.status, 127, missing.all);
  assert.match(missing.stderr, /No such file or directory/, missing.all);

  ran(await at('/tmp/hs1165/first:/tmp/hs1165/second:$PATH', '5 hs1165order'), 'first\n');
  ran(await at('/tmp/hs1165/second:/tmp/hs1165/first:$PATH', '5 hs1165order'), 'second\n');
  ran(await at('/tmp/hs1165/first:/tmp/hs1165/second:$PATH', '5 hs1165skip'), 'second-ran\n');
  ran(await at('/tmp/hs1165/second:$PATH', '5 hs1165here', '/tmp/hs1165/cwd'), 'later-ran\n');
  ran(await at(':/tmp/hs1165/second:$PATH', '5 hs1165here', '/tmp/hs1165/cwd'), 'cwd-ran\n');
  ran(await at('/tmp/hs1165/first::/tmp/hs1165/second:$PATH', '5 hs1165here', '/tmp/hs1165/cwd'), 'cwd-ran\n');
  ran(await at('$PATH:', '5 hs1165here', '/tmp/hs1165/cwd'), 'cwd-ran\n');
  const procVersion = (await run(['cat', '/proc/version'], { cwd: '/tmp' })).stdout;
  const kv = /\(slicc-kernel (\d+)\.(\d+)\.(\d+)\)/.exec(procVersion)?.slice(1).map(Number);
  assert.ok(kv, `slicc-kernel version from /proc/version: ${procVersion}`);
  const noCwd = await at('$PATH', '5 hs1165here', '/tmp/hs1165/cwd');
  if (kv[0] > 1 || (kv[0] === 1 && (kv[1] > 136 || (kv[1] === 136 && kv[2] >= 1)))) {
    assert.equal(noCwd.status, 127, `without an empty PATH entry the cwd is not searched, as execvp (slicc-kernel ${kv.join('.')}): ${noCwd.all}`);
  } else {
    ran(noCwd, 'cwd-ran\n');
    console.log(`spawnp-path: on slicc-kernel ${kv.join('.')} a bare name found nowhere on PATH still runs from the cwd (homescoop#1362, fixed in slicc-kernel 1.136.1)`);
  }
  ran(await at('relpath:$PATH', '5 hs1165relpath'), 'relpath-ran\n');
  ran(await at('/tmp/hs1165/shadow:$PATH', '5 seq 2'), 'shadow-seq 2\n');
  ran(await at('/tmp/hs1165/locked:/tmp/hs1165/pbin:$PATH', '5 hs1165script'), 'path-ran\n');
  const locked = await at('/tmp/hs1165/locked:$PATH', '5 hs1165locked');
  assert.equal(locked.status, 126, `a name only an unsearchable (mode 000) directory has is EACCES, as execvp: ${locked.all}`);
  assert.match(locked.stderr, /Permission denied/, locked.all);
  ran(await at('/$(printf "%05000d" 0):/tmp/hs1165/pbin:$PATH', '5 hs1165script'), 'path-ran\n');
  ran(await at('/tmp/hs1165/pbin:$PATH', "5 hs1165args 'a b' '' c"), '[a b]\n[]\n[c]\n');

  const slow = await at('/tmp/hs1165/pbin:$PATH', '1 hs1165slow');
  assert.equal(slow.status, 124, slow.all);
  assert.equal(slow.stdout, '', slow.all);
  assert.ok(slow.secs < 4, `timeout 1 on a PATH script took ${slow.secs}s`);
  const killed = await at('/tmp/hs1165/pbin:$PATH', '-s KILL 1 hs1165slow');
  assert.equal(killed.status, 137, killed.all);
  assert.ok(killed.secs < 4, `timeout -s KILL 1 on a PATH script took ${killed.secs}s`);

  await run(['bash', '-c', 'chmod 755 /tmp/hs1165/locked && rm -rf /tmp/hs1165'], { cwd: '/tmp', user: 'cone' });
  console.log('spawnp-path: timeout finds its command on PATH as execvp does: the first of two dirs wins, a non-executable or a directory entry is skipped for a later one, empty entries (leading, middle, trailing) are the cwd, a relative entry is searched from the cwd, a PATH script shadows the catalog seq, an unsearchable directory or an entry longer than PATH_MAX is skipped, arguments pass through; timeout 1 on a PATH script is 124, -s KILL 137; a mode-644 script or a name only a directory or a mode-000 directory has is 126, a missing name 127');
}
