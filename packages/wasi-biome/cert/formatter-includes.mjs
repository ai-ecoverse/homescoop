const norm = (s) => s.replace(/━+/g, '━').replace(/ in \d+(?:\.\d+)?(?:µs|ms|s)\./g, ' in T.');

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const P = 'home/fmtinc';
  const IN = 'export const a = {x:1}\n';
  const SKIP = 'export const b = {y:2}\n';
  const DEEP = 'export const c = {z:3}\n';
  await write(`${P}/biome.json`, '{\n\t"formatter": { "includes": ["**", "!**/excluded"] }\n}\n');
  await write(`${P}/src/in.ts`, IN);
  await write(`${P}/excluded/skip.ts`, SKIP);
  await write(`${P}/src/excluded/deep.ts`, DEEP);
  const biome = (args) => run(['biome', ...args], { cwd: `/${P}` });
  const diag = () =>
    'src/in.ts format ━\n\n  × Formatter would have printed the following content:\n  \n    1 │ export·const·a·=·{·x:·1·};\n      │                   +  + + +\n\n';
  const some = (cmd) => `${cmd} ━\n\n  × Some errors were emitted while running checks.\n  \n\n`;

  const check = await biome(['check', '--colors=off', '.']);
  assert.equal(check.stdout, '');
  assert.equal(norm(check.stderr), `${diag()}Checked 4 files in T. No fixes applied.\nFound 1 error.\n${some('check')}`, `check: only src/in.ts has a formatting diagnostic: ${check.stderr}`);
  assert.equal(check.status, 1);
  const format = await biome(['format', '--colors=off', '.']);
  assert.equal(norm(format.stderr), `${diag()}Checked 2 files in T. No fixes applied.\nFound 1 error.\n${some('format')}`, `format: ${format.stderr}`);
  assert.equal(format.status, 1);

  const fixed = await biome(['check', '--colors=off', '--write', '.']);
  assert.equal(norm(fixed.stderr), 'Checked 4 files in T. Fixed 1 file.\n', `check --write: ${fixed.stderr}`);
  assert.equal(fixed.status, 0);
  assert.equal(await read(`${P}/src/in.ts`), 'export const a = { x: 1 };\n', 'the included file is formatted');
  assert.equal(await read(`${P}/excluded/skip.ts`), SKIP, 'excluded/skip.ts is left unformatted');
  assert.equal(await read(`${P}/src/excluded/deep.ts`), DEEP, 'src/excluded/deep.ts is left unformatted');
  const clean = await biome(['check', '--colors=off', '.']);
  assert.equal(norm(clean.stderr), 'Checked 4 files in T. No fixes applied.\n', `check after --write: ${clean.stderr}`);
  assert.equal(clean.status, 0);
  console.log('formatter.includes ["**", "!**/excluded"]: check and format report only src/in.ts, check --write fixes 1 file and leaves excluded/ and src/excluded/ as they were (Biome 2.6.11; 2.6.10 formats all three)');
}
