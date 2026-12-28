import { readFileSync } from 'node:fs';

export const kernelOptions = { users: 'enforce' };

const REFUSED = '-1 Connection refused';
const INVALID = '-1 Invalid argument';
const CLOSED = '-1 Bad file descriptor';
const ESRCH = '-1 No such process';
const NAME = '9 \\0r51\\0name';

const GROUPS = [
  ['getpgrp', 'right', '0'],
  ['getpgid 0', 'right errno 7', '0 errno 7'],
  ['getpgid self', 'right', '-1'],
  ['getpgid child in its own group', 'right', '-1'],
  ['getpgid child in our group', 'right errno 7', '-1 errno 28'],
  ['getpgid absent', ESRCH, INVALID],
  ['getpgid -5', ESRCH, INVALID],
  ['tcgetpgrp of a pipe', '-1 Not a tty', '0 -'],
  ['tcgetpgrp of a closed descriptor', CLOSED, '0 -'],
  ['tcsetpgrp of a pipe', '-1 Not a tty', '0 -'],
  ['getpgid child, waited for', ESRCH, INVALID],
  ['getpgrp after setpgid', '4242'],
];
const ABSTRACT = [
  ['connect, nobody there', REFUSED],
  ['bind and listen', 'yes', 'Invalid argument'],
  ['getsockname', NAME, CLOSED],
  ['bind again', '-1 Address in use', INVALID],
  ['connect', 'yes', 'Connection refused'],
  ['accept from an unnamed client', '0 ', CLOSED],
  ['getpeername', NAME, CLOSED],
  ['getsockname, short buffer', '0 length 9 next byte untouched', '-1 length 4 next byte untouched'],
  ['bytes', 'hello', 'lost'],
  ['connect to a prefix of the name', REFUSED],
  ['connect to the name and a NUL', REFUSED],
  ['connect after close', REFUSED],
  ['108 bytes', `108 \\0${'x'.repeat(107)}`, CLOSED],
  ['sizeof(struct sockaddr_un)', 'length 108 full', 'no name'],
  ['longer than struct sockaddr_un', INVALID],
  ['datagram bind', '0 0', '-1 -1'],
  ['sendto', '4 -', REFUSED],
  ['recvfrom', '6 \\0r51d1', REFUSED],
  ['sendmsg', '5 -', REFUSED],
  ['recvmsg', '7 \\0r51\\0d2', REFUSED],
];
const BEFORE = [['bind', INVALID], ['connect', REFUSED], ['path sockets', '']];
const PATHS = [
  ['a path', '14 /tmp/r51.sock\\0'],
  ['its peer', '14 /tmp/r51.sock\\0'],
  ['an unnamed socket', '0 '],
  ['@name is a file', 'yes'],
];
const SIGNALS = [
  ['handled around pthread_create', '50 of 50'],
  ['pthread_kill in a thread', '1'],
  ['blocked across pthread_create', 'handled 0 pending 1 blocked 1'],
  ['after unblocking', '1'],
];
const RARE = new Set(['blocked across pthread_create', 'after unblocking']);
const LOST = 'blocked across pthread_create: handled 0 pending 0 blocked 1';
const DONE = [['r51 done', '']];
const since = (version, want) => {
  const [a, b] = [version, want].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at < 0 || a[at] > b[at];
};

export default async function ({ assert, run, pty, wasm, variant, kernelVersion }) {
  const baseline = process.env.R51_BASELINE === '1';
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-50');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 51, marker);
  }
  const abstract = since(kernelVersion, '1.227.0');
  const parts = [['sockets', abstract ? 'abstract' : 'before', [...(abstract ? ABSTRACT : BEFORE), ...PATHS]], ['signals', 'signals', SIGNALS]];
  if (since(kernelVersion, '1.195.29')) parts.unshift(['groups', 'groups', GROUPS]);
  let rows = 0;
  let wrong = 0;
  for (const [name, arg, table] of parts) {
    let r = await run(['r51', arg], { cwd: '/tmp' });
    for (let i = since(kernelVersion, '1.227.5') ? 4 : 0; i < 4 && r.stdout.includes(LOST); i++) r = await run(['r51', arg], { cwd: '/tmp' });
    assert.equal(r.status, 0, `${name}: ${r.stdout}\n${r.stderr}`);
    const got = r.stdout.trimEnd().split('\n').map((line) => {
      const at = line.indexOf(': ');
      return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 2)];
    });
    const pick = (list) => (abstract ? list : list.filter(([row]) => !RARE.has(row)));
    assert.deepEqual(pick(got), pick([...table, ...DONE]).map(([row, linux, published]) => [row, baseline ? published ?? linux : linux]), name);
    rows += table.length;
    wrong += table.filter((row) => row.length > 2).length;
  }
  const ending = (mode) => `
    mkfifo /tmp/r51.in /tmp/r51.out; r51 ending ${mode} </tmp/r51.in >/tmp/r51.out & p=$!
    exec 4>/tmp/r51.in 5</tmp/r51.out; rm /tmp/r51.in /tmp/r51.out; read -r line <&5
    for ((i = 0; i < 200; i++)); do kill -USR1 $p; printf x >&4; read -r line <&5; done
    exec 4>&-; cat <&5; wait $p`;
  for (const [mode, where] of [['', 'all'], ...(abstract ? [['blocked', 'none']] : [])]) {
    const t = await run(['bash', '-c', ending(mode)], { cwd: '/tmp' });
    assert.equal(t.stdout, `threads end: 200 answered 0 lost, ${where} in the first thread\nr51 done\n`, `each signal is handled while threads start and end: ${t.stdout}${t.stderr}`);
    rows++;
  }
  if (!baseline) {
    const tty = (name, where) => `tty ${name}: ${where}, group known, kernel says ${where}, after setpgid ${where}, after tcsetpgrp 0: terminal 4242, own group kept`;
    const lines = (t) => t.out.match(/tty \w+: [^\r\n]*/g);
    const alone = await pty(['r51', 'tty', 'alone'], { cwd: '/tmp' });
    assert.deepEqual(lines(alone), [tty('alone', 'foreground')], `started without a shell: ${alone.out}`);
    const steps = [['front', 'r51 tty front'], ['back', 'r51 tty back & wait'], ['again', 'r51 tty again']].map(([name, write]) => [{ write: `${write}\n` }, { expect: `tty ${name}: [^\n]*\n` }]).flat();
    const shell = await pty(['bash', '--norc', '--noediting', '-i'], { cwd: '/tmp', env: { PS1: '$ ' }, steps: [{ expect: '\\$ ' }, ...steps, { write: 'exit\n' }] });
    const back = since(kernelVersion, '1.227.3') ? 'background' : 'foreground';
    assert.deepEqual(lines(shell), [tty('front', 'foreground'), tty('back', back), tty('again', 'foreground')], `started by bash: ${shell.out}`);
    rows += 4;
  }
  const left = await run(['bash', '-c', 'ls -A /tmp'], { cwd: '/tmp' });
  assert.doesNotMatch(left.stdout, /r51/, `no socket file stays behind: ${left.stdout}`);

  console.log(`slicc.libc: ${marker}`);
  if (baseline) console.log(`r51 baseline (${variant}, slicc-kernel ${kernelVersion}): ${wrong} of ${rows} rows differ from Linux as listed: getpgid knows no process, and abstract socket names are refused`);
  else console.log(`r51 (${variant}, slicc-kernel ${kernelVersion}): ${rows} rows: ${parts.map(([name]) => name).join(', ')}${abstract ? '' : '; this kernel refuses abstract names'}`);
}
