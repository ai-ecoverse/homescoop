const DIR = '/root/config';

export default async function config(ctx) {
  const { assert, hostUser, published, run, sshdPort, writeFile } = ctx;
  const old = await published('ssh');
  const sh = (script) => run(['bash', '-c', `cd ${DIR} && ${script}`]);
  const wiped = await run(['bash', '-c', `rm -rf ${DIR} && mkdir -p -m 700 ${DIR}/conf.d`]);
  assert.equal(wiped.status, 0, wiped.stderr);
  const common = ['  HostName sshd.cert.internal', `  User ${hostUser}`, '  IdentityFile /root/.ssh/id_ed25519', '  IdentitiesOnly yes', '  BatchMode yes', '  StrictHostKeyChecking accept-new', `  UserKnownHostsFile ${DIR}/known`];
  const both = async (what, lines, script) => {
    await writeFile(`${DIR}/config`, `${lines.join('\n')}\n`, { mode: 0o600 });
    const results = [];
    for (const ssh of [old, 'ssh']) {
      const interval = `interval() { local key value; while read -r key value; do [[ $key != serveraliveinterval ]] || echo "$key $value"; done < <(${ssh} -F ${DIR}/config -G "$1"); }`;
      const r = await sh(`rm -f known cm-*; ${interval}; ${script(`${ssh} -F ${DIR}/config`)}`);
      const clean = (s) => s.replace(/\r/g, '').replace(/^Warning: Permanently added .*\n/gm, '').replace(/\/tmp\/published\/[^/]+\//g, '').replace(/(cm-[0-9a-f]+)\.\w{16}/g, '$1.X').replace(/cm-[0-9a-f]{40}/g, 'cm-HASH').replace(/pid=\d+/g, 'pid=N');
      results.push({ status: r.status, stdout: clean(r.stdout), stderr: clean(r.stderr) });
    }
    console.log(`config: ${what}: ${JSON.stringify(results[1])}${JSON.stringify(results[0]) === JSON.stringify(results[1]) ? '' : `; the published ssh: ${JSON.stringify(results[0])}`}`);
    return results;
  };
  const same = async (what, lines, script, expected) => {
    const [before, now] = await both(what, lines, script);
    assert.deepEqual(now, before, `${what}: this build and the published one differ`);
    assert.equal(now.status, expected.status, `${what}: ${JSON.stringify(now)}`);
    if (expected.stdout !== undefined) assert.equal(now.stdout, expected.stdout, what);
    if (expected.stderr) assert.match(now.stderr, expected.stderr, what);
  };

  await writeFile(`${DIR}/conf.d/10-host.conf`, `${['Host included', ...common].join('\n')}\n`);
  await writeFile(`${DIR}/conf.d/20-other.conf`, 'Host *\n  ServerAliveInterval 7\n');
  await same('Include with a wildcard', [`Include ${DIR}/conf.d/*.conf`], (ssh) => `${ssh} included echo in && interval included`, { status: 0, stdout: 'in\nserveraliveinterval 7\n' });
  await same('Include of a file that is not there', [`Include ${DIR}/none/*.conf`, 'Host a', ...common], (ssh) => `${ssh} a echo in`, { status: 0, stdout: 'in\n' });
  await same('Match host, user and originalhost', ['Match originalhost short', ...common, `Match host sshd.cert.internal user ${hostUser}`, '  ServerAliveInterval 9'], (ssh) => `${ssh} short echo in && interval short && interval elsewhere`, { status: 0, stdout: 'in\nserveraliveinterval 9\nserveraliveinterval 0\n' });
  await same('Match final', ['Host a', ...common, 'Match final host sshd.cert.internal', '  ServerAliveInterval 11'], (ssh) => `interval a`, { status: 0, stdout: 'serveraliveinterval 11\n' });
  await same('Match exec', ['Match exec "true"', '  ServerAliveInterval 13', 'Host a', ...common], (ssh) => `${ssh} a echo in`, { status: 255, stdout: '', stderr: /fork/ });
  await same('ProxyJump', ['Host a', ...common, '  ProxyJump jump.cert.internal'], (ssh) => `${ssh} a echo in`, { status: 255, stdout: '', stderr: /fork failed: Function not implemented/ });
  await same('ProxyCommand', ['Host a', ...common, '  ProxyCommand nc %h %p'], (ssh) => `${ssh} a echo in`, { status: 255, stdout: '', stderr: /fork failed: Function not implemented/ });
  await same('ProxyCommand none and ProxyJump none', ['Host a', ...common, '  ProxyJump none', 'Host b', ...common, '  ProxyCommand none'], (ssh) => `${ssh} a echo in && ${ssh} b echo in`, { status: 0, stdout: 'in\nin\n' });
  await same('LocalCommand', ['Host a', ...common, '  PermitLocalCommand yes', '  LocalCommand echo local'], (ssh) => `${ssh} a echo in`, { status: 255, stdout: '', stderr: /fork failed: Function not implemented/ });
  await same('ControlMaster auto with a ControlPath and ControlPersist no', ['Host a', ...common, '  ControlMaster auto', `  ControlPath ${DIR}/cm-%C`], (ssh) => `${ssh} a echo in; echo "rc=$?"; ${ssh} -O check a; echo "rc=$?"`, { status: 0 });
  await same('ControlPersist', ['Host a', ...common, '  ControlMaster auto', `  ControlPath ${DIR}/cm-%C`, '  ControlPersist 5'], (ssh) => `${ssh} a echo in; echo "rc=$?"`, { status: 0 });
  await same('ControlMaster with a ControlPath on tmpfs', ['Host a', ...common, '  ControlPath /dev/shm/cm'], (ssh) => [
    `{ ${ssh} -M -N a 2> master.err & p=$!; }; for i in $(seq 1 100); do [ -e /dev/shm/cm ] && break; sleep 0.1; done`,
    `${ssh} -O check a; echo "check=$?"`,
    `${ssh} -O forward -L 2023:127.0.0.1:${sshdPort} a; echo "forward=$?"`,
    `${ssh} -S none -p 2023 -o HostName=127.0.0.1 a echo through`,
    `${ssh} a echo in; echo "session=$?"`,
    `${ssh} -O exit a; wait $p; echo "master=$?"; ls /dev/shm`,
  ].join('\n'), { status: 0, stdout: 'check=0\nforward=0\nthrough\nsession=255\nmaster=255\n', stderr: /Master running \(pid=N\)[\s\S]*mm_send_fd: file descriptor passing not supported[\s\S]*Exit request sent/ });
  await same('ControlPath without a master', ['Host a', ...common, `  ControlPath ${DIR}/cm-%C`], (ssh) => `${ssh} a echo in`, { status: 0, stdout: 'in\n' });

  const [before, now] = await both('KnownHostsCommand', ['Host a', ...common, '  KnownHostsCommand /bin/true'], (ssh) => `${ssh} a echo in`);
  assert.equal(before.status, 0, JSON.stringify(before));
  assert.equal(before.stdout, 'in\n');
  assert.equal(now.status, 255, JSON.stringify(now));
  assert.match(now.stderr, /KnownHostsCommand/);
}
