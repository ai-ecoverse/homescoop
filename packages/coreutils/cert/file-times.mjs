const DIR = '/tmp/cu-times';
const TIME = 1577930645;
const SETUP = `rm -rf ${DIR} && mkdir -p ${DIR}/d ${DIR}/o && cd ${DIR} && echo hello > d/f && touch -d @${TIME} d/f`;
const ROWS = [
  ['cp -p d/f o/', 'o/f'],
  ['cp -p -t o d/f', 'o/f'],
  ['cp -a d o/', 'o/d/f'],
  ['cp -r --preserve=timestamps d o/', 'o/d/f'],
  ['install -p d/f o/', 'o/f'],
  ['cp -p d/f d/g', 'd/g'],
  ['mv d/f o/', 'o/f'],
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
  console.log(`file times: ${ROWS.length} ways to copy or move a file keep its time, as root and as a user`);
}
