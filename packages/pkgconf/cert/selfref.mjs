const SELF = '${x}'.repeat(64);
const WARNING = "warning: variable 'x' could not be redefined in terms of itself (the limit is 64KB), keeping its previous definition";

function pcFile(name, redefinitions) {
  return [
    'x=0123456789abcdef',
    ...Array.from({ length: redefinitions }, () => `x=${SELF}`),
    '',
    `Name: ${name}`,
    'Description: a variable which multiplies itself',
    'Version: 1',
    'Cflags: -DX=${x}',
    '',
  ].join('\n');
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('home/sr/variable-self-reference-growth.pc', pcFile('variable-self-reference-growth', 3));
  await write('home/sr/variable-self-reference-deep.pc', pcFile('variable-self-reference-deep', 12));
  const kept = '0123456789abcdef'.repeat(64);

  async function pc(args) {
    const r = await run(['pkg-config', ...args], {
      cwd: '/home',
      env: { PKG_CONFIG_PATH: '/home/sr', PKG_CONFIG_LIBDIR: '/home/sr-none' },
    });
    const what = `pkg-config ${args.join(' ')}`;
    assert.equal(r.status, 0, `${what}: exit ${r.status}: ${r.stderr.slice(0, 400)}`);
    return { out: r.stdout, all: `${r.stdout}${r.stderr}`, what };
  }

  for (const [name, refused] of [
    ['variable-self-reference-growth', 2],
    ['variable-self-reference-deep', 11],
  ]) {
    const v = await pc(['--validate', name]);
    assert.equal(v.all, `${WARNING}\n`.repeat(refused), `${v.what}: the first self-multiplying line is kept and the next ${refused} are refused with a warning: ${JSON.stringify(v.all.slice(0, 400))} (${v.all.length} chars)`);
    const x = await pc(['--variable=x', name]);
    assert.equal(x.out, `${kept}\n`, `${x.what}: x keeps its 1024-character definition: ${x.out.length - 1} chars`);
    const c = await pc(['--cflags', name]);
    assert.equal(c.out, `-DX=${kept}\n`, `${c.what}: ${c.out.length - 1} chars`);
  }
  console.log('selfref: a variable redefined in terms of itself stays under 64KB: 64 copies of 16 characters are kept, each further 64-fold line is refused with a warning (2 of 3 and 11 of 12), and --variable and --cflags give the 1024 characters');
}
