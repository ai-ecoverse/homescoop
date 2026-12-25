const PROGRAM = 'def add(a, b)\n  a + b\nend\nx = add(1, 2)\nputs x\n';
const STEPS = 'b 5\\nc\\np x\\nc\\n';

const SESSION = String.raw`
cd remote || exit 9
wait_for() { for i in $(seq 300); do [[ $(<server.log) == *"$1"* ]] && return; sleep 0.1; done; echo "no '$1' in the server's output"; cat server.log; exit 8; }
: >server.log
timeout 120 rdbg --open $SERVER a.rb >server.log 2>&1 &
wait_for 'wait for debugger connection'
if [ -n "$REFUSED" ]; then
  printf '${STEPS}' | timeout 60 rdbg --attach $REFUSED >refused.log 2>&1
  [[ $(<refused.log) == *'in a.rb'* ]] && echo 'refused: no' || echo 'refused: yes'
  wait_for 'GreetingError'
fi
printf '${STEPS}' | timeout 60 rdbg --attach $CLIENT 2>&1
wait
echo '--- server'
cat server.log
`;

const WAYS = [
  ['a Unix socket', { SERVER: '', CLIENT: '' }],
  ['a port', { SERVER: '--host 127.0.0.1 --port 12381', CLIENT: '127.0.0.1 12381' }],
  ['a port with a cookie', { SERVER: '--host 127.0.0.1 --port 12382 --cookie cert', CLIENT: '--cookie cert 127.0.0.1 12382', REFUSED: '--cookie other 127.0.0.1 12382' }],
];

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const version = await run(['bash', '-lc', 'rdbg --version'], { cwd: '/tmp' });
  assert.equal(version.stdout, 'rdbg 1.11.2\n', `rdbg --version: ${version.stdout}${version.stderr}`);
  await addUser({ name: 'cone' });
  await write('/tmp/rdbg-remote.rb', PROGRAM);
  for (const user of ['root', 'cone']) {
    const cwd = user === 'cone' ? '/home/cone' : '/root';
    const as = { cwd, ...(user === 'cone' && { user }) };
    const made = await run(['bash', '-c', 'mkdir -p remote && cat /tmp/rdbg-remote.rb >remote/a.rb'], as);
    assert.equal(made.status, 0, `${user}: ${made.stdout}${made.stderr}`);
    for (const [name, env] of WAYS) {
      const r = await run(['bash', '-lc', SESSION], { ...as, env });
      const text = r.stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
      const out = `${user}, ${name}: rc=${r.status}\n${text}${r.stderr}`;
      const [client, server] = text.split('--- server\n');
      assert.equal(r.status, 0, out);
      assert.match(client, /DEBUGGER \(client\): Connected\./, `rdbg --attach connects: ${out}`);
      assert.match(client, /Stop by #\d+\s+BP - Line\s+.*a\.rb:5/, `the program stops at the breakpoint: ${out}`);
      assert.match(client, /^=> 3$/m, `p x prints 3: ${out}`);
      assert.match(server, /^3$/m, `the program runs to its end: ${out}`);
      if (env.REFUSED) assert.match(client, /^refused: yes$/m, `another cookie is refused, and the right one connects after it: ${out}`);
    }
  }
  console.log('rdbg 1.11.2: --open and --attach over a Unix socket, a port and a port with a cookie, as root and cone: breakpoint, p x, and the program runs to its end');
}
