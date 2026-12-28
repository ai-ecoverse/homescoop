// homescoop#562, write-temp-then-rename.patch: WriteImages writes a single
// output file to <target>.xxxxxxxx~ beside it and renames that over the
// target only once the write succeeded. Upstream opened (truncated) the
// target first, so a write that failed after OpenBlob ("cache resources
// exhausted" when -depth 8 needs a second pixel cache) left a truncated or
// clobbered file behind, with rc 1.
const FATAL = /RuntimeError|Aborted|unreachable|memory access out of bounds|wasm trap|out of memory/i;

export default async function atomicWrite(ctx) {
  const { assert } = ctx;
  const cwd = '/tmp/atomic562';
  await ctx.write(`${cwd}/.keep`, '');
  const run = (argv) => ctx.run(argv, { cwd });
  const ls = async () => (await run(['magick', 'identify', '-format', '%f\\n', '*'])).stdout.trim().split('\n').filter(Boolean).sort();
  const ok = async (argv) => {
    const r = await run(argv);
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stderr}`);
    return r;
  };
  const failsKeeping = async (argv, target) => {
    const before = await ctx.readBytes(`${cwd}/${target}`);
    const r = await run(argv);
    assert.equal(r.status, 1, `${argv.join(' ')}: rc ${r.status} ${r.stderr}`);
    assert.match(r.stderr, /cache resources exhausted/, `${argv.join(' ')}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, FATAL);
    const after = await ctx.readBytes(`${cwd}/${target}`);
    if (before === null) assert.equal(after, null, `${target} exists after a failed write (homescoop#562)`);
    else assert.ok(after !== null && Buffer.compare(before, after) === 0, `${target} changed after a failed write (homescoop#562: truncated or clobbered)`);
  };

  await ok(['magick', '-size', '64x64', 'xc:blue', 'orig.png']);
  const forced = ['-size', '2000x1000', 'gradient:', '-limit', 'memory', '20MiB', '-limit', 'map', '0', '-depth', '8'];
  await failsKeeping(['magick', ...forced, 'orig.png'], 'orig.png');
  await failsKeeping(['magick', ...forced, 'new.png'], 'new.png');
  assert.deepEqual(await ls(), ['orig.png'], 'no temporary file is left beside the target');

  const good = await ok(['magick', '-size', '300x200', 'gradient:red-blue', 'orig.png']);
  assert.equal(good.stderr, '');
  assert.equal((await run(['identify', '-format', '%m %w %h', 'orig.png'])).stdout, 'PNG 300 200', 'a successful write still replaces the target');
  await ok(['magick', '-size', '30x20', 'xc:red', 'xc:blue', '-adjoin', 'two.gif']);
  assert.equal((await run(['identify', '-format', '%n\n', 'two.gif'])).stdout.trim().split('\n')[0], '2', 'an adjoined multi-frame write keeps every frame');
  assert.deepEqual(await ls(), ['orig.png', 'two.gif', 'two.gif'], 'no temporary files after successful writes');
  // homescoop#1244: only single-file raster coders take the temp-and-rename
  // path. A register (mpr:) or an unknown prefix keeps upstream's write: an
  // earlier patch renamed an empty temp file over a cwd file with the
  // register's name, and lost the register.
  await ctx.write(`${cwd}/notes`, 'my notes\n');
  await ok(['magick', '-size', '40x40', 'xc:red', '-write', 'mpr:notes', '+delete', 'mpr:notes', '-resize', '50%', 'r.png']);
  assert.equal(await ctx.read(`${cwd}/notes`), 'my notes\n', 'a file named like an mpr: register is left alone (homescoop#1244)');
  assert.equal((await run(['identify', '-format', '%m %w %h', 'r.png'])).stdout, 'PNG 20 20', 'the mpr: register is read back');
  await ok(['magick', '-size', '10x10', 'xc:red', 'co:lon.png']);
  assert.ok(await ctx.readBytes(`${cwd}/co:lon.png`), 'an unknown prefix writes the file as named, as upstream does');
  assert.equal(await ctx.readBytes(`${cwd}/lon.png`), null, 'and not lon.png');
  assert.equal((await run(['magick', 'identify', '-format', '%m %w %h', 'co:lon.png'])).stdout, 'PNG 10 10', 'co:lon.png reads back');
  await ctx.write(`${cwd}/tile`, 'my tile\n');
  await ok(['magick', '-size', '10x10', 'xc:red', '-write', 'mpr:tile', '+delete', '-size', '40x30', 'tile:mpr:tile', 't.png']);
  assert.equal((await run(['magick', 'identify', '-format', '%m %w %h %[pixel:p{39,29}]', 't.png'])).stdout, 'PNG 40 30 srgb(255,0,0)', 'tile:mpr:tile tiles the register');
  assert.equal(await ctx.read(`${cwd}/tile`), 'my tile\n', 'a file named like the tiled register is left alone (homescoop#1209)');
  await ok(['magick', '-size', '10x10', 'xc:blue', '-write', 'mpr:reg', '+delete', 'mpr:reg', 'r2.png']);
  assert.equal((await run(['magick', 'identify', '-format', '%m %w %h %[pixel:p{0,0}]', 'r2.png'])).stdout, 'PNG 10 10 srgb(0,0,255)', 'mpr:reg reads back');
  assert.equal(await ctx.readBytes(`${cwd}/reg`), null, '-write mpr:reg creates no file named reg (homescoop#1209)');

  const nd = '/tmp/nodelegate';
  await ctx.write(`${nd}/.keep`, '');
  const runN = (argv) => ctx.run(argv, { cwd: nd });
  const lsN = async () => (await runN(['ls', '-A'])).stdout.trim().split('\n').filter((f) => f !== '.keep');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const isPng = async (f) => {
    const b = await ctx.readBytes(`${nd}/${f}`);
    return Boolean(b && b.length > 8 && b.subarray(0, 8).equals(PNG));
  };
  const warned = (r, fmt) => {
    assert.equal(r.status, 0, `rc ${r.status} ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`no encode delegate for this image format \`${fmt.toUpperCase()}' @ warning/`), r.stderr);
    assert.doesNotMatch(r.stderr, FATAL);
  };
  const heif = /^Delegates \(built-in\):.*\bheic\b/m.test((await runN(['magick', '-version'])).stdout);
  assert.equal((await runN(['magick', '-size', '40x20', 'xc:red', 'p.png'])).status, 0);
  warned(await runN(['magick', 'p.png', 'new.xcf']), 'xcf');
  assert.ok(await isPng('new.xcf'), 'magick p.png new.xcf writes the input\'s own format (PNG) under the name, as upstream does');
  await ctx.write(`${nd}/old.xcf`, 'old');
  warned(await runN(['magick', 'p.png', 'old.xcf']), 'xcf');
  assert.ok(await isPng('old.xcf'), 'magick p.png over an existing old.xcf writes PNG bytes into it, as upstream does');
  await ctx.write(`${nd}/m.dng`, 'old');
  warned(await runN(['magick', 'p.png', 'dng:m.dng']), 'dng');
  assert.equal(await ctx.read(`${nd}/m.dng`), 'old', 'magick p.png dng:m.dng leaves m.dng as it was');
  assert.ok(await isPng('dng:m.dng'), 'and writes PNG bytes to a file literally named dng:m.dng, as upstream does');
  assert.deepEqual(await lsN(), ['dng:m.dng', 'm.dng', 'new.xcf', 'old.xcf', 'p.png'], 'no temporary file is left after the no-encoder writes');
  const noEncoder = heif ? ['dng', 'xcf', 'heic', 'avif'] : ['dng', 'xcf'];
  for (const fmt of noEncoder) {
    assert.equal((await runN(['cp', 'p.png', `n${fmt}.png`])).status, 0);
    warned(await runN(['mogrify', '-format', fmt, `n${fmt}.png`]), fmt);
    assert.ok(await isPng(`n${fmt}.${fmt}`), `mogrify -format ${fmt} with no n${fmt}.${fmt} yet writes PNG bytes under that name`);
    await ctx.write(`${nd}/p.${fmt}`, 'old');
    const before = await lsN();
    const over = await runN(['mogrify', '-format', fmt, 'p.png']);
    assert.equal(over.status, 1, `mogrify -format ${fmt} over an existing p.${fmt} exits 1: rc ${over.status} ${over.stderr}`);
    assert.match(over.stderr, new RegExp(`no encode delegate for this image format \`${fmt.toUpperCase()}'`), over.stderr);
    assert.match(over.stderr, new RegExp(`unable to write file \`p\\.${fmt}'`), over.stderr);
    assert.doesNotMatch(over.stderr, FATAL);
    assert.equal(await ctx.read(`${nd}/p.${fmt}`), 'old', `mogrify -format ${fmt} leaves the existing p.${fmt} as it was`);
    const stray = (await lsN()).filter((f) => !before.includes(f));
    assert.equal(stray.length, 1, `one new file after mogrify -format ${fmt} over p.${fmt}: ${stray}`);
    assert.match(stray[0], new RegExp(`^${fmt}:p\\.${fmt}-[0-9a-f]{8}~$`), `the image lands in a file named ${fmt}:p.${fmt}-xxxxxxxx~ (upstream's backup name with -format's prefix)`);
    assert.ok(await isPng(stray[0]), `${stray[0]} holds the PNG bytes`);
    assert.equal((await runN(['rm', '--', stray[0]])).status, 0);
  }
  for (const fmt of heif ? [] : ['heic', 'avif']) {
    await ctx.write(`${nd}/p.${fmt}`, 'old');
    const r = await runN(['mogrify', '-format', fmt, 'p.png']);
    assert.equal(r.status, 1, `mogrify -format ${fmt} without libheif: rc ${r.status} ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`unrecognized image format \`${fmt}'`), r.stderr);
    assert.equal(await ctx.read(`${nd}/p.${fmt}`), 'old', `p.${fmt} is left as it was`);
  }
  const names = [...noEncoder.flatMap((f) => [`n${f}.${f}`, `n${f}.png`, `p.${f}`]), ...(heif ? [] : ['p.heic', 'p.avif']), 'dng:m.dng', 'm.dng', 'new.xcf', 'old.xcf', 'p.png'].sort();
  assert.deepEqual(await lsN(), names, 'no other file appears');

  const mpc = '/tmp/mpcw';
  await ctx.write(`${mpc}/.keep`, '');
  const runM = (argv) => ctx.run(argv, { cwd: mpc });
  for (const [size, colour] of [['30x30', 'red'], ['20x10', 'blue']]) {
    const w = await runM(['magick-open', '-size', size, `xc:${colour}`, 'o.mpc']);
    assert.equal(w.status, 0, `magick-open -size ${size} xc:${colour} o.mpc: rc ${w.status} ${w.stderr}`);
    assert.equal(w.stderr, '');
  }
  assert.equal((await runM(['magick-open', 'identify', '-format', '%m %w %h %[pixel:p{0,0}]', 'o.mpc'])).stdout, 'MPC 20 10 srgb(0,0,255)', 'the second MPC write replaces both o.mpc and o.cache');
  assert.equal((await runM(['ls', '-A'])).stdout, '.keep\no.cache\no.mpc\n', 'MPC writes its two files directly: no temporary file');
  const pair = [await ctx.readBytes(`${mpc}/o.mpc`), await ctx.readBytes(`${mpc}/o.cache`)];
  const refused = await runM(['magick', '-size', '5x5', 'xc:green', 'o.mpc']);
  assert.equal(refused.status, 1, `MPC under the tab policy: rc ${refused.status} ${refused.stderr}`);
  assert.match(refused.stderr, /not authorized by the security policy `MPC'/, refused.stderr);
  const after = [await ctx.readBytes(`${mpc}/o.mpc`), await ctx.readBytes(`${mpc}/o.cache`)];
  assert.ok(Buffer.compare(pair[0], after[0]) === 0 && Buffer.compare(pair[1], after[1]) === 0, 'the refused MPC write leaves o.mpc and o.cache byte-identical');
  assert.equal((await runM(['ls', '-A'])).stdout, '.keep\no.cache\no.mpc\n', 'and leaves no file');
  console.log('atomic-write: mpr: registers, tile:mpr: and unknown prefixes keep upstream\'s write (homescoop#1244, #1209)');
  console.log('atomic-write: a failed -depth 8 PNG write (cache resources exhausted) leaves the existing target byte-identical and creates no new one, no *~ left; good writes replace the target, adjoined frames intact');
  console.log(`atomic-write: no encoder (${noEncoder.join(', ')}): magick writes PNG bytes under the name, dng:m.dng writes a literal dng:m.dng; mogrify -format over an existing target exits 1, keeps it and leaves fmt:p.fmt-xxxxxxxx~; MPC writes o.mpc and o.cache directly, and the tab policy's refusal leaves both (homescoop#1209)`);
}
