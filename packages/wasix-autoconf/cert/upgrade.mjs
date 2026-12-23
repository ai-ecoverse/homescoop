const CC = [
  '#!/bin/sh',
  'out= std= src= object=',
  'while test $# -gt 0; do',
  '  case $1 in',
  '    -o) out=$2; shift ;;',
  '    -std=*) std=$1 ;;',
  '    -c) object=1 ;;',
  '    *.c | *.cpp) src=$1 ;;',
  '  esac',
  '  shift',
  'done',
  'test -n "$src" || exit 0',
  'if test "$std" != -std=gnu23 && grep -q "advertises conformance to C17 or earlier" "$src"; then',
  '  echo "$src: this is C23" >&2',
  '  exit 1',
  'fi',
  'name=${src##*/}',
  'if test -n "$object"; then',
  '  echo object > "${out:-${name%.*}.o}"',
  'else',
  '  printf "#!/bin/sh\\nexit 0\\n" > "${out:-a.out}"',
  '  chmod +x "${out:-a.out}"',
  'fi',
  '',
].join('\n');

const NEW_FLAG = 'AC_INIT([demo],[1.0])\nAC_CONFIG_HEADERS([config.h])\nAC_DEFINE([NEW_FLAG],[1],[A new flag.])\nAC_OUTPUT\n';
const BY_HAND = '/* Written by hand. */\n#undef OLD_FLAG\n';
const BY_OLD_AUTOHEADER = '/* config.h.in.  Generated automatically from configure.in by autoheader.  */\n#undef OLD_FLAG\n';
const BY_AUTOHEADER = '/* config.h.in.  Generated from configure.ac by autoheader.  */\n#undef OLD_FLAG\n';

const ROWS = {
  c23: async ({ assert, ok, put }) => {
    await put('configure.ac', 'AC_INIT([demo],[1.0])\nAC_PROG_CC\nAS_ECHO(["CC=<$CC> stdc=<$ac_prog_cc_stdc>"])\nAC_OUTPUT\n');
    await ok('autoconf');
    const picked = async (args) => /^CC=<.*$/m.exec((await ok(`sh ./configure ${args}`)).stdout)?.[0];
    assert.equal(await picked('CC=$HOME/bin/cc'), 'CC=</home/cone/bin/cc -std=gnu23> stdc=<c23>', 'AC_PROG_CC asks the compiler for C23');
    assert.equal(await picked("CC=\"$HOME/bin/cc -std=gnu17\""), 'CC=</home/cone/bin/cc -std=gnu17 -std=gnu23> stdc=<c23>', 'a -std in CC does not keep C23 away');
    assert.equal(await picked('CC=$HOME/bin/cc ac_cv_prog_cc_c23=no'), 'CC=</home/cone/bin/cc> stdc=<c11>', 'ac_cv_prog_cc_c23=no leaves CC alone');
  },
  cxx: async ({ assert, ok, put }) => {
    await put('configure.ac', 'AC_INIT([demo],[1.0])\nAC_PROG_CXX\nAS_ECHO(["CXX=<$CXX> stdcxx=<$ac_prog_cxx_stdcxx> cxx11=<${ac_cv_prog_cxx_cxx11-unset}>"])\nAC_OUTPUT\n');
    await ok('autoconf');
    assert.match((await ok('sh ./configure CXX=$HOME/bin/cc')).stdout, /^CXX=<\/home\/cone\/bin\/cc> stdcxx=<> cxx11=<unset>$/m, 'AC_PROG_CXX takes the compiler\'s own C++');
  },
  kept: async ({ assert, ok, put, cat }) => {
    await put('configure.ac', NEW_FLAG);
    for (const text of [BY_HAND, BY_OLD_AUTOHEADER]) {
      await put('config.h.in', text);
      for (const command of ['autoreconf -fi', 'autoheader']) {
        const r = await ok(command);
        assert.equal(`${r.stdout}${r.stderr}`, '', `${command} says nothing about the config.h.in it leaves alone`);
        assert.equal(await cat('config.h.in'), text, `${command} keeps a config.h.in that does not start with autoheader's line`);
      }
      await ok('sh ./configure');
      assert.doesNotMatch(await cat('config.h'), /NEW_FLAG/, 'config.h has no NEW_FLAG then');
    }
    await put('config.h.in', BY_AUTOHEADER);
    await ok('autoreconf -fi');
    assert.match(await cat('config.h.in'), /^#undef NEW_FLAG$/m, 'autoreconf -fi rewrites autoheader\'s own config.h.in');
  },
  replaced: async ({ assert, ok, put, cat }) => {
    await put('configure.ac', NEW_FLAG);
    for (const command of ['autoreconf -fi --replace-handwritten', 'autoheader -R']) {
      await put('config.h.in', BY_HAND);
      await ok(command);
      assert.doesNotMatch(await cat('config.h.in'), /OLD_FLAG/, `${command} replaces a hand-written config.h.in`);
      await ok('test -x configure || autoconf; sh ./configure');
      assert.match(await cat('config.h'), /^#define NEW_FLAG 1$/m, `${command}: config.h has NEW_FLAG`);
    }
  },
  exclude: async ({ assert, ok, refused, put }) => {
    await put('configure.ac', NEW_FLAG);
    await ok('autoreconf -fi --exclude=autoheader');
    assert.equal((await ok('ls')).stdout, 'autom4te.cache\nconfigure\nconfigure.ac\n', '--exclude=autoheader writes configure and no config.h.in');
    await ok('rm configure && autoreconf -fi -x autoconf');
    assert.equal((await ok('ls')).stdout, 'autom4te.cache\nconfig.h.in\nconfigure.ac\n', '-x autoconf writes config.h.in and no configure');
    assert.match((await refused('autoreconf -fi --exclude=nope')).stderr, /^autoreconf: error: 'nope' not recognized as a command autoreconf can run$/m);
  },
  output: async ({ assert, ok, refused, put }) => {
    await put('Makefile.in', 'all:\n');
    await put('configure.ac', 'AC_INIT([demo],[1.0])\nAC_OUTPUT([Makefile],[],[],[more])\n');
    assert.match((await refused('autoconf')).stderr, /^configure\.ac:2: error: AC_OUTPUT takes at most three arguments\.$/m);
    await ok('test ! -e configure');
  },
  echo: async ({ assert, ok, put }) => {
    await put('helper.sh', 'echo "helper has <$as_echo>"\n');
    await put('configure.ac', 'AC_INIT([demo],[1.0])\n. ./helper.sh\nAC_OUTPUT\n');
    await ok('autoconf');
    assert.match((await ok('sh ./configure')).stdout, /^helper has <>$/m, 'a script that configure sources has no $as_echo');
    await put('configure.ac', 'AC_INIT([demo],[1.0])\n$as_echo "from configure.ac"\nAC_OUTPUT\n');
    assert.match((await ok('autoconf')).stderr, /^configure\.ac:2: warning: \$as_echo is obsolete; use AS_ECHO\(\["message"\]\) instead$/m);
    assert.match((await ok('sh ./configure')).stdout, /^from configure\.ac$/m, '$as_echo in configure.ac itself still prints');
  },
  awk: async ({ assert, ok, refused, put }) => {
    await put('Makefile.in', 'V = @PACKAGE_VERSION@\n');
    await put('configure.ac', 'AC_INIT([demo],[1.0])\nAC_CONFIG_FILES([Makefile])\nAC_OUTPUT\n');
    await ok('autoconf && mkdir noawk && for t in /usr/bin/*; do case $t in *awk) continue;; esac; ln -s "$t" noawk/; done');
    assert.match((await refused('PATH=$PWD/noawk; sh ./configure')).stderr, /^config\.status: error: try installing gawk$/m);
  },
  elifdef: async ({ assert, ok, put }) => {
    await put('a.c', '#ifdef ONE\n#elifdef TWO\n#elifndef THREE\n#endif\n');
    assert.equal((await ok('ifnames a.c')).stdout, 'ONE a.c\nTHREE a.c\nTWO a.c\n', 'ifnames reads C23\'s #elifdef and #elifndef');
  },
};

export default async function upgrade(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const failed = [];
  for (const [row, check] of Object.entries(ROWS)) {
    const cwd = `/home/cone/${row}`;
    const exits = async (status, script, o = {}) => {
      const r = await ctx.run(['bash', '-c', script], { cwd, env: { HOME: '/home/cone' }, user: 'cone', ...o });
      assert.equal(r.status, status, `${script}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`);
      return r;
    };
    const ok = (script, o) => exits(0, script, o);
    const refused = (script) => exits(1, script);
    const put = (file, stdin) => ok(`cat > ${file}`, { stdin });
    const cat = async (file) => (await ok(`cat ${file}`)).stdout;
    try {
      await ok(`mkdir -p bin ${row}`, { cwd: '/home/cone' });
      await ok('cat > bin/cc && chmod +x bin/cc', { cwd: '/home/cone', stdin: CC });
      await check({ assert, ok, refused, put, cat });
    } catch (e) {
      failed.push([row, e.message]);
    }
  }
  assert.equal(failed.length, 0, `failed rows: ${failed.map(([row]) => row).join(' ')}\n${failed.map(([row, why]) => `[${row}] ${why}`).join('\n')}`);
  console.log(`upgrade: ${Object.keys(ROWS).join(', ')}: C23 from AC_PROG_CC and how to turn it off, the compiler's own C++, a config.h.in that is kept or replaced, --exclude, AC_OUTPUT's fourth argument, $as_echo, a missing awk and #elifdef`);
}
