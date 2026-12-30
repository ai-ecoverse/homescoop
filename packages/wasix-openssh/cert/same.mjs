const DIR = '/root/same';

export default async function same(ctx) {
  const { assert, hostUser, published, run, runAs } = ctx;
  const old = { ssh: await published('ssh'), 'ssh-keygen': await published('ssh-keygen'), 'ssh-add': await published('ssh-add') };
  const now = { ssh: 'ssh', 'ssh-keygen': 'ssh-keygen', 'ssh-add': 'ssh-add' };
  const sh = async (script) => {
    const r = await run(['bash', '-c', script]);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr.replace(/\r\n/g, '\n').replace(/\/tmp\/published\/[^/]+\//g, '') };
  };
  const setup = await sh([
    `rm -rf ${DIR} && mkdir -p -m 700 ${DIR} && cd ${DIR}`,
    'ssh-keygen -q -t ed25519 -N "" -C same@cert -f ed25519',
    'ssh-keygen -q -t ecdsa -b 384 -N "" -C same@cert -f ecdsa',
    'ssh-keygen -q -t rsa -b 3072 -N "" -C same@cert -f rsa',
    'cp ed25519 open && chmod 644 open',
    'printf "signed text\\n" > text',
  ].join(' && '));
  assert.equal(setup.status, 0, setup.stderr);

  let rows = 0;
  const both = async (what, script) => {
    const results = [];
    for (const tools of [old, now]) {
      const r = await sh(`cd ${DIR} && ${script(tools)}`);
      results.push(r);
    }
    assert.deepEqual(results[1], results[0], `${what}: this build and the published one differ`);
    rows++;
    return results[1];
  };

  for (const type of ['ed25519', 'ecdsa', 'rsa']) {
    const pub = await both(`ssh-keygen -y ${type}`, (t) => `${t['ssh-keygen']} -y -f ${type}`);
    assert.equal(pub.status, 0, pub.stderr);
    const written = await sh(`cat ${DIR}/${type}.pub`);
    assert.equal(pub.stdout, written.stdout, `${type}: -y gives the .pub file`);
    await both(`ssh-keygen -l ${type}`, (t) => `${t['ssh-keygen']} -l -f ${type}.pub && ${t['ssh-keygen']} -l -E md5 -f ${type}.pub && ${t['ssh-keygen']} -e -f ${type}.pub`);
  }
  const signature = await both('ssh-keygen -Y sign', (t) => `rm -f text.sig && ${t['ssh-keygen']} -Y sign -f ed25519 -n file text 2>/dev/null && cat text.sig`);
  assert.match(signature.stdout, /BEGIN SSH SIGNATURE/);

  const peer = `${hostUser}@sshd.cert.internal`;
  const options = (known) => `-F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -i /root/.ssh/id_ed25519 -o UserKnownHostsFile=${known}`;
  const learned = await both('known_hosts after accept-new', (t) => `rm -f known && ${t.ssh} ${options('known')} -o StrictHostKeyChecking=accept-new ${peer} echo in && cat known && stat -c %a known`);
  assert.match(learned.stdout, /^in\nsshd\.cert\.internal ssh-ed25519 \S+\n644\n$/, learned.stdout);
  await both('ssh-keygen -F and -R', (t) => `cp known edited && ${t['ssh-keygen']} -F sshd.cert.internal -f edited && ${t['ssh-keygen']} -R sshd.cert.internal -f edited && cat edited edited.old`);
  const unknown = await both('an unknown host under StrictHostKeyChecking=yes', (t) => `${t.ssh} ${options('/dev/null')} -o StrictHostKeyChecking=yes ${peer} true`);
  assert.equal(unknown.status, 255);
  const changed = await both('a changed host key', (t) => `{ printf "sshd.cert.internal "; cut -d" " -f1,2 ed25519.pub; } > wrong && ${t.ssh} ${options('wrong')} -o StrictHostKeyChecking=accept-new ${peer} true`);
  assert.equal(changed.status, 255);
  assert.match(changed.stderr, /REMOTE HOST IDENTIFICATION HAS CHANGED/);
  const open = await both('a private key others can read', (t) => `${t['ssh-keygen']} -y -f open; ${t.ssh} -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -i open -o UserKnownHostsFile=known ${peer} true`);
  assert.match(open.stderr, /UNPROTECTED PRIVATE KEY FILE/);
  await both('no agent', (t) => `unset SSH_AUTH_SOCK; ${t['ssh-add']} -l; echo "rc=$?"; SSH_AUTH_SOCK=/nowhere ${t['ssh-add']} -l; echo "rc=$?"; SSH_AUTH_SOCK=/nowhere ${t['ssh-add']} ed25519; echo "rc=$?"`);

  const settings = [];
  for (const t of [old, now]) settings.push((await sh(`${t.ssh} -F /dev/null -G ${peer}`)).stdout.split('\n'));
  const moved = settings[1].filter((l) => !settings[0].includes(l));
  const gone = settings[0].filter((l) => !settings[1].includes(l));
  assert.ok(settings[1].length > 50, settings[1].join('\n'));
  const keys = [...new Set([...moved, ...gone].map((l) => l.split(' ')[0]))].sort();
  assert.deepEqual(keys, ['casignaturealgorithms', 'hostbasedacceptedalgorithms', 'hostkeyalgorithms', 'identityfile', 'kexalgorithms', 'pubkeyacceptedalgorithms'], 'ssh -G: the defaults that OpenSSH 10.7 changes');
  const values = (lines, key) => lines.filter((l) => l.startsWith(`${key} `)).flatMap((l) => l.slice(key.length + 1).split(','));
  assert.deepEqual(values(settings[1], 'kexalgorithms').sort(), values(settings[0], 'kexalgorithms').sort(), 'the same key exchange algorithms, in another order');
  assert.deepEqual(values(settings[1], 'identityfile').map((f) => f.replace('~/.ssh/id_', '')), ['mldsa44_ed25519', 'mldsa87_p384', 'ecdsa384_sk', 'ecdsa_sk', 'ecdsa', 'ed25519_sk', 'ed25519', 'rsa'], 'the order in which ssh tries the default keys');

  const wiped = await runAs('root', ['rm', '-rf', DIR]);
  assert.equal(wiped.status, 0, wiped.stderr);
  console.log(`same: ${rows} host-key, known_hosts, agent and key-file commands give the same bytes and exit status as the published build; ssh -G has the same defaults but for ${keys.join(', ')}`);
}
