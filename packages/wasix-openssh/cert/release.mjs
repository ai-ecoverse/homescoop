import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = '/root/release';

export default async function release(ctx) {
  const { addUser, assert, authorize, hostUser, hostXfer, published, run, runAs } = ctx;
  await addUser({ name: 'cone' });
  const old = await published('ssh');
  const bin = old.replace(/\/ssh$/, '/');
  const peer = `${hostUser}@sshd.cert.internal`;
  const remote = join(hostXfer, 'release');
  rmSync(remote, { recursive: true, force: true });
  mkdirSync(remote, { recursive: true });
  writeFileSync(join(remote, 'file'), 'content\n');
  const sh = (script) => run(['bash', '-c', `cd ${DIR} && ${script}`]);
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: ${r.status} ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  await run(['bash', '-c', `rm -rf ${DIR} && mkdir -p -m 700 ${DIR}`]);

  await ok(`ssh-keygen -q -N "" -f new && ${bin}ssh-keygen -q -N "" -f before`);
  assert.match(await ok('ssh-keygen -l -f new.pub'), /^384 SHA256:\S+ \S+ \(ECDSA\)$/m);
  assert.match(await ok('ssh-keygen -l -f before.pub'), /^256 SHA256:\S+ \S+ \(ED25519\)$/m);

  await ok('ssh-keygen -q -t mldsa87-p384 -N "pass phrase" -C pq -f pq && echo text > text && ssh-keygen -y -P "pass phrase" -f pq > pq.again && ssh-keygen -p -P "pass phrase" -N "" -f pq > /dev/null && ssh-keygen -q -Y sign -f pq -n file text && echo "me $(< pq.pub)" > allowed');
  assert.equal(await ok('cat pq.again'), await ok('cat pq.pub'));
  assert.match(await ok('ssh-keygen -l -f pq.pub'), /\(MLDSA87-P384\)/i);
  await ok('ssh-keygen -Y verify -f allowed -I me -n file -s text.sig < text');
  assert.notEqual((await sh('echo other | ssh-keygen -Y verify -f allowed -I me -n file -s text.sig')).status, 0);
  assert.notEqual((await sh(`${bin}ssh-keygen -q -t mldsa87-p384 -N "" -f none`)).status, 0, 'the published ssh-keygen has no mldsa87-p384');

  await ok('ssh-keygen -q -t ed25519 -N "" -C one -f one && ssh-keygen -q -t ed25519 -N "" -C two -f two && ssh-keygen -q -k -f krl one.pub && chmod 640 krl');
  assert.equal(await ok('ssh-keygen -Q -f krl two.pub'), 'two.pub (two): ok\n');
  await ok('ssh-keygen -q -k -u -f krl two.pub');
  const listed = await sh('ssh-keygen -Q -f krl one.pub two.pub new.pub; stat -c %a krl; ls krl*');
  assert.match(listed.stdout, /^one\.pub \(one\): REVOKED\ntwo\.pub \(two\): REVOKED\nnew\.pub \(\S+\): ok\n640\nkrl\n$/);

  const legacy = (scp, to) => sh(`SSH_SCP_LEGACY_DISABLE=1 ${scp} -q -O -S ssh -o BatchMode=yes ${peer}:${remote}/file ${to}`);
  assert.equal((await legacy(`${bin}scp`, 'legacy-before')).status, 0);
  const off = await legacy('scp', 'legacy-now');
  assert.notEqual(off.status, 0);
  assert.match(off.stderr, /scp protocol is disabled by \$SSH_SCP_LEGACY_DISABLE/);
  await ok(`SSH_SCP_LEGACY_DISABLE=1 scp -q -o BatchMode=yes ${peer}:${remote}/file sftp-now`);

  const name = await sh('ssh -F /dev/null -o BatchMode=yes "host*" true');
  assert.equal(name.status, 255);
  assert.match(name.stderr, /hostname contains invalid characters/);

  await ok('mkdir -p list && touch list/a.txt "list/b c.txt"');
  await ctx.writeFile(`${DIR}/batch`, `lcd ${DIR}/list\n-lls -1 *.txt\n-lls -1 "b c.txt"\n-lls | cat\n!echo shell | cat\n`);
  const lls = await sh(`sftp -q -b batch -o BatchMode=yes ${peer}`);
  assert.equal(lls.status, 0, lls.stderr);
  const lines = lls.stdout.split('\n').filter((l) => !l.startsWith('sftp>'));
  assert.deepEqual(lines.filter((l) => l), ['a.txt', 'b c.txt', 'b c.txt', 'shell'], lls.stdout);
  assert.match(lls.stderr, /'\|'/, `lls passes | to ls: ${lls.stderr}`);
  const without = await run(['bash', '-c', `cd ${DIR} && ssh=$(type -P ssh) sftp=$(type -P sftp); PATH=/nowhere $sftp -q -S $ssh -b batch -o BatchMode=yes ${peer}`]);
  assert.match(without.stderr, /Couldn't execute "ls": No such file or directory/);

  await run(['bash', '-c', `rm -f /tmp/release-*; : > /tmp/release-shared && chmod 666 /tmp/release-shared`]);
  const key = await runAs('cone', ['bash', '-c', 'ssh-keygen -q -t ed25519 -N "" -f /tmp/release-key && cat /tmp/release-key.pub']);
  assert.equal(key.status, 0, key.stderr);
  authorize(key.stdout);
  const preserve = (scp) => runAs('cone', ['bash', '-c', `${scp} -p -S ssh -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -i /tmp/release-key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null ${peer}:${remote}/file /tmp/release-shared`]);
  const kept = await preserve('scp');
  assert.equal(kept.status, 1, `scp -p onto a file of another user: ${kept.status} ${kept.stderr}`);
  assert.match(kept.stderr, /local chmod "\/tmp\/release-shared": Operation not permitted/);
  assert.equal((await preserve(`${bin}scp`)).status, 0);

  const [linked, copied] = ['/dev/shm/release', `${DIR}/hosts`];
  for (const dir of [linked, copied]) {
    const r = await run(['bash', '-c', `rm -rf ${dir} && mkdir ${dir} && cd / && printf 'a %s\\nb %s\\n' "$(cut -d' ' -f1,2 ${DIR}/one.pub)" "$(cut -d' ' -f1,2 ${DIR}/two.pub)" > ${dir}/known && cp ${dir}/known ${dir}/want && ssh-keygen -R a -f .${dir}/known && [[ $(< ${dir}/want) == "$(< ${dir}/known.old)" ]] && cut -d' ' -f1 ${dir}/known && stat -c %a ${dir}/known ${dir}/known.old && ls ${dir}; rm -rf ${dir}`]);
    assert.match(r.stdout, new RegExp(`\\nb\\n644\\n${dir === linked ? 644 : 600}\\nknown\\nknown\\.old\\nwant\\n$`), `ssh-keygen -R in ${dir}: ${r.stdout}${r.stderr}`);
  }
  await run(['bash', '-c', `rm -rf ${DIR} /tmp/release-*`]);
  rmSync(remote, { recursive: true, force: true });
  console.log('release: next to 10.6.0-16: ECDSA P-384 is the default key type, mldsa87-p384 keys sign and verify, SSH_SCP_LEGACY_DISABLE turns scp -O off, scp -p reports a mode it could not set; KRLs, lls without a shell, and ssh-keygen -R with and without hard links work');
}
