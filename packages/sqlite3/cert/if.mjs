export default async function ifScripts(ctx) {
  const { assert } = ctx;
  const cwd = '/home/sqif';
  await ctx.write('/home/sqif/.keep', '');
  const run = (argv, opts = {}) => ctx.run(argv, { cwd, ...opts });
  const ok = async (argv, opts) => {
    const r = await run(argv, opts);
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${argv.join(' ')}: stderr ${r.stderr}`);
    return r.stdout;
  };

  await ok(['sqlite3', 'c.db', 'create table c(n); insert into c values (2);']);
  const script = [
    '.if (select n from c) = 1',
    "select 'one';",
    '.elseif (select n from c) = 2',
    "select 'two';",
    '.else',
    "select 'other';",
    '.endif',
    '.if 0',
    'insert into c values (9);',
    "select 'if-skipped';",
    '.else',
    "select 'else-taken';",
    '.endif',
    '.if 1',
    '.if null',
    "select 'inner-skipped';",
    '.endif',
    "select 'outer';",
    '.else',
    "select 'outer-else-skipped';",
    '.endif',
    'select count(*) from c;',
    '',
  ].join('\n');
  assert.equal(await ok(['sqlite3', 'c.db'], { stdin: script }), 'two\nelse-taken\nouter\n1\n', '.if/.elseif/.else/.endif run one branch each, nested, and a skipped insert does not run');
  await ok(['sqlite3', 'c.db', 'update c set n = 5;']);
  assert.equal(await ok(['sqlite3', 'c.db'], { stdin: script }), 'other\nelse-taken\nouter\n1\n', 'the branch follows the database: n = 5 takes .else');

  const open = await run(['sqlite3', ':memory:'], { stdin: ".if 1\nselect 'in';\n" });
  assert.equal(open.status, 1, `an .if without .endif: rc ${open.status}\n${open.stderr}`);
  assert.equal(open.stdout, 'in\n');
  assert.match(open.stderr, /unterminated \.if/, `an .if without .endif: ${open.stderr}`);

  const stray = await run(['sqlite3', ':memory:'], { stdin: "select 'a';\n.endif\nselect 'b';\n" });
  assert.equal(stray.status, 1, `a stray .endif: rc ${stray.status}\n${stray.stderr}`);
  assert.equal(stray.stdout, 'a\nb\n');
  assert.match(stray.stderr, /\.endif without a \.if/, `a stray .endif: ${stray.stderr}`);
}
