import { runRows } from './lib/rows.mjs';

const DIR = '/root/symlinks';
const TEXT = 'the whole file\n'.repeat(5000);
const LIMIT = 40;

export default async function symlinks(ctx) {
  const { run, write, assert } = ctx;
  await write(`${DIR}/file.txt`, TEXT);
  const made = await run(
    ['bash', '-c', 'mkdir abs rel tree && ln -s "$PWD/file.txt" abs/1 && ln -s ../file.txt rel/1 && for ((i = 2; i <= $1; i++)); do ln -s "$PWD/abs/$((i - 1))" abs/$i; ln -s $((i - 1)) rel/$i; done && ln -s ../rel tree/dir', 'chain', String(LIMIT + 1)],
    { cwd: DIR },
  );
  assert.equal(made.status, 0, made.stderr);
  const curl = (path) => run(['curl', '-sS', `file://${DIR}/${path}`], { cwd: DIR });
  const whole = async (path) => {
    const r = await curl(path);
    assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
    assert.ok(r.stdout === TEXT, `${r.stdout.length} of ${TEXT.length} bytes`);
  };
  const refused = async (path) => {
    const r = await curl(path);
    assert.equal(r.status, 37, `rc=${r.status}: ${r.stdout.length} bytes`);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^curl: \(37\) Could not open file /);
  };
  await runRows(assert, 'symlinks', [
    [`file:// reads a file behind ${LIMIT} absolute links`, () => whole(`abs/${LIMIT}`)],
    [`file:// reads a file behind ${LIMIT} relative links`, () => whole(`rel/${LIMIT}`)],
    [`a link to the directory counts too: ${LIMIT} in all`, () => whole(`tree/dir/${LIMIT - 1}`)],
    [`file:// refuses ${LIMIT + 1} absolute links`, () => refused(`abs/${LIMIT + 1}`)],
    [`file:// refuses ${LIMIT + 1} relative links`, () => refused(`rel/${LIMIT + 1}`)],
    [`file:// refuses ${LIMIT} links behind a link to their directory`, () => refused(`tree/dir/${LIMIT}`)],
  ]);
}
