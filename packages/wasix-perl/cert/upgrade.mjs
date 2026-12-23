const OLD = '5.42.0';
const module = (name, from) => `package ${name}; use strict; use warnings; use List::Util "sum"; use POSIX "floor"; our $VERSION = "1.5"; sub answer { floor(sum(40, $VERSION, 0.9)) . " ${from}" } 1;\n`;
const SAY = 'my $m = shift; eval "require $m; 1" or die $@; (my $f = "$m.pm") =~ s{::}{/}g; print $m->can("answer")->(), " $INC{$f}\\n"';

export default async function (ctx) {
  const { run, assert } = ctx;
  const upstream = ctx.installed?.[0]?.homescoop?.upstream;
  assert.notEqual(upstream, OLD, `perl is newer than ${OLD}`);
  await ctx.addUser({ name: 'upgrade' });
  const sh = async (command, user = 'root', env = {}) => {
    const r = await run(['bash', '-c', command], { cwd: '/tmp', user, env });
    assert.equal(r.status, 0, `${user}: ${command}\nrc=${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  const put = async (path, text, user) => {
    const r = await run(['bash', '-c', 'mkdir -p "${1%/*}" && cat > "$1"', 'put', path], { cwd: '/tmp', user, stdin: text });
    assert.equal(r.status, 0, `${path}: ${r.stderr}`);
  };
  const load = (name, user, env, before = '') => sh(`perl ${before} -e '${SAY}' ${name}`, user, env);

  const site = `/usr/lib/perl5/site_perl/${OLD}`;
  await put(`${site}/HSOld/Site.pm`, module('HSOld::Site', 'site'), 'root');
  await put(`${site}/wasm32-wasix/HSOld/Arch.pm`, module('HSOld::Arch', 'arch'), 'root');
  const home = '/home/upgrade/.local/share/perl5';
  await put(`${home}/HSOld/Flat.pm`, module('HSOld::Flat', 'flat'), 'upgrade');
  await put(`${home}/lib/perl5/HSOld/Base.pm`, module('HSOld::Base', 'base'), 'upgrade');
  await put(`${home}/${OLD}/HSOld/Versioned.pm`, module('HSOld::Versioned', 'versioned'), 'upgrade');

  for (const user of ['root', 'upgrade']) {
    assert.equal(await load('HSOld::Site', user), `42 site ${site}/HSOld/Site.pm`, `${user}: a module in ${OLD}'s site directory loads`);
    assert.equal(await load('HSOld::Arch', user), `42 arch ${site}/wasm32-wasix/HSOld/Arch.pm`, `${user}: a module in ${OLD}'s architecture directory loads`);
  }
  assert.equal(await load('HSOld::Flat', 'upgrade', { PERL5LIB: home }), `42 flat ${home}/HSOld/Flat.pm`, 'a module under PERL5LIB=~/.local/share/perl5 loads');
  assert.equal(await load('HSOld::Base', 'upgrade', { PERL5LIB: `${home}/lib/perl5` }), `42 base ${home}/lib/perl5/HSOld/Base.pm`, 'a module installed with INSTALL_BASE=~/.local/share/perl5 loads');
  assert.equal(await load('HSOld::Versioned', 'upgrade', {}, `-Mlib=${home}`), `42 versioned ${home}/${OLD}/HSOld/Versioned.pm`, `use lib finds ${OLD}'s versioned directory`);

  const now = `/usr/lib/perl5/site_perl/${upstream}`;
  await put(`${now}/HSOld/Site.pm`, module('HSOld::Site', 'new'), 'root');
  assert.equal(await load('HSOld::Site', 'upgrade'), `42 new ${now}/HSOld/Site.pm`, `a copy installed with perl ${upstream} is the one that loads`);
  console.log(`upgrade: modules installed with ${OLD} load on ${upstream}, from the site directory and from ~/.local/share/perl5`);
}
