const SCRIPT = `
fd = File.open("/dev/tty1", File::RDWR | File::NOCTTY)
r, = IO.pipe
all = { stdin: $stdin, stdout: $stdout, stderr: $stderr, dup: $stdout.dup, for_fd: IO.for_fd($stdin.fileno, autoclose: false), opened: fd, pipe: r, file: File.open("/etc/passwd") }
all.each { |name, io| puts "#{name}=#{io.ttyname.inspect}." }
puts "tty=#{IO.popen("tty", in: :in, &:read).chomp}."
`;
const SINCE = [1, 229, 5];
const TERMINAL = ['stdin', 'stdout', 'stderr', 'dup', 'for_fd', 'opened'];

export default async function ({ run, pty, assert, kernel }) {
  const version = String(kernel?.version ?? '').split('.').map((part) => parseInt(part, 10));
  assert.ok(version.length === 3 && version.every(Number.isInteger), `the kernel's version: ${kernel?.version}`);
  const at = version.findIndex((part, i) => part !== SINCE[i]);
  const r = await pty(['ruby', '-rio/console', '-e', SCRIPT], { cwd: '/tmp' });
  if (at >= 0 && version[at] < SINCE[at]) {
    assert.match(r.out, /in 'IO#ttyname': .*ttyname_r\(0\)/, `ttyname on slicc-kernel ${kernel.version}: ${JSON.stringify(r.out)}`);
    assert.equal(r.status, 1, r.out);
    console.log(`ttyname: slicc-kernel ${kernel.version} doesn't know the terminal's name, so Ruby raises an error`);
    return;
  }
  const got = Object.fromEntries([...r.out.matchAll(/^(\w+)=(.*)\.\r?$/gm)].map(([, name, value]) => [name, value]));
  const tty = got.tty;
  assert.match(String(tty), /^\/dev\/tty\d+$/, `tty: ${JSON.stringify(r.out)}`);
  assert.deepEqual(got, { ...Object.fromEntries(TERMINAL.map((name) => [name, `"${tty}"`])), pipe: 'nil', file: 'nil', tty }, `ttyname: ${JSON.stringify(got)}`);
  assert.equal(r.status, 0, r.out);
  const piped = await run(['ruby', '-rio/console', '-e', 'p [$stdin, $stdout, $stderr].map(&:ttyname)'], { cwd: '/tmp' });
  assert.equal(piped.stdout, '[nil, nil, nil]\n', piped.stderr);
  console.log(`ttyname: ${TERMINAL.length} descriptors of the terminal are ${tty}, a pipe and a file are nil`);
}
