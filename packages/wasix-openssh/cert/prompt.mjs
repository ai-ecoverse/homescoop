const KEY = '/root/prompt/id';

export default async function prompt(ctx) {
  const { assert, published, pty, run, hostUser } = ctx;
  const made = await run(['bash', '-c', `mkdir -p /root/prompt && ssh-keygen -q -t ed25519 -N secret -f ${KEY}`]);
  assert.equal(made.status, 0, made.stderr);

  const at = async (trap, command, key) => {
    const script = `${trap}; ${command}; echo "rc=$?"; case " $(stty -a) " in *" -echo "*) echo echo=off;; *) echo echo=on;; esac`;
    const t = await pty(['bash', '-c', script], {
      steps: [{ expect: 'passphrase', timeoutMs: 20000 }, { sleepMs: 1500 }, { write: key }, { expect: 'echo=o', timeoutMs: 5000 }],
      timeoutMs: 5000,
    });
    if (t.failedStep) return 'still at the prompt';
    return (t.out.match(/rc=\d+|echo=\w+/g) ?? []).join(' ');
  };
  const keygen = (path) => `${path} -y -f ${KEY}`;
  const login = (path) => `${path} -F /dev/null -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o IdentitiesOnly=yes -o PreferredAuthentications=publickey -i ${KEY} ${hostUser}@sshd.cert.internal true`;
  const authorized = await run(['ssh-keygen', '-y', '-P', 'secret', '-f', KEY]);
  assert.equal(authorized.status, 0, authorized.stderr);
  ctx.authorize(authorized.stdout);

  for (const [tool, command] of [['ssh-keygen', keygen], ['ssh', login]]) {
    const old = await published(tool, '10.6.0-15');
    for (const [name, key, rc] of [['^C', '\x03', 130], ['^\\', '\x1c', 131]]) {
      for (const [which, path] of [['this build', tool], ['the published build', old]])
        assert.equal(await at('trap : INT QUIT', command(path), key), `rc=${rc} echo=on`, `${name} at ${tool}'s passphrase prompt, ${which}`);
    }
    const ended = await at('trap "" INT QUIT', command(tool), '\x03');
    assert.match(ended, /^rc=[1-9]\d* echo=on$/, `^C at ${tool}'s prompt when the caller ignores SIGINT: ${ended}`);
    assert.equal(await at('trap "" INT QUIT', command(old), '\x03'), 'still at the prompt', `the published ${tool} when the caller ignores SIGINT`);
  }
  console.log('prompt: ^C and ^\\ at a passphrase prompt end ssh-keygen and ssh (130, 131) and turn echo back on, as in the published build; when the caller ignores SIGINT, ^C now ends the prompt too (OpenSSH 10.6p2)');
}
