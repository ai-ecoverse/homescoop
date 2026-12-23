const OLD = ['5.42.3', '5.42.0'];
const module = (name, from) => `package ${name}; use strict; use warnings; use List::Util "sum"; use POSIX "floor"; our $VERSION = "1.5"; sub answer { floor(sum(40, $VERSION, 0.9)) . " ${from}" } 1;\n`;
const SAY = 'my $m = shift; eval "require $m; 1" or die $@; (my $f = "$m.pm") =~ s{::}{/}g; print $m->can("answer")->(), " $INC{$f}\\n"';

export default async function (ctx) {
  const { run, assert } = ctx;
  const upstream = ctx.installed?.[0]?.homescoop?.upstream;
  assert.ok(upstream && !OLD.includes(upstream), `perl is newer than ${OLD.join(' and ')}`);
  await ctx.addUser({ name: 'cone' });
  const put = async (path, text, user) => {
    const r = await run(['bash', '-c', 'mkdir -p "${1%/*}" && cat > "$1"', 'put', path], { cwd: '/tmp', user, stdin: text });
    assert.equal(r.status, 0, `${path}: ${r.stderr}`);
  };
  const load = async (name, user, env = {}, args = []) => {
    const r = await run(['perl', ...args, '-e', SAY, name], { cwd: '/tmp', user, env });
    assert.equal(r.status, 0, `${user}: perl ${args.join(' ')} loads ${name}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  const home = '/home/cone/.local/share/perl5';
  const now = `/usr/lib/perl5/site_perl/${upstream}`;

  for (const old of OLD) {
    const site = `/usr/lib/perl5/site_perl/${old}`;
    const ns = `HSOld${old.replaceAll('.', '')}`;
    await put(`${site}/${ns}/Site.pm`, module(`${ns}::Site`, 'site'), 'root');
    await put(`${site}/wasm32-wasix/${ns}/Arch.pm`, module(`${ns}::Arch`, 'arch'), 'root');
    await put(`${site}/HSOld/Both.pm`, module('HSOld::Both', old), 'root');
    await put(`${home}/${old}/${ns}/Versioned.pm`, module(`${ns}::Versioned`, 'versioned'), 'cone');
    for (const user of ['root', 'cone']) {
      assert.equal(await load(`${ns}::Site`, user), `42 site ${site}/${ns}/Site.pm`, `${user}: a module in ${old}'s site directory loads`);
      assert.equal(await load(`${ns}::Arch`, user), `42 arch ${site}/wasm32-wasix/${ns}/Arch.pm`, `${user}: a module in ${old}'s architecture directory loads`);
    }
    assert.equal(await load(`${ns}::Versioned`, 'cone', {}, [`-Mlib=${home}`]), `42 versioned ${home}/${old}/${ns}/Versioned.pm`, `use lib finds ${old}'s versioned directory`);
  }
  assert.equal(await load('HSOld::Both', 'cone'), `42 ${OLD[0]} /usr/lib/perl5/site_perl/${OLD[0]}/HSOld/Both.pm`, 'the newer of two old copies loads');
  await put(`${now}/HSOld/Both.pm`, module('HSOld::Both', 'new'), 'root');
  assert.equal(await load('HSOld::Both', 'cone'), `42 new ${now}/HSOld/Both.pm`, `a copy installed with perl ${upstream} comes before both`);

  await put(`${home}/HSOld/Flat.pm`, module('HSOld::Flat', 'flat'), 'cone');
  await put(`${home}/lib/perl5/HSOld/Base.pm`, module('HSOld::Base', 'base'), 'cone');
  assert.equal(await load('HSOld::Flat', 'cone', { PERL5LIB: home }), `42 flat ${home}/HSOld/Flat.pm`, 'PERL5LIB finds a module in ~/.local/share/perl5');
  assert.equal(await load('HSOld::Flat', 'cone', {}, ['-I', home]), `42 flat ${home}/HSOld/Flat.pm`, 'so does perl -I');
  assert.equal(await load('HSOld::Base', 'cone', { PERL5OPT: `-I${home}/lib/perl5` }), `42 base ${home}/lib/perl5/HSOld/Base.pm`, 'PERL5OPT=-I finds a module installed with INSTALL_BASE=~/.local/share/perl5');
  console.log(`upgrade: modules installed with ${OLD.join(' and ')} load on ${upstream}, from the site directory and from ~/.local/share/perl5`);
}
