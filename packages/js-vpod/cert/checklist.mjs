import { DEFAULT, HOME, asUser, output, serveRegistry, sha256, vpodProcesses } from './lib/vpod.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  await serveRegistry(ctx);

  let r = await vpod(['vpod', '--version']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /^vpod 0\.8\.6 \(@capsule-run\/vpod 0\.8\.6, (base|aot) engine; @ai-ecoverse\/js-vpod 0\.8\.6-\d+\)\n$/);

  r = await vpod(['vpod', '--help']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /vpod start \[-n NAME\]/);

  r = await vpod(['vpod', 'info', '--json']);
  assert.equal(r.status, 0, output(r));
  const info = JSON.parse(r.stdout);
  assert.equal(info.network, 'none');
  assert.equal(info.defaultSnapshot, 'vsnap-base-256mb');
  assert.equal(info.dirs.sessions, `${HOME}/.local/state/vpod/sessions`);

  r = await vpod(['vpod', 'run', 'uname', '-a']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /downloading snapshot vsnap-base-256mb \(56\.6 MiB\) from registry\.vpod\.sh/);
  assert.match(r.stdout, /^Linux vpod 6\.18\.0-3-lts #4-Alpine SMP PREEMPT_DYNAMIC .* riscv64 Linux\n$/);

  r = await vpod(['vpod', 'pull', 'vsnap-base:latest']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, new RegExp(`vsnap-base-256mb is cached \\(56\\.6 MiB, sha256 ${DEFAULT.sha256}\\)`));
  assert.doesNotMatch(r.stderr, /downloading/);

  r = await vpod(['vpod', 'snapshots', '--json']);
  assert.equal(r.status, 0, output(r));
  const snaps = JSON.parse(r.stdout);
  assert.deepEqual(snaps.filter((s) => s.cached).map((s) => s.id), ['vsnap-base-256mb']);
  assert.equal(snaps.find((s) => s.id === 'vsnap-base-256mb').sha256, DEFAULT.sha256);

  r = await vpod(['vpod', 'run', '-n', 'work', 'cd /srv && export X=42 && echo kept > /root/note']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', '-n', 'work', 'echo "$X $(pwd) $(cat /root/note)"']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, '42 /srv kept\n', 'a new vpod process resumes the session: exported variable, working directory and files');

  r = await vpod(['vpod', 'run', '-n', 'work', 'python3', '-c', 'print(6 * 7)']);
  assert.equal(r.stdout, '42\n', 'several words are quoted for the guest');

  r = await vpod(['vpod', 'run', '-n', 'work', 'sh -c "echo out; echo err >&2; exit 7"']);
  assert.equal(r.status, 7, "the guest's exit status is vpod's");
  assert.equal(r.stdout, 'out\n');
  assert.equal(r.stderr, 'err\n');

  r = await vpod(['vpod', 'run', '-n', 'work', '--json', 'echo $X']);
  assert.equal(r.status, 0, output(r));
  assert.deepEqual((({ session, exitCode, stdout }) => ({ session, exitCode, stdout }))(JSON.parse(r.stdout)), { session: 'work', exitCode: 0, stdout: '42\n' });

  r = await vpod(['vpod', 'run', '-n', 'work', '-i', 'tr a-z A-Z'], { stdin: 'piped in\n' });
  assert.equal(r.stdout, 'PIPED IN\n', '-i passes stdin to the command');
  r = await vpod(['vpod', 'run', '-n', 'work', 'cat'], { stdin: 'not passed\n' });
  assert.equal(r.stdout, '', 'without -i the command gets no stdin');

  r = await vpod(['vpod', 'python', '-n', 'work', 'import json; data = [1, 2, 3]']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'python', '-n', 'work', 'print(json.dumps(sum(data)))']);
  assert.equal(r.stdout, '6\n', 'the Python REPL keeps its state across vpod processes');
  r = await vpod(['vpod', 'python', '-n', 'work', 'raise ValueError("nope")']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ValueError: nope/);

  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  await ctx.write(`${HOME}/all-bytes.bin`, bytes);
  r = await vpod(['vpod', 'put', '-n', 'work', 'all-bytes.bin', '/root/in/all.bin']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', '-n', 'work', 'sha256sum /root/in/all.bin']);
  assert.equal(r.stdout.split(' ')[0], sha256(bytes), 'put copies every byte value into the guest');
  r = await vpod(['vpod', 'get', '-n', 'work', '/root/in/all.bin', 'back/all.bin']);
  assert.equal(r.status, 0, output(r));
  assert.deepEqual([...(await ctx.readBytes(`${HOME}/back/all.bin`))], [...bytes], 'get copies every byte value out');
  r = await vpod(['vpod', 'get', '-n', 'work', '/root/missing', 'x.bin']);
  assert.notEqual(r.status, 0);
  assert.equal(await ctx.read(`${HOME}/x.bin`), null);

  const [a, b] = await Promise.all([
    vpod(['vpod', 'run', '-n', 'work', 'i=0; while [ $i -lt 20000 ]; do i=$((i+1)); done; echo first']),
    new Promise((done) => setTimeout(done, 300)).then(() => vpod(['vpod', 'run', '-n', 'work', 'echo second'])),
  ]);
  assert.equal(a.stdout, 'first\n');
  assert.equal(b.status, 1);
  assert.match(b.stderr, /session 'work' is busy/);

  r = await vpod(['vpod', 'ls', '--json']);
  const listed = JSON.parse(r.stdout);
  assert.deepEqual(listed.map((s) => [s.name, s.snapshot, s.live, s.busy]), [['default', 'vsnap-base-256mb', null, false], ['work', 'vsnap-base-256mb', null, false]]);

  r = await vpod(['vpod', 'run', '-n', 'work', '-s', 'vsnap-data-512mb', 'true']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /session 'work' runs snapshot vsnap-base-256mb/);
  r = await vpod(['vpod', 'run', '-s', 'no-such-snapshot', 'true']);
  assert.equal(r.status, 2);

  r = await vpod(['vpod', 'rm', 'work']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'ls', '--json']);
  assert.deepEqual(JSON.parse(r.stdout).map((s) => s.name), ['default']);
  assert.deepEqual(await vpodProcesses(vpod), [], 'no vpod process is left');
  r = await vpod(['vpod', 'run', '-n', 'work', 'echo ${X:-unset} $(pwd); test -e /root/note || echo gone']);
  assert.equal(r.stdout, 'unset /\ngone\n', 'after vpod rm the session starts from the snapshot');
  r = await vpod(['vpod', 'run', '-n', 'work', '--fresh', 'echo fresh']);
  assert.equal(r.stdout, 'fresh\n');
  await vpod(['vpod', 'rm', '--all']);
}
