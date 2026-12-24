const PROGRAM = '/node_modules/@ai-ecoverse/wasix-perl/bin/perl.wasm';
const CORE = ['/node_modules/@ai-ecoverse/wasix-perl/lib/perl5/wasm32-wasix', '/node_modules/@ai-ecoverse/wasix-perl/lib/perl5'];
const INC = 'print join("\\n", @INC), "\\n"';

export default async function (ctx) {
  const { run, assert } = ctx;
  const { homescoop, slicc } = ctx.installed[0];
  const site = `/usr/lib/perl5/site_perl/${homescoop.upstream}`;
  await ctx.addUser({ name: 'cone' });
  const ok = async (argv, what, opts = {}) => {
    const r = await run(argv, { cwd: '/tmp', ...opts });
    assert.equal(r.status, 0, `${what}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  const put = (path, text) => ok(['bash', '-c', 'mkdir -p "${1%/*}" && cat > "$1" && chmod 755 "$1"', 'put', path], path, { stdin: text });

  for (const [name, c] of Object.entries(slicc.commands)) assert.equal(JSON.stringify(c.env), name === 'cpan' ? '{"SHELL":"/bin/bash"}' : undefined, `the ${name} command sets no environment${name === 'cpan' ? ' but SHELL' : ''}`);
  await put('/tmp/lib-a/HSLib.pm', 'package HSLib; use strict; use warnings; use Scalar::Util "blessed"; sub hi { "hi " . blessed(bless {}) } 1;\n');
  await put('/tmp/lib-b/HSOther.pm', 'package HSOther; use strict; 1;\n');

  await put('/tmp/lib-a/HSShell.pm', 'package HSShell; print "SHELL=$ENV{SHELL}\\n"; exit 0; 1;\n');
  const shell = (env) => ok(['cpan', '-v'], 'the SHELL that cpan sees', { user: 'cone', env: { PERL5OPT: '-I/tmp/lib-a -MHSShell', ...env } });
  assert.equal(await shell({}), 'SHELL=/bin/bash', 'cpan has a SHELL when the user has none');
  assert.equal(await shell({ SHELL: '/bin/sh' }), 'SHELL=/bin/sh', 'a SHELL of the user\'s wins');

  for (const user of ['root', 'cone']) {
    const as = { user };
    const inc = async (env) => (await ok(['perl', '-e', INC], `${user}: @INC`, { user, env })).split('\n').filter((d) => d !== '/usr/lib/perl5/site_perl' && !/\/site_perl\/5\.42\./.test(d));
    const plain = [`${site}/wasm32-wasix`, site, ...CORE];
    assert.deepEqual(await inc({}), plain, `${user}: @INC is the site directory, then perl's own library`);
    assert.deepEqual(await inc({ PERL5LIB: '/tmp/lib-a:/tmp/lib-b' }), ['/tmp/lib-a', '/tmp/lib-b', ...plain], `${user}: PERL5LIB comes first and hides nothing`);
    const own = { user, env: { PERL5LIB: '/tmp/lib-a:/tmp/lib-b' } };
    assert.equal(await ok(['perl', '-MHSLib', '-MHSOther', '-e', 'print HSLib::hi()'], `${user}: a module in PERL5LIB that uses strict`, own), 'hi HSLib');
    assert.equal(await ok(['perl', '-e', 'system $^X, "-MHSLib", "-e", "print HSLib::hi()"'], `${user}: a child perl`, own), 'hi HSLib');
    assert.match(await ok(['prove', '--version'], `${user}: prove with a PERL5LIB`, own), /^TAP::Harness v/);
    assert.equal(await ok(['perl', '-Mstrict', '-e', 'print "ok"'], `${user}: an empty PERL5LIB`, { user, env: { PERL5LIB: '' } }), 'ok');
    assert.equal(await ok(['env', '-i', '/usr/bin/perl', '-Mstrict', '-e', 'print join ",", grep { /PERL|SHELL/ } sort keys %ENV; print "ok"'], `${user}: an empty environment`, as), 'ok', `${user}: perl finds its library without any environment, and gets none from the package`);
    assert.equal(await ok(['perl', '-e', '%ENV = (); exec "/usr/bin/perl", "-Mstrict", "-e", "print q(ok)"'], `${user}: exec with an empty environment`, as), 'ok');
    assert.equal(await ok(['perl', '-T', '-Mstrict', '-e', 'print "ok ", scalar grep { m{^/tmp/} } @INC'], `${user}: perl -T`, own), 'ok 0', `${user}: taint mode finds the library and ignores PERL5LIB`);
    assert.equal(await ok(['perl', '-e', 'print $^X'], `${user}: $^X`, as), PROGRAM);
  }

  await put('/tmp/hs-link.pl', '#!/usr/bin/perl -w\nuse strict; print "ok\\n";\n');
  assert.equal(await ok(['bash', '-c', 'ln -sf /usr/bin/perl /tmp/perl-link && /tmp/perl-link -Mstrict -e \'print "ok\\n"\' && cd /tmp && ./perl-link -Mstrict -e \'print "ok\\n"\' && cd /usr && bin/perl -Mstrict -e \'print "ok\\n"\' && /tmp/hs-link.pl && env -i /tmp/hs-link.pl'], 'through a symbolic link, by a relative path and as a #!/usr/bin/perl script'), 'ok\nok\nok\nok\nok');

  await put(`${site}/Text/Abbrev.pm`, 'package Text::Abbrev; our $VERSION = "99.1"; 1;\n');
  assert.equal(await ok(['perl', '-MText::Abbrev', '-e', 'print Text::Abbrev->VERSION, " $INC{q(Text/Abbrev.pm)}"'], 'an updated core module', { user: 'cone' }), `99.1 ${site}/Text/Abbrev.pm`, 'a core module updated in the site directory is the one that loads');
  await ok(['rm', `${site}/Text/Abbrev.pm`], 'cleanup');
  assert.equal(await ok(['perl', '-MConfig', '-e', 'print "$Config{privlibexp} $Config{archlibexp}"'], '%Config'), `${CORE[1]} ${CORE[0]}`, '%Config names the library\'s real place');
  console.log(`library: PERL5LIB, ${site}, ${CORE[1]}; found with an empty environment, in taint mode, through a link and as a script`);
}
