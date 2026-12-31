const SCRIPT = `
fd = File.open("/dev/tty1", File::RDWR | File::NOCTTY)
r, = IO.pipe
all = { stdin: $stdin, stdout: $stdout, stderr: $stderr, dup: $stdout.dup, for_fd: IO.for_fd($stdin.fileno, autoclose: false), opened: fd, pipe: r, file: File.open("/etc/passwd") }
all.each { |name, io| puts "#{name}=#{io.ttyname.inspect}." }
puts "tty=#{IO.popen("tty", in: :in, &:read).chomp}."
`;
const TERMINAL = ['stdin', 'stdout', 'stderr', 'dup', 'for_fd', 'opened'];

export default async function ({ run, pty, assert }) {
  const r = await pty(['ruby', '-rio/console', '-e', SCRIPT], { cwd: '/tmp' });
  const got = Object.fromEntries([...r.out.matchAll(/^(\w+)=(.*)\.\r?$/gm)].map(([, name, value]) => [name, value]));
  const tty = got.tty;
  assert.match(String(tty), /^\/dev\/tty\d+$/, `tty: ${JSON.stringify(r.out)}`);
  assert.deepEqual(got, { ...Object.fromEntries(TERMINAL.map((name) => [name, `"${tty}"`])), pipe: 'nil', file: 'nil', tty }, `ttyname: ${JSON.stringify(got)}`);
  assert.equal(r.status, 0, r.out);
  const piped = await run(['ruby', '-rio/console', '-e', 'p [$stdin, $stdout, $stderr].map(&:ttyname)'], { cwd: '/tmp' });
  assert.equal(piped.stdout, '[nil, nil, nil]\n', piped.stderr);
  console.log(`ttyname: ${TERMINAL.length} descriptors of the terminal are ${tty}, a pipe and a file are nil`);
}
