const MAGIC = '/node_modules/@ai-ecoverse/wasm-file/share/misc/magic.mgc';
const FX = {
  'run.sh': ['#!/bin/sh\necho hi\n', 'POSIX shell script, ASCII text executable', 'text/x-shellscript; charset=us-ascii'],
  'data.json': ['{"a": [1, 2, 3], "b": {"c": "d"}}\n', 'JSON text data', 'application/json; charset=us-ascii'],
  'utf8.txt': ['héllo wörld\n', 'Unicode text, UTF-8 text', 'text/plain; charset=utf-8'],
  'mod.wasm': [Buffer.from('0061736d01000000', 'hex'), 'WebAssembly (wasm) binary version 0x1 (MVP module)', 'application/octet-stream; charset=binary'],
  empty: ['', 'empty', 'inode/x-empty; charset=binary'],
};

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const ids = `${cone.uid}:${cone.gid}`;
  const as = (argv, user, stdin) => run(argv, { cwd: home, ...(user && { user }), ...(stdin !== undefined && { stdin }) });
  const exp = async (argv, user, status, stdout, stderr) => {
    const r = await as(argv, user);
    const what = `${user ?? 'root'}: ${argv.join(' ')}`;
    assert.equal(r.status, status, `${what}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
  };
  const names = Object.keys(FX);
  const pad = (n) => `${n}:`.padEnd(Math.max(...names.map((x) => x.length)) + 2);
  const lines = (i) => names.map((n) => `${pad(n)}${FX[n][i]}\n`).join('');

  for (const [name, [data]] of Object.entries(FX)) {
    const w = await as(['bash', '-c', `base64 -d > '${name}'`], 'cone', Buffer.from(data).toString('base64'));
    assert.equal(w.status, 0, `cone: write ${name}: rc=${w.status} stderr=${w.stderr}`);
  }
  await exp(['stat', '-c', '%a %u:%g %n', home, ...names], 'cone', 0, `700 ${ids} ${home}\n${names.map((n) => `644 ${ids} ${n}\n`).join('')}`, '');
  await exp(['stat', '-c', '%a %u:%g %n', MAGIC], 'cone', 0, `644 0:0 ${MAGIC}\n`, '');

  await exp(['file', '--version'], 'cone', 0, `file-5.48\nmagic file from ${MAGIC}\n`, '');
  await exp(['file', ...names], 'cone', 0, lines(1), '');
  await exp(['file', '-i', ...names], 'cone', 0, lines(2), '');
  await exp(['bash', '-c', 'file - < mod.wasm'], 'cone', 0, `/dev/stdin: ${FX['mod.wasm'][1]}\n`, '');
  await exp(['bash', '-c', 'cat data.json | file -b -'], 'cone', 0, `${FX['data.json'][1]}\n`, '');
  await exp(['file', 'missing'], 'cone', 0, "missing: cannot open `missing' (No such file or directory)\n", '');
  await exp(['file', '-E', 'missing'], 'cone', 1, "missing: ERROR: cannot stat `missing' (No such file or directory)\n", '');
  await exp(['file', '-E', 'missing', 'run.sh'], 'cone', 1, `missing: ERROR: cannot stat \`missing' (No such file or directory)\nrun.sh:  ${FX['run.sh'][1]}\n`, '');

  await exp(['bash', '-c', 'cp run.sh /root/secret && cp run.sh /tmp/rootonly && chmod 600 /tmp/rootonly && stat -c "%a %u:%g %n" /root /root/secret /tmp/rootonly'], undefined, 0, '700 0:0 /root\n644 0:0 /root/secret\n600 0:0 /tmp/rootonly\n', '');
  await exp(['file', '/root/secret'], 'cone', 0, "/root/secret: cannot open `/root/secret' (Permission denied)\n", '');
  await exp(['file', '-E', '/root/secret'], 'cone', 1, "/root/secret: ERROR: cannot stat `/root/secret' (Permission denied)\n", '');
  await exp(['file', '/tmp/rootonly'], 'cone', 0, '/tmp/rootonly: regular file, no read permission\n', '');
  await exp(['file', '/root/secret', '/tmp/rootonly'], undefined, 0, `/root/secret:  ${FX['run.sh'][1]}\n/tmp/rootonly: ${FX['run.sh'][1]}\n`, '');
  console.log("users: cone's file, file -i, file - and file -E in its 0700 home read root's 0644 MAGIC and match file 5.48; root's /root/secret is 'cannot open … (Permission denied)' (-E: ERROR, rc 1), and root's 0600 /tmp/rootonly is 'regular file, no read permission', where root's file reads both");
}
