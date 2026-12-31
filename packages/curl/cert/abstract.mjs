import { runRows } from './lib/rows.mjs';

const LISTENER = String.raw`
use strict; use warnings; use Socket;
my ($name, $times) = @ARGV; $name =~ s/^@/\0/; $name =~ s/%([0-9a-f]{2})/chr hex $1/ge;
socket my $s, PF_UNIX, SOCK_STREAM, 0 or die "socket: $!"; bind $s, pack_sockaddr_un($name) or die "bind: $!"; listen $s, 5 or die "listen: $!";
open my $ready, ">", "ready" or die; close $ready;
for (1 .. $times) { accept my $c, $s or die "accept: $!"; my ($head, $body) = ("", ""); while (<$c>) { last if /^\r?$/; $head .= $_ }
  if ($head =~ /^content-length: (\d+)/mi) { read $c, $body, $1 } my ($line, $host) = ($head =~ /^(.*?)\r/, $head =~ /^host: (.*?)\r/mi);
  my $out = $line =~ m{ /big } ? "0123456789abcdef" x 65536 : "$line, $host, $body\n"; syswrite $c, "HTTP/1.1 200 OK\r\nContent-Length: " . length($out) . "\r\nConnection: close\r\n\r\n"; print $c $out; close $c }
`;

export default async function abstract(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const as = { cwd: '/home/cone', user: 'cone' };
  const sh = async (script, ...args) => run(['bash', '--norc', '-c', script, 'abstract', ...args], as);
  const wrote = await sh('mkdir sockets && printf %s "$1" > listener.pl', LISTENER);
  assert.equal(wrote.status, 0, wrote.stderr);
  const served = (name, curls, times = 1) => sh(`cd sockets && rm -rf -- * && { timeout 60 perl ../listener.pl "$1" ${times} & pid=$!; } && for ((i = 0; i < 300; i++)); do [[ -e ready ]] && break; sleep 0.1; done; ${curls}; kill $pid 2>/dev/null; wait $pid; rm -f ready; ls -A`, name);
  const got = async (name, curls, want, times) => {
    const r = await served(name, curls, times);
    assert.ok(r.stdout === want && r.stderr === '', JSON.stringify([r.stdout, r.stderr]).slice(0, 300));
  };
  const long = 'x'.repeat(107);
  const rows = [
    ['--abstract-unix-socket gets a page', () => got('@svc', 'curl -sS --abstract-unix-socket svc http://localhost/hello', 'GET /hello HTTP/1.1, localhost, \n')],
    ['-d sends a body', () => got('@svc', 'curl -sS -d name=value --abstract-unix-socket svc http://api.test/form', 'POST /form HTTP/1.1, api.test, name=value\n')],
    ['two requests, one after the other', () => got('@svc', 'curl -sS --abstract-unix-socket svc http://localhost/1 http://localhost/2', 'GET /1 HTTP/1.1, localhost, \nGET /2 HTTP/1.1, localhost, \n', 2)],
    ['a page of 1 MiB', () => got('@svc', 'curl -sS --abstract-unix-socket svc http://localhost/big | wc -c', '1048576\n')],
    ['abstract-unix-socket in a config file', () => got('@svc', 'curl -sS -K - http://localhost/k <<< "abstract-unix-socket = svc"', 'GET /k HTTP/1.1, localhost, \n')],
    ['a name with a slash and a space', () => got('@run/my service', 'curl -sS --abstract-unix-socket "run/my service" http://localhost/s', 'GET /s HTTP/1.1, localhost, \n')],
    ['the longest name, 107 bytes', () => got(`@${long}`, `curl -sS --abstract-unix-socket ${long} http://localhost/l`, 'GET /l HTTP/1.1, localhost, \n')],
    ['--unix-socket with a path', () => got('here.sock', 'curl -sS --unix-socket here.sock http://localhost/p; rm here.sock', 'GET /p HTTP/1.1, localhost, \n')],
    ['nobody listens: 7, and no file is left', async () => {
      const r = await sh('cd sockets && rm -rf -- * && curl -s --abstract-unix-socket none http://localhost/; echo "$?"; curl -s --unix-socket @none http://localhost/; echo "$?"; ls -A');
      assert.equal(r.stdout, '7\n7\n');
    }],
    ['part of a name is another name: 7', () => got('@service', 'curl -s --abstract-unix-socket serv http://localhost/; echo "$?"', '7\n')],
  ];
  await runRows(assert, 'abstract', rows);
}
