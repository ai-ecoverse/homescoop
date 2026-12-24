export default async function (ctx) {
  const { run, assert } = ctx;
  const m4 = async (stdin, stdout, stderr = '') => {
    const r = await run(['m4'], { cwd: '/tmp', stdin });
    assert.deepEqual([r.stdout, r.stderr, r.status], [stdout, stderr, 0], `m4 on ${JSON.stringify(stdin)}`);
  };

  for (const number of ['0x', '0b', '0r36:', '1 + 0x']) await m4(`eval(\`${number}')\n`, '\n', `m4:stdin:1: invalid number in eval: ${number}\n`);
  await m4("eval(`0xff + 0b11 + 010 + 0r36:z')\n", '301\n');

  const warning = 'm4:stdin:1: Warning: cannot concatenate builtin tokens\n';
  await m4("define(`foo', defn(`eval')`tail')foo\n", 'tail\n', warning);
  await m4("define(`foo', `tail'defn(`eval'))foo\n", 'tail\n', warning);
  await m4("define(`foo', defn(`eval'))foo(`1+2')\n", '3\n');
  await m4("define(`a', `A')define(`b', `B')define(`foo', defn(`a')`-'defn(`b'))foo\n", 'A-B\n');
  console.log('eval: a number without digits (0x, 0b, 0r36:) is a warning and no value; a builtin joined with text is a warning and the text stays, while defn of a builtin alone and of text macros works');
}
