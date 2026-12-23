const FILES = {
  'configure.ac': `AC_INIT([demo],[2.3])
AC_CONFIG_AUX_DIR([build-aux])
AC_CONFIG_MACRO_DIRS([m4 macros])
AM_INIT_AUTOMAKE([-Wall -Werror foreign subdir-objects])
AM_SILENT_RULES([yes])
m4_pattern_forbid([^DEMO_])
DEMO_GREETING
DEMO_AUDIENCE
AC_CONFIG_FILES([Makefile sub/Makefile])
AC_OUTPUT
`,
  'm4/greeting.m4': 'AC_DEFUN([DEMO_GREETING],[AC_SUBST([GREETING],[hello])])\n',
  'macros/audience.m4': 'AC_DEFUN([DEMO_AUDIENCE],[AC_SUBST([AUDIENCE],[world])])\n',
  'Makefile.am': 'SUBDIRS = sub\nACLOCAL_AMFLAGS = -I m4\ndist_bin_SCRIPTS = demo\ndist_check_SCRIPTS = ok.test bad.test\nTESTS = ok.test\n',
  'sub/Makefile.am': 'dist_pkgdata_DATA = data.txt\n',
  'sub/data.txt': 'data\n',
  demo: '#!/bin/sh\necho "demo runs"\n',
  'ok.test': '#!/bin/sh\ntest "$("$srcdir/demo")" = "demo runs"\n',
  'bad.test': '#!/bin/sh\necho "bad says why"\nexit 1\n',
};

export default async function project(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'alice' });

  const session = async (user, home) => {
    const top = `${home}/proj`;
    const sh = async (script, { cwd = top, stdin } = {}) => {
      const r = await ctx.run(['bash', '-c', script], { cwd, stdin, env: { HOME: home }, user: user === 'root' ? undefined : user });
      return { ...r, all: `${user}: ${script}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}` };
    };
    const exits = async (status, script, opts) => {
      const r = await sh(script, opts);
      assert.equal(r.status, status, r.all);
      return r;
    };
    const ok = (script, opts) => exits(0, script, opts);
    const put = (file, stdin) => ok(`cat > ${file}`, { stdin });

    await ok(`mkdir -p ${top}/m4 ${top}/macros ${top}/sub`, { cwd: home });
    assert.equal((await ok('id -un')).stdout, `${user}\n`);
    for (const [file, text] of Object.entries(FILES)) await put(file, text);
    await ok('chmod +x demo ok.test bad.test');

    const re = await ok('autoreconf -fi');
    assert.doesNotMatch(re.stderr, /warning|error/, re.all);
    for (const aux of ['install-sh', 'missing', 'test-driver']) {
      assert.match(re.stderr, new RegExp(`installing 'build-aux/${aux}'`), re.all);
      await ok(`test -x build-aux/${aux} && test ! -e ${aux}`);
    }
    await ok('test -s Makefile.in && test -s sub/Makefile.in && test -x configure');
    assert.equal((await ok("grep '^m4_include' aclocal.m4 | sort")).stdout, 'm4_include([m4/greeting.m4])\nm4_include([macros/audience.m4])\n', `${user}: aclocal includes both AC_CONFIG_MACRO_DIRS directories`);

    const conf = await ok('sh ./configure --prefix="$HOME/inst"');
    assert.match(conf.stdout, /config\.status: creating sub\/Makefile\n/, conf.all);
    assert.equal((await ok('grep -E "^(AUDIENCE|GREETING|VERSION|top_builddir) =" Makefile sub/Makefile')).stdout, [
      'Makefile:AUDIENCE = world',
      'Makefile:GREETING = hello',
      'Makefile:VERSION = 2.3',
      'Makefile:top_builddir = .',
      'sub/Makefile:AUDIENCE = world',
      'sub/Makefile:GREETING = hello',
      'sub/Makefile:VERSION = 2.3',
      'sub/Makefile:top_builddir = ..',
      '',
    ].join('\n'), `${user}: configure writes both Makefiles`);

    assert.match((await ok('make')).stdout, /^Making all in sub$/m);
    const check = await ok('make check');
    assert.match(check.stdout, /^PASS: ok\.test$/m, check.all);
    assert.match(check.stdout, /^# TOTAL: 1\n# PASS: {2}1$/m, check.all);
    const failing = await exits(2, 'make check TESTS="ok.test bad.test"');
    assert.match(failing.stdout, /^PASS: ok\.test\nFAIL: bad\.test$/m, failing.all);
    assert.match(failing.stdout, /^# TOTAL: 2\n# PASS: {2}1\n(?:# .*\n)*# FAIL: {2}1$/m, failing.all);
    assert.match((await ok('cat test-suite.log')).stdout, /^bad says why\nFAIL bad\.test \(exit status: 1\)$/m, `${user}: test-suite.log has the failing test's output`);

    await ok('make install');
    assert.equal((await ok('"$HOME/inst/bin/demo" && cat "$HOME/inst/share/demo/data.txt" && stat -c "%a %U %n" inst/bin/demo inst/share/demo/data.txt', { cwd: home })).stdout, `demo runs\ndata\n755 ${user} inst/bin/demo\n644 ${user} inst/share/demo/data.txt\n`, `${user}: make install`);
    await put('sub/more.txt', 'more\n');
    await put('sub/Makefile.am', 'dist_pkgdata_DATA = data.txt more.txt\n');
    const remade = await ok('make install');
    assert.match(remade.stdout, /^config\.status: creating sub\/Makefile$/m, remade.all);
    assert.equal((await ok('grep "^dist_pkgdata_DATA =" sub/Makefile.in sub/Makefile && cat "$HOME/inst/share/demo/more.txt"')).stdout, 'sub/Makefile.in:dist_pkgdata_DATA = data.txt more.txt\nsub/Makefile:dist_pkgdata_DATA = data.txt more.txt\nmore\n', `${user}: after an edit of sub/Makefile.am, make install regenerates and goes on`);
    await ok('make uninstall && test ! -e "$HOME/inst/bin/demo" && test ! -e "$HOME/inst/share/demo/data.txt" && test ! -e "$HOME/inst/share/demo/more.txt"');

    const owners = (await ok("shopt -s globstar dotglob && stat -c '%U:%G %n' proj/** inst/**", { cwd: home })).stdout.trim().split('\n');
    for (const f of ['configure', 'aclocal.m4', 'Makefile.in', 'sub/Makefile.in', 'build-aux/install-sh', 'autom4te.cache/requests', 'config.status', 'sub/Makefile', 'test-suite.log']) {
      assert.ok(owners.includes(`${user}:${user} proj/${f}`), `${user}: ${f} is ${user}'s: ${owners.join(', ')}`);
    }
    assert.deepEqual(owners.filter((l) => !l.startsWith(`${user}:${user} `)), [], `${user}: every file in proj and inst is ${user}'s`);

    await put('sub/Makefile.am', `${FILES['sub/Makefile.am']}typo_SOURCES = x.c\n`);
    const werror = await exits(1, 'automake');
    assert.match(werror.stderr, /^automake: warnings are treated as errors\nsub\/Makefile\.am:2: warning: variable 'typo_SOURCES' is defined but no program or$/m, werror.all);
    await put('sub/Makefile.am', FILES['sub/Makefile.am']);
    await put('Makefile.am', FILES['Makefile.am'].replace('SUBDIRS = sub', 'SUBDIRS = sub gone'));
    const gone = await exits(1, 'automake');
    assert.match(gone.stderr, /^Makefile\.am:1: error: required directory \.\/gone does not exist$/m, gone.all);
    await put('Makefile.am', FILES['Makefile.am']);
    await put('configure.ac', FILES['configure.ac'].replace('AC_CONFIG_MACRO_DIRS([m4 macros])\n', ''));
    const macro = await exits(1, 'autoreconf -fi');
    assert.match(macro.stderr, /^configure\.ac:7: error: undefined or overquoted macro: DEMO_AUDIENCE$/m, macro.all);
    return owners.length;
  };

  const root = await session('root', '/root');
  const alice = await session('alice', '/home/alice');

  const ro = await ctx.run(['bash', '-c', 'mkdir -p /srv/ro && cd /srv/ro && printf "AC_INIT([x],[1])\\nAM_INIT_AUTOMAKE([foreign])\\nAC_CONFIG_FILES([Makefile])\\nAC_OUTPUT\\n" > configure.ac && printf "EXTRA_DIST =\\n" > Makefile.am'], { cwd: '/' });
  assert.equal(ro.status, 0, ro.stderr);
  const denied = await ctx.run(['bash', '-c', 'autoreconf -fi; echo "rc=$?"; ls -A'], { cwd: '/srv/ro', user: 'alice' });
  assert.equal(denied.stdout, 'rc=1\nMakefile.am\nconfigure.ac\n', `alice's autoreconf -fi in root's directory writes nothing: ${denied.stdout}${denied.stderr}`);
  assert.match(denied.stderr, /Permission denied/, denied.stderr);

  console.log(`project: autoreconf -fi, configure, make, make check, make install, an edited Makefile.am and make uninstall on a SUBDIRS project with an aux dir and two macro dirs, -Wall -Werror and TESTS, as root (${root} files) and as alice (${alice} files, all alice's); a failing test is rc 2; a typo under -Werror, a missing subdirectory and a missing macro dir are rc 1; alice's autoreconf in root's directory is refused`);
}
