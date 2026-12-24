const DIR = '/tmp/jqlinks';
const chain = (name, follows) => `ln -s in.json ${name}1; for ((i = 2; i <= ${follows}; i++)); do ln -s ${name}$((i - 1)) ${name}$i; done`;

export default async function (ctx) {
  const { run, assert } = ctx;
  const made = await run(['bash', '-c', `rm -rf ${DIR}; mkdir -p ${DIR} && cd ${DIR} && echo '{"a":41}' > in.json && ${chain('l', 41)}`]);
  assert.equal(made.status, 0, made.stderr);
  const forty = await run(['jq', '.a', 'l40'], { cwd: DIR });
  assert.deepEqual([forty.stdout, forty.stderr, forty.status], ['41\n', '', 0], 'a file behind 40 symbolic links');
  const over = await run(['jq', '.a', 'l41'], { cwd: DIR });
  assert.equal(over.status, 2, `41 symbolic links: rc (${over.stderr})`);
  assert.match(over.stderr, /^jq: error: Could not open file l41: Symbolic link loop$/m, `41 symbolic links: ${over.stderr}`);
  console.log('links: jq reads a file behind 40 symbolic links; 41 are an error, as on Linux');
}
