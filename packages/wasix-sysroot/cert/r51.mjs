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
  ['inet_addr', 'c0000207 ffffffff', 'missing'],
];
const RARE = new Set(['blocked across pthread_create', 'after unblocking']);
const DONE = [['r51 done', '']];
const since = (version, want) => {
  const [a, b] = [version, want].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at < 0 || a[at] > b[at];
};

export default async function ({ assert, run, wasm, variant, kernelVersion }) {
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
    const r = await run(['r51', arg], { cwd: '/tmp' });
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
  const left = await run(['bash', '-c', 'ls -A /tmp'], { cwd: '/tmp' });
  assert.doesNotMatch(left.stdout, /r51/, `no socket file stays behind: ${left.stdout}`);

  console.log(`slicc.libc: ${marker}`);
  if (baseline) console.log(`r51 baseline (${variant}, slicc-kernel ${kernelVersion}): ${wrong} of ${rows} rows differ from Linux as listed: getpgid knows no process, and abstract socket names are refused`);
  else console.log(`r51 (${variant}, slicc-kernel ${kernelVersion}): ${rows} rows: ${parts.map(([name]) => name).join(', ')}${abstract ? '' : '; this kernel refuses abstract names'}`);
}
