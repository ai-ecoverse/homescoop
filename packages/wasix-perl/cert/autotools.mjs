const FILES = {
  'configure.ac': 'AC_INIT([demo],[1.0])\nAM_INIT_AUTOMAKE([-Wall -Werror foreign])\nAC_CONFIG_HEADERS([config.h])\nAC_DEFINE([DEMO],[1],[Define to 1 for the demo.])\nAC_CONFIG_FILES([Makefile])\nAC_OUTPUT\n',
  'Makefile.am': 'dist_data_DATA = a.txt\n',
  'a.txt': 'a\n',
  'b.txt': 'b\n',
};

export default async function autotools(ctx) {
  const { assert } = ctx;
  const ok = async (script, { cwd = '/root/autotools', stdin } = {}) => {
    const r = await ctx.run(['bash', '-c', script], { cwd, stdin, env: { HOME: '/root' } });
    assert.equal(r.status, 0, `${script}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`);
    return r;
  };
  const versions = (await ok('perl -e \'printf "perl %vd\\n", $^V\'; autoconf --version | head -1; automake --version | head -1', { cwd: '/' })).stdout.trim().split('\n').join(', ');
  await ok('mkdir -p /root/autotools', { cwd: '/' });
  for (const [file, stdin] of Object.entries(FILES)) await ok(`cat > ${file}`, { stdin });

  const generated = await ok('autoreconf -fi');
  assert.doesNotMatch(generated.stderr, /warning|error|deprecated| at \S+ line \d+/i, `${versions}: autoreconf -fi prints only what it installs: ${generated.stderr}`);
  await ok('./configure && make && make install DESTDIR=$PWD/first');
  assert.equal((await ok('grep "^#define DEMO" config.h; cat first/usr/local/share/a.txt')).stdout, '#define DEMO 1\na\n', `${versions}: configure and make use what autoheader and automake wrote`);

  await ok('cat > Makefile.am', { stdin: 'dist_data_DATA = a.txt b.txt\n' });
  const again = await ok('make install DESTDIR=$PWD/second');
  assert.match(again.stdout, /automake-\d+\.\d+ --foreign Makefile$/m, `${versions}: an edited Makefile.am makes make run automake: ${again.stdout}`);
  assert.doesNotMatch(again.stderr, /warning|error|deprecated| at \S+ line \d+/i, `${versions}: automake prints nothing when it runs again: ${again.stderr}`);
  assert.equal((await ok('cat second/usr/local/share/b.txt')).stdout, 'b\n', `${versions}: the new file is installed`);
  console.log(`autotools: ${versions}: autoreconf -fi, configure and make on one project, and automake again after an edit of Makefile.am`);
}
