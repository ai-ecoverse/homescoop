const CONFIGURE_AC = `AC_INIT([demo],[2.1])
AC_CONFIG_HEADERS([config.h])
AC_ARG_ENABLE([foo],[AS_HELP_STRING([--enable-foo],[turn foo on])],[],[enable_foo=no])
AC_SUBST([foo],[$enable_foo])
AC_DEFINE([HAVE_DEMO],[1],[Define to 1 for the demo.])
AC_CONFIG_FILES([out.txt])
AC_OUTPUT
`;
const MAIN_C = `#include <unistd.h>
#include <string.h>
#ifdef HAVE_DEMO
#endif
#if defined HAVE_OTHER && !FOO_LEVEL
#endif
int main(void) { return strdup("x") == 0; }
`;
const M4SH = `AS_INIT
AS_ECHO([m4sh-ok])
AS_IF([test -n "$1"],[AS_ECHO(["arg $1"])],[AS_ECHO(["no arg"])])
`;

export default async function tools(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });

  const session = async (user, top) => {
    const sh = async (script, { cwd = `${top}/demo`, stdin } = {}) => {
      const r = await ctx.run(['bash', '-c', script], { cwd, stdin, user: user === 'root' ? undefined : user });
      return { ...r, all: `${user}: ${script}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}` };
    };
    const ok = async (script, opts) => {
      const r = await sh(script, opts);
      assert.equal(r.status, 0, r.all);
      return r;
    };
    const refused = async (script, stderr, opts) => {
      const r = await sh(script, opts);
      assert.equal(r.status, 1, r.all);
      assert.match(r.stderr, stderr, r.all);
      return r;
    };
    const put = (file, stdin, cwd) => ok(`cat > ${file}`, { stdin, cwd });
    const cat = async (file, cwd) => (await ok(`cat ${file}`, { cwd })).stdout;

    await ok(`mkdir -p ${top}/demo ${top}/scan ${top}/old ${top}/m4sh ${top}/bad`, { cwd: '/tmp' });
    assert.equal((await ok('id -un')).stdout, `${user}\n`);

    await put('configure.ac', CONFIGURE_AC);
    await put('out.txt.in', 'v=@PACKAGE_VERSION@ foo=@foo@\n');
    const re = await ok('autoreconf -fi');
    assert.doesNotMatch(re.stderr, /error|warning/, re.all);
    await ok('test -x configure && test -s config.h.in');
    const conf = await ok('sh ./configure --enable-foo');
    assert.match(conf.stdout, /config\.status: creating config\.h\n/, conf.all);
    assert.equal(await cat('out.txt'), 'v=2.1 foo=yes\n', `${user}: autoreconf's configure --enable-foo substitutes out.txt`);
    assert.match(await cat('config.h'), /^#define HAVE_DEMO 1$/m, `${user}: configure defines HAVE_DEMO in config.h`);
    assert.match((await ok('sh ./configure --help')).stdout, /^ {2}--enable-foo {12}turn foo on$/m, `${user}: configure --help lists --enable-foo`);

    await ok('rm -rf config.h.in autom4te.cache && autoheader');
    const header = await cat('config.h.in');
    assert.match(header, /^\/\* config\.h\.in\. {2}Generated from configure\.ac by autoheader\. {2}\*\/\n\n\/\* Define to 1 for the demo\. \*\/\n#undef HAVE_DEMO\n/, `${user}: autoheader writes config.h.in`);
    assert.match(header, /\/\* Define to the version of this package\. \*\/\n#undef PACKAGE_VERSION\n$/, `${user}: autoheader adds the PACKAGE_ templates`);
    await put('configure.ac', CONFIGURE_AC.replace(',[Define to 1 for the demo.]', ''));
    await ok('rm -rf config.h.in autom4te.cache');
    await refused('autoheader', /^autoheader: warning: missing template: HAVE_DEMO$/m);
    await ok('test ! -e config.h.in');

    const scan = `${top}/scan`;
    await put('main.c', MAIN_C, scan);
    await put('b.c', '#ifdef HAVE_DEMO\n#endif\n', scan);
    assert.equal((await ok('ifnames main.c b.c', { cwd: scan })).stdout, 'FOO_LEVEL main.c\nHAVE_DEMO b.c main.c\nHAVE_OTHER main.c\n', `${user}: ifnames lists each conditional with its files`);
    await refused('ifnames nope.c', /^ifnames: error: cannot open nope\.c: No such file or directory$/m, { cwd: scan });
    await ok('autoscan', { cwd: scan });
    const scanned = await cat('configure.scan', scan);
    for (const line of ['AC_PREREQ([2.73])', 'AC_CONFIG_HEADERS([config.h])', 'AC_PROG_CC', 'AC_CHECK_HEADERS([unistd.h])', 'AC_CHECK_FUNCS([strdup])', 'AC_OUTPUT']) {
      assert.ok(scanned.split('\n').includes(line), `${user}: autoscan's configure.scan has ${line}: ${scanned}`);
    }

    const old = `${top}/old`;
    await put('configure.ac', 'AC_INIT(x.c)\nAC_OUTPUT(Makefile)\n', old);
    await ok('autoupdate', { cwd: old });
    assert.equal(await cat('configure.ac', old), 'AC_INIT\nAC_CONFIG_SRCDIR([x.c])\nAC_CONFIG_FILES([Makefile])\nAC_OUTPUT\n', `${user}: autoupdate rewrites the obsolete AC_INIT and AC_OUTPUT`);
    assert.equal(await cat('configure.ac~', old), 'AC_INIT(x.c)\nAC_OUTPUT(Makefile)\n', `${user}: autoupdate keeps the old file as configure.ac~`);

    const m4sh = `${top}/m4sh`;
    await put('t.as', M4SH, m4sh);
    await ok('autom4te --language=m4sh t.as -o t.sh', { cwd: m4sh });
    assert.equal((await ok('sh t.sh && sh t.sh one', { cwd: m4sh })).stdout, 'm4sh-ok\nno arg\nm4sh-ok\narg one\n', `${user}: the m4sh script runs`);
    await put('bad.as', 'AS_INIT\nAS_NOPE([x])\n', m4sh);
    await refused('autom4te --language=m4sh bad.as -o bad.sh', /^bad\.as:2: error: undefined or overquoted macro: AS_NOPE$/m, { cwd: m4sh });

    await put('configure.ac', 'AC_INIT([x],[1])\nAC_NOPE_MACRO\nAC_OUTPUT\n', `${top}/bad`);
    await refused('autoreconf -fi', /^configure\.ac:2: error: undefined or overquoted macro: AC_NOPE_MACRO$[^]*^autoreconf: error: .*autoconf failed with exit status: 1$/m, { cwd: `${top}/bad` });

    const owners = (await ok("shopt -s globstar dotglob && stat -c '%U:%G %n' **", { cwd: top })).stdout.trim().split('\n');
    for (const f of ['demo/configure', 'demo/config.status', 'demo/config.h', 'demo/autom4te.cache/requests', 'scan/configure.scan', 'old/configure.ac', 'm4sh/t.sh']) {
      assert.ok(owners.includes(`${user}:${user} ${f}`), `${user}: ${f} is ${user}'s: ${owners.join(', ')}`);
    }
    assert.deepEqual(owners.filter((l) => !l.startsWith(`${user}:${user} `)), [], `${user}: every file under ${top} is ${user}'s`);
    return owners.length;
  };

  const root = await session('root', '/root/ac');
  const cone = await session('cone', '/home/cone/ac');

  const r = await ctx.run(['bash', '-c', 'mkdir -p /srv/ro && printf "AC_INIT([x],[1])\\nAC_OUTPUT\\n" > /srv/ro/configure.ac'], { cwd: '/' });
  assert.equal(r.status, 0, r.stderr);
  const denied = await ctx.run(['bash', '-c', 'autoconf; echo "rc=$?"; ls -A'], { cwd: '/srv/ro', user: 'cone' });
  assert.equal(denied.stdout, 'rc=1\nconfigure.ac\n', `cone's autoconf in root's directory writes nothing: ${denied.stdout}${denied.stderr}`);
  assert.match(denied.stderr, /^autom4te: error: cannot create autom4te\.cache in \/srv\/ro: Permission denied$/m, denied.stderr);

  console.log(`tools: autoreconf -fi (config.h, out.txt), autoheader, ifnames, autoscan, autoupdate and autom4te --language=m4sh write what they should as root (${root} files) and as cone (${cone} files, all cone's); a missing template, a missing file and undefined macros are rc 1; cone's autoconf in root's directory is refused`);
}
