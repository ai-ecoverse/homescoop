import { createHash } from 'node:crypto';

const DATA = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 37 + 11) & 255));
const PLAIN = `${DATA.toString('hex').match(/.{1,60}/g).join('\n')}\n`;
const DATA_SHA = 'd3859081b6ebe8d1e0ff6387a734eeb63afe2142343e77be4f836b961e7b141f';
const DUMP_SHA = '92bd1a17b7812990c1e900c147c73011c106c374bf1ae740bcb6506c8258d5df';
const sha = (b) => createHash('sha256').update(b).digest('hex');

export default async function (ctx) {
  const { run, readBytes, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const ids = `${cone.uid}:${cone.gid}`;
  const as = (argv, user, stdin) => run(argv, { cwd: home, ...(user && { user }), ...(stdin !== undefined && { stdin }) });
  const exp = async (argv, user, status, stdout, stderr, stdin) => {
    const r = await as(argv, user, stdin);
    const what = `${user ?? 'root'}: ${argv.join(' ')}`;
    assert.equal(r.status, status, `${what}: rc=${r.status} stderr=${r.stderr}`);
    if (stdout !== null) assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    return r;
  };
  const owner = (paths, want) => exp(['stat', '-c', '%a %u:%g %n', ...paths], undefined, 0, want, '');

  assert.equal(sha(DATA), DATA_SHA);
  await exp(['xxd', '-r', '-p', '-', 'data.bin'], 'cone', 0, '', '', PLAIN);
  await exp(['xxd', 'data.bin', 'dump.hex'], 'cone', 0, '', '');
  await exp(['xxd', '-r', 'dump.hex', 'back.bin'], 'cone', 0, '', '');
  await owner([home, 'data.bin', 'dump.hex', 'back.bin'], `700 ${ids} ${home}\n644 ${ids} data.bin\n644 ${ids} dump.hex\n644 ${ids} back.bin\n`);
  assert.equal(sha(await readBytes('home/cone/data.bin')), DATA_SHA, 'cone: xxd -r -p gives the 3000 bytes');
  assert.equal(sha(await readBytes('home/cone/dump.hex')), DUMP_SHA, "cone: xxd data.bin dump.hex is native xxd's dump");
  assert.equal(sha(await readBytes('home/cone/back.bin')), DATA_SHA, 'cone: xxd -r dump.hex gives the 3000 bytes back');
  const dump = await exp(['xxd', 'data.bin'], 'cone', 0, null, '');
  assert.equal(sha(dump.stdout), DUMP_SHA, 'cone: xxd data.bin on stdout');
  assert.ok(dump.stdout.startsWith('00000000: 0b30 557a 9fc4 e90e 3358 7da2 c7ec 1136  .0Uz....3X}....6\n'), dump.stdout.slice(0, 80));
  assert.ok(dump.stdout.endsWith('00000bb0: 7ba0 c5ea 0f34 597e                      {....4Y~\n'), dump.stdout.slice(-80));
  await exp(['xxd', '-p', 'data.bin'], 'cone', 0, PLAIN, '');

  await exp(['xxd', '-r', '-p', '-', '/tmp/cone.bin'], 'cone', 0, '', '', PLAIN);
  await exp(['xxd', '/tmp/cone.bin', '/tmp/cone.hex'], 'cone', 0, '', '');
  await exp(['xxd', '-r', '/tmp/cone.hex', '/tmp/cone.back'], 'cone', 0, '', '');
  await owner(['/tmp', '/tmp/cone.bin', '/tmp/cone.hex', '/tmp/cone.back'], `1777 0:0 /tmp\n644 ${ids} /tmp/cone.bin\n644 ${ids} /tmp/cone.hex\n644 ${ids} /tmp/cone.back\n`);
  assert.equal(sha(await readBytes('tmp/cone.bin')), DATA_SHA, 'cone: xxd -r -p into /tmp gives the 3000 bytes');
  assert.equal(sha(await readBytes('tmp/cone.hex')), DUMP_SHA, "cone: xxd /tmp/cone.bin /tmp/cone.hex is native xxd's dump");
  assert.equal(sha(await readBytes('tmp/cone.back')), DATA_SHA, 'cone: xxd -r /tmp/cone.hex gives the 3000 bytes back');

  await exp(['xxd', '-p'], 'cone', 0, '41420a\n', '', 'AB\n');
  await exp(['xxd', '-r', '-p', '-', 'ab.txt'], 'cone', 0, '', '', '41420a\n');
  await exp(['xxd', '-i', 'ab.txt'], 'cone', 0, 'unsigned char ab_txt[] = {\n  0x41, 0x42, 0x0a\n};\nunsigned int ab_txt_len = 3;\n', '');
  await exp(['xxd', '-r', '-p', '-', 'f.txt'], 'cone', 0, '', '', Buffer.from('hello world\n').toString('hex'));
  await exp(['xxd', '-r', '-', 'f.txt'], 'cone', 0, '', '', '00000006: 57\n');
  assert.equal((await readBytes('home/cone/f.txt')).toString(), 'hello World\n', 'cone: xxd -r patches f.txt in place');
  await exp(['xxd', 'missing'], 'cone', 2, '', 'xxd: missing: No such file or directory\n');

  await exp(['xxd', '-r', '-p', '-', '/root/secret'], undefined, 0, '', '', '41420a\n');
  await exp(['xxd', '-r', '-p', '-', '/tmp/rootfile'], undefined, 0, '', '', '41420a\n');
  await owner(['/root', '/root/secret', '/tmp/rootfile'], '700 0:0 /root\n644 0:0 /root/secret\n644 0:0 /tmp/rootfile\n');
  await exp(['xxd', '/root/secret'], 'cone', 2, '', 'xxd: /root/secret: Permission denied\n');
  await exp(['xxd', '-r', 'dump.hex', '/tmp/rootfile'], 'cone', 3, '', 'xxd: /tmp/rootfile: Permission denied\n');
  await owner(['/tmp/rootfile'], '644 0:0 /tmp/rootfile\n');
  assert.equal((await readBytes('tmp/rootfile')).toString(), 'AB\n', "cone's xxd -r leaves root's file as it was");
  await exp(['xxd', '/root/secret'], undefined, 0, '00000000: 4142 0a                                  AB.\n', '');
  await exp(['xxd', '-r', '-', '/tmp/rootfile'], undefined, 0, '', '', '00000001: 62\n');
  assert.equal((await readBytes('tmp/rootfile')).toString(), 'Ab\n', "root's xxd -r patches its own file");
  console.log("users: cone's xxd, xxd -r, -p, -r -p and -i in its 0700 home and in root's 1777 /tmp give native xxd's bytes, its files are cone's 0644, and -r patches in place; a missing file is rc 2; root's /root/secret is rc 2 and xxd -r onto root's /tmp/rootfile rc 3, both 'Permission denied', and the file is unchanged, where root's xxd reads and patches them");
}
