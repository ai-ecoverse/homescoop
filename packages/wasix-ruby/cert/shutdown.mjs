const SCRIPT = String.raw`
require 'socket'; require 'io/wait'
$stdout.sync = true
PAIRS = {
  'unix' => -> { UNIXSocket.pair },
  'tcp' => -> { s = TCPServer.new('127.0.0.1', 0); c = TCPSocket.new('127.0.0.1', s.addr[1]); [s.accept, c] },
}
def after(s) = s.wait_readable(1) ? ((d = s.recv(99)).nil? || d.empty? ? 'end' : d) : 'waits'
def sent(s) = begin; s.write('more'); 'works'; rescue SystemCallError => e; e.class.name; end
puts "constants: #{[Socket::SHUT_RD, Socket::SHUT_WR, Socket::SHUT_RDWR].join(' ')}"
PAIRS.each do |name, make|
  [1, :WR, :SHUT_WR, 'SHUT_WR', Socket::SHUT_WR].each do |how|
    a, b = make.()
    a.write 'data'
    puts "#{name}, #{how.inspect}: #{a.shutdown(how)} #{after b} #{after b}, write #{sent a}, back #{b.write('reply') && after(a)}"
  end
  [0, :RD].each { |how| a, b = make.(); puts "#{name}, #{how.inspect}: #{a.shutdown(how)} #{after a}, write #{sent a} #{after b}" }
  [2, :RDWR, nil].each { |how| a, b = make.(); puts "#{name}, #{how.inspect}: #{how ? a.shutdown(how) : a.shutdown} #{after a} #{after b}, write #{sent a}" }
  [3, -1].each { |how| a, b = make.(); r = begin; a.shutdown(how); rescue ArgumentError => e; e.class; end; puts "#{name}, #{how}: #{r}, write #{sent a} #{after b}" }
end
a, b = UNIXSocket.pair
io = IO.for_fd(a.fileno, 'r+', autoclose: false)
io.close_write
puts "IO#close_write: #{after b}, back #{b.write('reply') && after(a)}"
a, b = UNIXSocket.pair
io = IO.for_fd(a.fileno, 'r+', autoclose: false)
io.close_read
puts "IO#close_read: #{after a}, write #{sent a} #{after b}"
server = TCPServer.new('127.0.0.1', 0)
worker = Thread.new { c = server.accept; c.write c.read.bytesize; c.close }
client = TCPSocket.new('127.0.0.1', server.addr[1])
client.write 'x' * 200_000
client.shutdown 1
puts "request and reply: #{client.wait_readable(10) ? client.read : 'waits'}"
exit! 0
`;
const WANT = [
  'constants: 0 1 2',
  ...['unix', 'tcp'].flatMap((name) => [
    ...['1', ':WR', ':SHUT_WR', '"SHUT_WR"', '1'].map((how) => `${name}, ${how}: 0 data end, write Errno::EPIPE, back reply`),
    ...['0', ':RD'].map((how) => `${name}, ${how}: 0 end, write works more`),
    ...['2', ':RDWR', 'nil'].map((how) => `${name}, ${how}: 0 end end, write Errno::EPIPE`),
    ...['3', '-1'].map((how) => `${name}, ${how}: ArgumentError, write works more`),
  ]),
  'IO#close_write: end, back reply',
  'IO#close_read: end, write works more',
  'request and reply: 200000',
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['ruby', '-e', SCRIPT], { cwd: '/tmp' });
  const got = r.stdout.trimEnd().split('\n');
  assert.deepEqual(got, WANT, `shutdown: ${got.join('; ')} ${r.stderr}`);
  assert.equal(r.status, 0, r.stderr);
  console.log(`shutdown: ${WANT.length} rows: 0, 1 and 2 and the names close reading, writing and both, for Unix and TCP sockets; a client that stops writing gets the reply`);
}
