const DIR = '/tmp/tar-times';
const TIME = 1577930645;
const SETUP = `rm -rf ${DIR} && mkdir -p ${DIR}/d ${DIR}/o && cd ${DIR} && echo hello > d/f && touch -d @${TIME} d/f`;
const ROWS = [
  ['tar -cf a.tar d && tar -xf a.tar -C o', 'o/d/f'],
  ['tar -cf a.tar -C d f && tar -xf a.tar -C o', 'o/f'],
  ['tar -czf a.tgz d && tar -xzf a.tgz -C o', 'o/d/f'],
  ['tar -cf a.tar d && rm -r d && tar -xf a.tar', 'd/f'],
];

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    for (const [script, file] of ROWS) {
      const r = await run(['bash', '-c', `${SETUP} && ${script} && stat -c %Y ${file}; rm -rf ${DIR}`], { cwd: '/tmp', user });
      assert.deepEqual([r.stdout, r.stderr, r.status], [`${TIME}\n`, '', 0], `${user}: ${script} keeps the file's time`);
    }
  }
  console.log(`file times: tar -x and tar -x -C keep them, as root and as a user`);
}
