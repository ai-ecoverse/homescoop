import { accounts, shell } from './lib/versions.mjs';

const TEXT = 'decrypted text\n';

export default async function output(ctx) {
  const { assert, run } = ctx;
  const [root, user] = await accounts(ctx, 'output');
  const mine = shell(ctx, user, `${user.home}/out-gpg`);
  const theirs = shell(ctx, root, '/root/out-gpg');
  const sym = 'gpg --batch --yes --no-tty --pinentry-mode loopback --passphrase pw';
  const dir = `${user.home}/out`;
  await theirs.ok('rm -rf /root/out-gpg /srv/out; mkdir -p -m 700 /root/out-gpg /srv/out; printf keep > /srv/out/keep; chmod 600 /srv/out/keep');
  await mine.ok(`rm -rf ${dir} ~/out-gpg; mkdir -m 700 ~/out-gpg; mkdir ${dir}; printf 'decrypted text\\n' > ${dir}/m; ${sym} -o ${dir}/m.gpg -c ${dir}/m`);
  const at = async (path) => (await run(['stat', '-c', '%F %U %a', path])).stdout.trim();
  for (const [who, { sh, ok }] of [[user.name, mine], [root.name, theirs]]) {
    const o = `${dir}/${who}`;
    await ok(`cd ${dir}; ${sym} -o ${o}.new -d m.gpg 2>/dev/null; printf before > ${o}.over; ${sym} -o ${o}.over -d m.gpg 2>/dev/null`);
    for (const n of ['new', 'over']) assert.equal(await ok(`cat ${o}.${n}`), TEXT, `${who}: -o ${n}`);
    await mine.ok(`printf other > ${o}.other; ln -s ${who}.other ${o}.link; ln -s /srv/out/keep ${o}.one.part; ln -s ${who}.other ${o}.two.part`);
    for (const n of ['link', 'one', 'two']) {
      await ok(`${sym} -o ${o}.${n} -d ${dir}/m.gpg 2>/dev/null`);
      assert.equal(await ok(`cat ${o}.${n}`), TEXT, `${who}: -o ${n}`);
      assert.equal(await at(`${o}.${n}`), `regular file ${who} 644`, `${who}: -o ${n} writes a regular file`);
    }
    assert.equal(await ok(`cat ${o}.other`), 'other', `${who}: every other file in the folder stays as it is`);
    assert.equal(await theirs.ok('cat /srv/out/keep'), 'keep', `${who}: every file outside it too`);
    assert.equal(await at('/srv/out/keep'), 'regular file root 600');
    const wrong = await sh(`printf before > ${o}.wrong; ${sym.replace(/pw$/, 'no')} -o ${o}.wrong -d ${dir}/m.gpg`);
    assert.equal(wrong.status, 2, wrong.stderr);
    assert.equal(await ok(`cat ${o}.wrong`), 'before', `${who}: a wrong passphrase leaves the file as it was`);
    assert.doesNotMatch(await ok(`ls -A ${dir}`), /\.part$/m, `${who}: no temporary file is left`);
    await mine.ok(`rm -rf ${o}.*`);
  }
  await mine.ok(`mkdir ${dir}/ro; printf before > ${dir}/ro/f; chmod 555 ${dir}/ro`);
  const ro = await mine.sh(`${sym} -o ${dir}/ro/f -d ${dir}/m.gpg`);
  assert.equal(ro.status, 2);
  assert.match(ro.stderr, /error creating '\S+\/ro\/f\.part': Permission denied/);
  assert.equal(await mine.ok(`cat ${dir}/ro/f`), 'before', 'a folder without write access: gpg fails and the file stays');
  await mine.ok(`chmod 755 ${dir}/ro; rm -rf ${dir} ~/out-gpg`);
  await theirs.ok('rm -rf /root/out-gpg /srv/out');
  console.log('output: decrypting with -o writes a new regular file and leaves every other file alone');
}
