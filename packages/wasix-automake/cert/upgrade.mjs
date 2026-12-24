const PKG = '/node_modules/@ai-ecoverse/wasix-automake';
const CONFIGURE_AC = 'AC_INIT([demo],[1.0])\nAM_INIT_AUTOMAKE([foreign])\nAC_CONFIG_FILES([Makefile])\nAC_OUTPUT\n';

const ROWS = {
  regenerate: async ({ assert, ok, exits, put, cat }) => {
    await put('Makefile.am', 'dist_data_DATA = a.txt\n');
    await ok("autoreconf -fi && sed -i \"s/^am__api_version='.*'/am__api_version='1.17'/\" configure && grep -q \"^am__api_version='1.17'\" configure && ./configure && make");
    assert.match(await cat('Makefile'), /^AUTOMAKE = \$\{SHELL\} '\/home\/alice\/regenerate\/missing' automake-1\.17$/m, 'the project is configured for automake-1.17');
    await put('Makefile.am', 'dist_data_DATA = a.txt b.txt\n');
    const stale = await exits(2, 'make');
    assert.match(stale.stderr, /^WARNING: 'automake-1\.17' is missing on your system\.$/m, 'make asks for the automake it was configured with');
    await ok('autoreconf -fi && ./configure && make');
    assert.match(await cat('Makefile'), /^dist_data_DATA = a\.txt b\.txt$/m, 'after autoreconf -fi && ./configure the edit is in the Makefile');
    await put('Makefile.am', 'dist_data_DATA = b.txt\n');
    await ok('make');
    assert.match(await cat('Makefile'), /^dist_data_DATA = b\.txt$/m, 'from then on make regenerates by itself');
  },
  licence: async ({ assert, ok, cat }) => {
    assert.equal(JSON.parse(await cat(`${PKG}/package.json`)).license, 'GPL-3.0-or-later', 'package.json says GPL-3.0-or-later');
    assert.match(await cat(`${PKG}/LICENSE`), /^ +GNU GENERAL PUBLIC LICENSE\n +Version 3, 29 June 2007\n/, 'LICENSE is the GPLv3');
    for (const command of ['automake', 'aclocal']) {
      assert.match((await ok(`${command} --version`)).stdout, /^License GPLv3\+: GNU GPL version 3 or later/m, `${command} --version says GPLv3+`);
    }
    const older = await ok(`grep -rlE 'version 2 of the License|version 2, or' ${PKG}/bin ${PKG}/share || test $? = 1`);
    assert.equal(older.stdout, '', 'no shipped file is still under GPLv2 or later');
  },
  dist: async ({ assert, ok, put }) => {
    await put('Makefile.am', 'dist_data_DATA = a.txt\n');
    await ok('autoreconf -fi && ./configure && make dist');
    assert.match((await ok('gzip -dc demo-1.0.tar.gz | head -c 262 | tail -c 5')).stdout, /^ustar$/, 'make dist writes a ustar archive');
    assert.equal((await ok('tar tzf demo-1.0.tar.gz | sort')).stdout, ['', 'Makefile.am', 'Makefile.in', 'a.txt', 'aclocal.m4', 'configure', 'configure.ac', 'install-sh', 'missing'].map((f) => `demo-1.0/${f}\n`).join(''), 'make dist packs the project');
    assert.match((await ok('make print-distfiles')).stdout, /^a\.txt$/m, 'make print-distfiles lists the files');
    const check = await ok('make distcheck');
    assert.match(check.stdout, /^demo-1\.0 archives ready for distribution: $/m, 'make distcheck passes');
    assert.doesNotMatch(check.stdout, /\bdvi\b/, 'make distcheck builds no dvi');
  },
  srcdir: async ({ assert, ok, exits, put }) => {
    await put('Makefile.am', '');
    await ok('autoreconf -fi && mkdir ../build');
    for (const c of ['<', '>', '(', ')', ';', '|']) {
      await ok(`mkdir '../a${c}b' && cp configure Makefile.in install-sh missing '../a${c}b'`);
      const r = await exits(1, `sh '../a${c}b/configure'`, { cwd: '/home/alice/build' });
      assert.ok(r.stderr.includes(`configure: error: unsafe srcdir value: '../a${c}b'\n`), `configure refuses a source path with ${c}: ${r.stderr}`);
    }
  },
  options: async ({ assert, ok, exits, put, cat }) => {
    await put('configure.ac', CONFIGURE_AC.replace('[foreign]', '[foreign delete-on-error]').replace('AC_CONFIG', 'AM_OPTIONAL_AUTOMAKE([dist-bzip2 dist-xz])\nAC_CONFIG'));
    await put('Makefile.am', 'dist_data_DATA = a.txt\nout.txt: b.txt\n\tcat b.txt > $@\n\ttest ! -e broken\n');
    await ok("autoreconf -fi && ! command -v bzip2 && ! command -v xz && mkdir tools && printf '#!/bin/sh\\nexec gzip -c\\n' > tools/xz && chmod 755 tools/xz && PATH=\"$PWD/tools:$PATH\" ./configure");
    await ok('make out.txt && touch broken && echo changed > b.txt && touch -d "1 hour ago" out.txt');
    const failed = await exits(2, 'make out.txt');
    assert.match(failed.stderr, /Deleting file 'out\.txt'$/m, 'with delete-on-error make says that it removes the target of the failed recipe');
    await ok('test ! -e out.txt');
    await ok("sed -i '/^\\.DELETE_ON_ERROR:$/d' Makefile");
    await exits(2, 'make out.txt');
    assert.equal(await cat('out.txt'), 'changed\n', 'without its line in the Makefile the target stays');

    const archives = async () => (await ok('ls -d demo-1.0*')).stdout;
    await ok('PATH="$PWD/tools:$PATH" make dist');
    assert.equal(await archives(), 'demo-1.0.tar.gz\ndemo-1.0.tar.xz\n', 'with xz but no bzip2, make dist writes the .tar.gz and the .tar.xz');
    assert.match((await ok('gzip -dc < demo-1.0.tar.xz | tar tf -')).stdout, /^demo-1\.0\/a\.txt$/m, 'the .tar.xz holds the project');
    const gone = await ok('rm -r tools demo-1.0.* && make dist');
    assert.equal(await archives(), 'demo-1.0.tar.gz\n', 'make dist passes when xz is gone after configure');
    assert.match(gone.stderr, /^am-optional: dist-xz failed; archive not built$/m, 'make dist says which archive is missing');
  },
};

export default async function upgrade(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'alice' });
  const failed = [];
  for (const [row, check] of Object.entries(ROWS)) {
    const cwd = `/home/alice/${row}`;
    const exits = async (status, script, o = {}) => {
      const r = await ctx.run(['bash', '-c', script], { cwd, env: { HOME: '/home/alice' }, user: 'alice', ...o });
      assert.equal(r.status, status, `${script}: rc=${r.status}\n--- stdout\n${r.stdout.slice(-4000)}\n--- stderr\n${r.stderr}`);
      return r;
    };
    const ok = (script, o) => exits(0, script, o);
    const put = (file, stdin) => ok(`cat > ${file}`, { stdin });
    const cat = async (file) => (await ok(`cat ${file}`)).stdout;
    try {
      await ok(`mkdir ${row}`, { cwd: '/home/alice' });
      await put('configure.ac', CONFIGURE_AC);
      await ok('echo a > a.txt && echo b > b.txt');
      await check({ assert, ok, exits, put, cat });
    } catch (e) {
      failed.push([row, e.message]);
    }
  }
  assert.equal(failed.length, 0, `failed rows: ${failed.map(([row]) => row).join(' ')}\n${failed.map(([row, why]) => `[${row}] ${why}`).join('\n')}`);
  console.log(`upgrade: ${Object.keys(ROWS).join(', ')}: a project configured for automake-1.17 needs autoreconf -fi && ./configure once, GPLv3 or later throughout, make dist in ustar, make print-distfiles, make distcheck without dvi, configure refuses < > ( ) ; | in its source path, delete-on-error removes the target of a failed recipe, and AM_OPTIONAL_AUTOMAKE leaves out an archive whose tool is missing`);
}
