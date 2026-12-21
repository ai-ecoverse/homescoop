export default async function ({ run, addUser, assert }) {
  const account = await addUser({ name: 'keydir' });
  for (const { name, home, uid } of [{ name: 'root', home: '/root', uid: 0 }, account]) {
    const call = (argv, stdin) => run(argv, { user: name, cwd: home, stdin });
    const ok = async (argv, stdin) => {
      const r = await call(argv, stdin);
      assert.equal(r.status, 0, `${name}: ${argv[0]}: ${r.stderr}`);
      return r.stdout.trimEnd();
    };
    const stat = (path) => ok(['stat', '-c', '%F %u %a', path]);
    const dir = await ok(['mktemp', '-d', `${home}/agent.XXXXXXXX`]);
    assert.ok(dir.startsWith(`${home}/agent.`), 'a fresh agent homedir');
    const keydir = `${dir}/private-keys-v1.d`;
    const server = ['gpg-agent', '--homedir', dir, '--server'];
    try {
      await ok(server, 'BYE\n');
      assert.equal(await stat(keydir), `directory ${uid} 700`);
      await ok(['chmod', '751', keydir]);
      await ok(server, 'BYE\n');
      assert.equal(await stat(keydir), `directory ${uid} 750`);

      try {
        const reply = await ok(['gpg-connect-agent', '--homedir', dir, 'GETINFO socket_name', '/bye']);
        const socket = /^D (\/[^\r\n]+)$/m.exec(reply)?.[1];
        assert.ok(socket, `${name}: the running agent reports its socket: ${reply}`);
        assert.equal(await stat(socket), `socket ${uid} 700`);
        const key = await ok(['gpg', '--homedir', dir, '--no-autostart', '--batch', '--passphrase', '', '--pinentry-mode', 'loopback', '--cert-digest-algo', 'SHA384', '--status-fd', '1', '--quick-gen-key', `Agent ${name} <${name}@example.org>`, 'nistp384', 'sign', 'never']);
        assert.match(key, /^\[GNUPG:\] KEY_CREATED P [A-F0-9]{40}\b/m, `${name}: gpg uses the running agent: ${key}`);
      } finally {
        await ok(['gpgconf', '--homedir', dir, '--kill', 'gpg-agent']);
      }

      if (uid !== 0) {
        const other = `${dir}/invalid`;
        const target = `${other}/data`;
        const link = `${other}/private-keys-v1.d`;
        await ok(['mkdir', '-m', '700', other, target]);
        await ok(['touch', `${target}/empty`]);
        await ok(['chmod', '701', target]);
        assert.equal(await stat(target), `directory ${uid} 701`);
        await ok(['ln', '-s', 'data', link]);
        const refused = await call(['gpg-agent', '--homedir', other, '--server'], 'BYE\n');
        assert.equal(refused.status, 2, refused.stderr);
        const message = `refusing '${link}': use a directory, not a symbolic link or other file`;
        assert.equal(refused.stderr.split('\n').filter((line) => line.endsWith(message)).length, 1, refused.stderr);
        assert.equal(await ok(['readlink', link]), 'data');
        assert.equal(await stat(target), `directory ${uid} 701`);
        assert.equal(await ok(['ls', '-A', target]), 'empty');
        assert.equal(await ok(['stat', '-c', '%s', `${target}/empty`]), '0');
      }
    } finally {
      await ok(['rm', '-rf', dir]);
    }
  }
  console.log('agent-keydir: PASS new and existing directory modes; root and user each used a running agent on a private socket; linked directory refused');
}
