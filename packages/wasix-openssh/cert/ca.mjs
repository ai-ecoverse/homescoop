const DIR = '/root/ca';

export default async function ca(ctx) {
  const { assert, authorize, hostKeyPub, hostUser, published, readFile, run, sshdVersion, startSecondSshd, writeFile } = ctx;
  const sh = (script) => run(['bash', '-c', `cd ${DIR} && ${script}`]);
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: ${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const text = async (file) => Buffer.from(await readFile(`${DIR}/${file}`)).toString().trim();
  await run(['mkdir', '-p', '-m', '700', DIR]);
  await writeFile(`${DIR}/host.pub`, `${hostKeyPub}\n`);
  await ok('ssh-keygen -q -t ed25519 -N "" -C host-ca -f host_ca && ssh-keygen -q -t ed25519 -N "" -C other-ca -f other_ca && ssh-keygen -q -t ed25519 -N "" -C user-ca -f user_ca && ssh-keygen -q -t ed25519 -N "" -C user -f user && ssh-keygen -q -t ed25519 -N "" -C stranger -f stranger');

  await ok('ssh-keygen -q -s host_ca -I cert-host -h -n ca.cert.internal -V always:forever host.pub');
  const listed = await ok('ssh-keygen -L -f host-cert.pub');
  assert.match(listed, /Type: ssh-ed25519-cert-v01@openssh\.com host certificate/);
  assert.match(listed, /Signing CA: ED25519 SHA256:\S+ \(using ssh-ed25519\)/);
  await startSecondSshd(`${await text('host-cert.pub')}\n`);

  await writeFile(`${DIR}/trusted`, `@cert-authority ca.cert.internal ${await text('host_ca.pub')}\n`);
  await writeFile(`${DIR}/untrusted`, `@cert-authority ca.cert.internal ${await text('other_ca.pub')}\n`);
  await writeFile(`${DIR}/any`, `@cert-authority * ${await text('host_ca.pub')}\n`);
  await writeFile(`${DIR}/revoked`, `@cert-authority ca.cert.internal ${await text('host_ca.pub')}\n@revoked * ${await text('host_ca.pub')}\n`);
  const host = (known, ...extra) => hostWith('ssh', known, ...extra);
  const hostWith = (ssh, known, ...extra) =>
    run([ssh, '-F', '/dev/null', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${DIR}/${known}`, '-o', 'IdentitiesOnly=yes', '-i', '/root/.ssh/id_ed25519', ...extra, `${hostUser}@ca.cert.internal`, 'echo', 'in']);
  const accepted = await host('trusted');
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stdout, 'in\n');
  for (const [what, r] of [
    ['a host certificate from another CA', await host('untrusted')],
    ['a revoked CA', await host('revoked')],
    ['a name the certificate does not list', await host('any', '-o', 'HostKeyAlias=other.cert.internal')],
    ['a CA signature algorithm the user turned off', await host('trusted', '-o', 'CASignatureAlgorithms=rsa-sha2-512')],
  ]) {
    assert.equal(r.status, 255, `${what} was accepted`);
    assert.equal(r.stdout, '', what);
  }

  authorize(`cert-authority ${await text('user_ca.pub')}`);
  await ok(`ssh-keygen -q -s user_ca -I cert-user -n ${hostUser} user.pub && ssh-keygen -q -s user_ca -I cert-stranger -n nobody-here stranger.pub`);
  const user = (key) =>
    run(['ssh', '-F', '/dev/null', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${DIR}/known`, '-o', 'IdentitiesOnly=yes', '-i', `${DIR}/${key}`, '-o', `CertificateFile=${DIR}/${key}-cert.pub`, `${hostUser}@sshd.cert.internal`, 'echo', 'in']);
  const login = await user('user');
  assert.equal(login.status, 0, login.stderr);
  assert.equal(login.stdout, 'in\n');
  assert.equal((await user('stranger')).status, 255, 'a user certificate for another principal was accepted');

  await ok('ssh-keygen -q -t mldsa44-ed25519 -N "" -C pq-ca -f pq_ca && cp host.pub pq.pub && ssh-keygen -q -s pq_ca -I pq -h -n ca.cert.internal pq.pub');
  assert.match(await ok('ssh-keygen -L -f pq-cert.pub'), /Signing CA: \S+ SHA256:\S+ \(using ssh-mldsa44-ed25519\)/);
  const [major, minor] = sshdVersion;
  const knows = major > 10 || (major === 10 && minor >= 6);
  assert.ok(knows || !process.env.CI, `the cert's sshd is OpenSSH ${sshdVersion.join('.')}, which can't serve a host certificate signed by ssh-mldsa44-ed25519`);
  if (knows) {
    await startSecondSshd(`${await text('pq-cert.pub')}\n`);
    await writeFile(`${DIR}/pq`, `@cert-authority ca.cert.internal ${await text('pq_ca.pub')}\n`);
    const pq = await host('pq');
    assert.equal(pq.status, 0, `a host certificate signed by ssh-mldsa44-ed25519: ${pq.stderr}`);
    assert.equal(pq.stdout, 'in\n');
    for (const [what, r] of [
      ['a host certificate signed by ssh-mldsa44-ed25519, with only another CA known', await host('trusted')],
      ['a host certificate signed by ssh-mldsa44-ed25519, with that algorithm turned off', await host('pq', '-o', 'CASignatureAlgorithms=-ssh-mldsa44-ed25519')],
      ['a host certificate signed by ssh-mldsa44-ed25519, by the published ssh', await hostWith(await published('ssh', '10.6.0-15'), 'pq')],
    ]) {
      assert.equal(r.status, 255, `${what} was accepted`);
      assert.equal(r.stdout, '', what);
    }
  }
  console.log('ca: ssh-keygen signs host and user certificates (ed25519 and ssh-mldsa44-ed25519 CAs); ssh accepts a host certificate from a @cert-authority CA and refuses another CA, a revoked CA, an unlisted name and a disabled CA algorithm; sshd accepts the user certificate for its principal only; ' + (knows ? 'a login with a host certificate signed by ssh-mldsa44-ed25519 works, and is refused for another CA, with that algorithm turned off and by the published ssh' : `no login with an ssh-mldsa44-ed25519 host certificate on OpenSSH ${sshdVersion.join('.')}`));
}
