const BUNDLED = ['filefuncs', 'fnmatch', 'fork', 'inplace', 'intdiv', 'ordchr', 'readdir', 'readfile', 'revoutput', 'revtwoway', 'rwarray', 'time'];
const WORKS = {
  filefuncs: [['gawk', '@load "filefuncs"; BEGIN { if (stat("f", st) < 0) exit 1; print st["size"], st["type"] }'], '6 file\n'],
  ordchr: [['gawk', '@load "ordchr"; BEGIN { print ord("A"), chr(66) }'], '65 B\n'],
  readdir: [['gawk', '@load "readdir"; BEGIN { FS = "/" } $2 == "x" { print $2, $3 }', 'dd'], 'x f\n'],
  time: [['gawk', '@load "time"; BEGIN { print (gettimeofday() > 0), sleep(0) }'], '1 0\n'],
  inplace: [['bash', '-c', "cp f g && gawk -i inplace '{ print $0 * 2 }' g && cat g"], '2\n4\n6\n'],
};

export default async function (ctx) {
  const { run, write, read, readBytes, assert, npmName } = ctx;
  const pkg = `/node_modules/${npmName}`;
  const readme = await read(`${pkg}/README.md`);
  assert.ok(readme, `${pkg}/README.md is installed`);
  const section = readme.split(/^## /m).find((s) => s.startsWith('Not built: extensions'));
  assert.ok(section, "the installed README has its 'Not built: extensions and -M' section");
  assert.match(section, /--disable-extensions --disable-mpfr/);
  const quoted = (line) => /``(.+?)``/.exec(line ?? '')?.[1];
  const lines = section.split('\n');
  const inplaceLine = lines.find((l) => l.includes('`gawk -i inplace'));
  const libLine = lines.find((l) => l.includes('cannot open shared library'));
  const mWarning = /^- `-M` prints `([^`]+)`/m.exec(section)?.[1];
  const named = [...(libLine ?? '').matchAll(/`(?:-l |@load ")?(\w+)"?`/g)].map((m) => m[1]);
  assert.deepEqual(named, ['filefuncs', 'ordchr', 'readdir', 'time', 'fork'], `the README's list of extensions: ${libLine}`);
  assert.equal(quoted(inplaceLine), "gawk: fatal: cannot open source file `inplace' for reading");
  assert.equal(quoted(libLine), 'cannot open shared library');
  assert.equal(mWarning, 'gawk: warning: -M ignored: MPFR/GMP support not compiled in');

  await write('home/f', '1\n2\n3\n');
  await write('home/dd/x', '');
  const go = (argv) => run(argv, { cwd: '/home' });
  const shipped = [];
  for (const e of BUNDLED) {
    if ((await readBytes(`${pkg}/lib/gawk/${e}.so`)) === null) continue;
    shipped.push(e);
    assert.ok(!named.includes(e), `${npmName} ships ${e}.so, but its README lists ${e} among the extensions that don't load`);
    assert.ok(WORKS[e], `${npmName} ships ${e}.so, but extensions.mjs has no @load case for it`);
    const [argv, stdout] = WORKS[e];
    const r = await go(argv);
    assert.equal(r.stderr, '', `${e}: ${argv.join(' ')}: stderr`);
    assert.equal(r.status, 0, `${e}: rc`);
    assert.equal(r.stdout, stdout, `${e}: ${argv.join(' ')}`);
  }
  for (const e of BUNDLED.filter((x) => !shipped.includes(x))) {
    const r = await go(['gawk', `@load "${e}"; BEGIN { print "loaded" }`]);
    assert.equal(r.stdout, '', `@load "${e}": stdout`);
    assert.equal(r.stderr, `gawk: cmd. line:1: error: ${quoted(libLine)} \`${e}' for reading: No such file or directory\n`, `@load "${e}": stderr`);
    assert.equal(r.status, 1, `@load "${e}": rc`);
  }
  if (!shipped.includes('filefuncs')) {
    const lib = await go(['gawk', '-l', 'filefuncs', 'BEGIN{print 1}']);
    assert.equal(lib.status, 2);
    assert.equal(lib.stderr, `gawk: fatal: ${quoted(libLine)} \`filefuncs' for reading: No such file or directory\n`);
  }
  if (!shipped.includes('inplace')) {
    const inplace = await go(['gawk', '-i', 'inplace', '{print $0*2}', 'f']);
    assert.equal(inplace.status, 2);
    assert.equal(inplace.stderr, `${quoted(inplaceLine)}: No such file or directory\n`);
    assert.equal((await go(['cat', 'f'])).stdout, '1\n2\n3\n', 'a failed -i inplace leaves the file alone');
  }
  const mpfr = await go(['gawk', '-M', 'BEGIN{print 2**70}']);
  assert.equal(mpfr.status, 0);
  assert.equal(mpfr.stdout, '1180591620717411303424\n');
  assert.equal(mpfr.stderr, `${mWarning}\n`);
  const alt = await go(['bash', '-c', "gawk '{print $0*2}' f > f.new && mv f.new f && cat f"]);
  assert.equal(alt.stdout, '2\n4\n6\n', `the README's -i inplace replacement: ${alt.stderr}`);
  console.log(`extensions: the installed README names ${named.join(', ')}; shipped: ${shipped.join(', ') || 'none'}; @load of each of gawk's ${BUNDLED.length} bundled extensions that isn't shipped, -l, -i inplace and -M fail as the README says (homescoop#681, #1221), and the README workaround edits the file`);
}
