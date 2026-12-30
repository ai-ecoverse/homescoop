import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';

const banner = (port) =>
  new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(10000, () => socket.destroy(new Error(`no banner on port ${port}`)));
    socket.once('error', reject);
    socket.once('data', (data) => {
      socket.destroy();
      resolve(data.toString());
    });
  });

export default async function everyday(ctx) {
  const { addUser, assert, authorize, freePort, gitUrl, hostKeyPub, hostUser, hostXfer, password, pty, runAs, sshdPort } = ctx;
  await addUser({ name: 'cone' });
  const peer = `${hostUser}@sshd.cert.internal`;

  for (const [user, home] of [['root', '/root'], ['cone', '/home/cone']]) {
    const dir = `${home}/everyday`;
    const remote = join(hostXfer, `everyday-${user}`);
    rmSync(remote, { recursive: true, force: true });
    mkdirSync(remote, { recursive: true });
    const sh = async (script) => runAs(user, ['bash', '-c', `cd ${dir} && ${script}`]);
    const ok = async (script) => {
      const r = await sh(script);
      assert.equal(r.status, 0, `${user}: ${script}: ${r.status} ${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    const terminal = (command, o) => pty(['bash', '-c', `cd ${dir} && ${command}`], { cwd: '/', ...(user !== 'root' && { user }), ...o });

    const made = await runAs(user, ['bash', '-c', `rm -rf ${dir} && mkdir -p -m 700 ${dir} && cd ${dir} && ssh-keygen -q -t ed25519 -N '' -f key`]);
    assert.equal(made.status, 0, `${user}: ${made.stderr}`);
    authorize(await ok('cat key.pub'));
    const options = '-F /dev/null -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=known -o IdentitiesOnly=yes -i key';
    const batch = `${options} -o BatchMode=yes`;
    assert.equal(await ok(`ssh ${batch} ${peer} 'echo in; echo err >&2; exit 0' 2>err; cat err | tail -1`), 'in\nerr\n');

    const guest = '-F /dev/null -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PubkeyAuthentication=no';
    const typed = await terminal(`ssh ${guest} -o PreferredAuthentications=password visitor@password.cert.internal true`, {
      steps: [
        { expect: "visitor@password\\.cert\\.internal's password: ", timeoutMs: 20000 },
        { write: 'wrong\r' },
        { expect: "Permission denied, please try again[\\s\\S]*'s password: " },
        { write: `${password}\r` },
      ],
    });
    assert.equal(typed.status, 0, `${user}: password login: ${JSON.stringify(typed)}`);
    assert.match(typed.out, /none-ok/);
    assert.ok(!typed.out.includes(password), `${user}: the password is on the terminal`);
    const answered = await terminal(`ssh ${guest} -o PreferredAuthentications=keyboard-interactive visitor@password.cert.internal true`, {
      steps: [
        { expect: 'Two questions\\r?\\n[^\\n]*Password: ', timeoutMs: 20000 },
        { write: `${password}\r` },
        { expect: 'Colour: ' },
        { write: 'blue\r' },
      ],
    });
    assert.equal(answered.status, 0, `${user}: keyboard-interactive login: ${JSON.stringify(answered)}`);
    assert.match(answered.out, /none-ok/);

    const session = await terminal(`ssh -t ${options} ${peer} 'trap "echo got-int" INT; trap "stty size" WINCH; stty size; echo ready; n=0; while [ $n -lt 100 ]; do sleep 0.2; n=$((n+1)); done'`, {
      cols: 90,
      rows: 20,
      steps: [
        { expect: '20 90[\\s\\S]*ready', timeoutMs: 20000 },
        { sleepMs: 500 },
        { resize: [111, 42] },
        { expect: '42 111' },
        { write: '\x03' },
        { expect: 'got-int' },
        { write: '\r~.' },
      ],
    });
    assert.ok(!session.failedStep, `${user}: ssh -t: ${JSON.stringify(session)}`);
    assert.equal(session.status, 255, `${user}: ~. ends the session: ${session.status} ${session.out}`);

    const back = await freePort();
    const socks = [5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1, sshdPort >> 8, sshdPort & 255].map((n) => `\\x${n.toString(16).padStart(2, '0')}`).join('');
    await ok('rm -f tunnel.done');
    const tunnel = sh([
      `{ ssh ${batch} -N -o ExitOnForwardFailure=yes -L 2022:127.0.0.1:${sshdPort} -D 1080 -R 127.0.0.1:${back}:sshd.cert.internal:22 ${peer} 2>tunnel.err & p=$!; }`,
      'for i in $(seq 1 100); do (: < /dev/tcp/127.0.0.1/1080) 2>/dev/null && break; sleep 0.1; done',
      `ssh ${batch} -o HostKeyAlias=sshd.cert.internal -p 2022 ${hostUser}@127.0.0.1 echo through-L`,
      `exec 3<>/dev/tcp/127.0.0.1/1080`,
      `printf '${socks}' > socks && cat socks >&3`,
      'timeout 10 head -c 19 <&3 | tail -c 7; echo; exec 3>&-',
      'for i in $(seq 1 200); do [ -e tunnel.done ] && break; sleep 0.1; done',
      'kill $p; wait $p; echo "rc=$?"; cat tunnel.err >&2',
    ].join('\n'));
    let reached;
    for (const until = Date.now() + 20000; !reached && Date.now() < until; ) {
      reached = await banner(back).catch(() => undefined);
      if (!reached) await new Promise((r) => setTimeout(r, 200));
    }
    await ok('touch tunnel.done');
    const forwarded = await tunnel;
    const report = `${user}: ${forwarded.stdout}${forwarded.stderr}`;
    assert.match(forwarded.stdout, /^through-L$/m, `-L: ${report}`);
    assert.match(forwarded.stdout, /^SSH-2\.0$/m, `-D: ${report}`);
    assert.match(reached ?? '', /^SSH-2\.0-OpenSSH_/, `-R: ${report}`);
    assert.match(forwarded.stdout, /^rc=0$/m, report);
    const stdio = await ok(`{ sleep 2; } | ssh ${batch} -W 127.0.0.1:${sshdPort} ${peer} | head -1`);
    assert.match(stdio, /^SSH-2\.0-OpenSSH_/, `${user}: -W`);

    await ok('mkdir -p tree/a/b "tree/with space" && echo one > tree/one && echo two > tree/a/two && echo three > tree/a/b/three && echo four > "tree/with space/four" && echo dot > tree/.dot && chmod 640 tree/one && chmod 750 tree/a && touch -d @1700000000 tree/one tree/a');
    const listing = (root) => `(cd ${root} && shopt -s globstar dotglob && for f in **; do [ ! -f "$f" ] || echo "$f $(< "$f")"; done)`;
    const want = await ok(listing('tree'));
    assert.equal(want.trim().split('\n').length, 5, want);
    for (const [name, flags] of [['sftp', ''], ['legacy', '-O']]) {
      await ok(`scp -q -r -p ${flags} ${batch} tree ${peer}:${remote}/${name}`);
      const sent = statSync(join(remote, name, 'one'));
      assert.equal(sent.mode & 0o777, 0o640, `${user}: scp -p ${flags} up, mode`);
      assert.equal(sent.mtimeMs, 1700000000000, `${user}: scp -p ${flags} up, time`);
      assert.equal(statSync(join(remote, name, 'a')).mode & 0o777, 0o750);
      await ok(`scp -q -r -p ${flags} ${batch} ${peer}:${remote}/${name} back-${name}`);
      assert.equal(await ok(listing(`back-${name}`)), want, `${user}: scp -r ${flags}`);
      assert.equal(await ok(`stat -c '%a %Y' back-${name}/one back-${name}/a`), '640 1700000000\n750 1700000000\n', `${user}: scp -p ${flags} down`);
    }
    await ok(`printf 'put -R -p -f tree ${remote}/put\\nget -R -p -f ${remote}/put got\\nls -1 ${remote}/put\\nbye\\n' > batch && sftp -q -b batch ${batch} ${peer}`);
    assert.equal(await ok(listing('got')), want, `${user}: sftp put -R and get -R`);
    assert.equal(await ok("stat -c '%a %Y' got/one got/a"), '640 1700000000\n750 1700000000\n', `${user}: sftp -p`);
    assert.deepEqual(readdirSync(join(remote, 'put')).sort(), ['.dot', 'a', 'one', 'with space']);
    assert.equal(readFileSync(join(remote, 'put/with space/four'), 'utf8'), 'four\n');
    writeFileSync(join(remote, 'umask'), 'x');

    await ok('mkdir -p list && cd list && touch a.txt b.txt "c d.txt" other');
    const lls = await terminal(`sftp -q ${options} ${peer}`, {
      steps: [
        { expect: 'sftp> ', timeoutMs: 20000 },
        { write: 'lcd list\r' },
        { expect: 'sftp> ' },
        { write: 'lls\r' },
        { expect: 'a\\.txt[\\s\\S]*b\\.txt[\\s\\S]*c d\\.txt[\\s\\S]*other[\\s\\S]*sftp> ' },
        { write: 'lls -1 "c d.txt" a*\r' },
        { expect: 'a\\.txt\\r\\n[^\\n]*c d\\.txt[^\\n]*\\r\\n[^\\n]*sftp> ' },
        { write: 'lls none\r' },
        { expect: 'none[\\s\\S]*exited with status 2[\\s\\S]*sftp> ' },
        { write: '!echo shell | tr a-z A-Z\r' },
        { expect: 'SHELL[\\s\\S]*sftp> ' },
        { write: `cd ${remote}\r` },
        { expect: 'sftp> ' },
        { write: 'pwd\r' },
        { expect: `Remote working directory: \\S*everyday-${user}[\\s\\S]*sftp> ` },
        { write: 'bye\r' },
      ],
    });
    assert.ok(!lls.failedStep, `${user}: sftp at the terminal: ${JSON.stringify(lls)}`);
    assert.equal(lls.status, 0, lls.out);

    await ok(`mkdir -p hosts && cp known hosts/known && echo "other.cert.internal $(cut -d' ' -f1,2 key.pub)" >> hosts/known && chmod 644 hosts/known`);
    const removed = await ok('ssh-keygen -R sshd.cert.internal -f hosts/known');
    assert.match(removed, /hosts\/known updated\.\r?\nOriginal contents retained as hosts\/known\.old/, `${user}: ${removed}`);
    assert.match(await ok('cat hosts/known'), /^other\.cert\.internal ssh-ed25519 \S+\n$/, `${user}: -R keeps the other host`);
    assert.equal(await ok('cat hosts/known.old; stat -c %a hosts/known; ls hosts'), `${await ok('cat known')}other.cert.internal ${(await ok('cut -d" " -f1,2 key.pub')).trim()}\n644\nknown\nknown.old\n`, `${user}: -R keeps a copy, the mode and no other file`);
    await ok('ssh-keygen -H -f hosts/known 2>/dev/null');
    assert.match(await ok('cat hosts/known'), /^\|1\|\S+ ssh-ed25519 \S+\n$/, `${user}: -H`);
    assert.match(await ok('ssh-keygen -F other.cert.internal -f hosts/known'), /found: line 1/);

    const key = hostKeyPub.split(' ').slice(0, 2).join(' ');
    const connect = (known, checking) => sh(`${known} > strict; ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=${checking} -o UserKnownHostsFile=strict -o IdentitiesOnly=yes -i key ${peer} echo in`);
    const fresh = await connect(':', 'accept-new');
    assert.equal(fresh.stdout, 'in\n', `${user}: a new host key: ${fresh.stderr}`);
    assert.match(fresh.stderr, /Permanently added 'sshd\.cert\.internal' \(ED25519\) to the list of known hosts/);
    assert.equal((await connect(`echo 'sshd.cert.internal ${key}'`, 'yes')).stdout, 'in\n');
    const changed = await connect(`echo "sshd.cert.internal $(cut -d' ' -f1,2 key.pub)"`, 'accept-new');
    assert.equal(changed.status, 255);
    assert.match(changed.stderr, /REMOTE HOST IDENTIFICATION HAS CHANGED/);
    const revoked = await connect(`printf 'sshd.cert.internal ${key}\\n@revoked * ${key}\\n'`, 'accept-new');
    assert.equal(revoked.status, 255, `${user}: a revoked host key: ${revoked.stdout}`);
    assert.match(revoked.stderr, /REVOKED HOST KEY DETECTED/);

    const git = await sh(`GIT_SSH_COMMAND='ssh ${batch}' git clone -q ${gitUrl} clone && git -C clone log -1 --format=%s`);
    assert.equal(git.status, 0, `${user}: git clone: ${git.stderr}`);
    rmSync(remote, { recursive: true, force: true });
    console.log(`everyday: ${user}: key, password and keyboard-interactive logins, ssh -t with ^C and a resize, -L, -D, -R, -W, scp -r and sftp both ways, lls, ssh-keygen -R, -H and -F, new, changed and revoked host keys, git clone`);
  }
}
