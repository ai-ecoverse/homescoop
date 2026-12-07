import { readFileSync } from 'node:fs';

const VERSION = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8').match(/^version: "(\d+\.\d+\.\d+)"$/m)[1];

export default async function (ctx) {
  const { run, pty, assert } = ctx;
  const cwd = '/home/rg';
  const lists = '/home/rg-lists';
  const sh = (script, opts = {}) => run(['bash', '-c', script], { cwd, ...opts });
  const out = (r) => `rc=${r.status} stdout=${JSON.stringify(r.stdout.slice(0, 400))} stderr=${JSON.stringify(r.stderr.slice(0, 400))}`;
  const mk = await run(['bash', '-c', [
    `mkdir -p ${cwd}/sub ${lists}`,
    `cd ${cwd} && printf 'alpha\\nbeta\\n' > f.txt && printf 'beta two\\n' > sub/g.txt`,
    `printf 'f.txt\\nsub/g.txt\\n' > ${lists}/paths.txt`,
    `printf 'f.txt\\nnope.txt\\nsub/g.txt\\n' > ${lists}/missing.txt`,
    `printf 'sub/g.txt\\0f.txt\\0' > ${lists}/paths0`,
    `: > ${lists}/empty.txt`,
  ].join(' && ')], { cwd: '/home' });
  assert.equal(mk.status, 0, `setup stderr=${mk.stderr}`);

  const ver = await run(['rg', '--version'], { cwd });
  assert.equal(ver.status, 0, out(ver));
  assert.equal(ver.stdout.split('\n')[0], `ripgrep ${VERSION}`);

  const p = await sh(`printf 'a\\nb\\n' | rg b`);
  assert.equal(p.status, 0, `pipe ${out(p)}`);
  assert.equal(p.stdout, 'b\n');
  const c = await sh(`printf 'x\\ny\\nx\\n' | rg -c x`);
  assert.equal(c.stdout, '2\n', `pipe -c ${out(c)}`);
  const miss = await sh(`printf 'a\\n' | rg zzz`);
  assert.equal(miss.status, 1, `pipe no match ${out(miss)}`);
  assert.equal(miss.stdout, '');

  const r = await sh('rg beta < f.txt');
  assert.equal(r.status, 0, `redirect ${out(r)}`);
  assert.equal(r.stdout, 'beta\n');

  const s = await run(['rg', 'two'], { cwd, stdin: 'one\ntwo\n' });
  assert.equal(s.stdout, 'two\n', `ctx stdin ${out(s)}`);
  const d = await sh(`printf 'q\\n' | rg q -`);
  assert.equal(d.stdout, 'q\n');

  const t = await pty(['rg', '--sort=path', '--color=never', '--no-heading', 'beta'], { cwd, cols: 120 });
  assert.equal(t.status, 0, `tty out=${JSON.stringify(t.out)}`);
  assert.match(t.out, /f\.txt:2:beta/);
  assert.match(t.out, /sub\/g\.txt:1:beta two/);

  const n = await run(['rg', '-n', '--sort=path', '--no-heading', 'beta'], { cwd });
  assert.equal(n.status, 0, `no stdin ${out(n)}`);
  assert.equal(n.stdout, 'f.txt:2:beta\nsub/g.txt:1:beta two\n');
  const dn = await sh('rg -n --sort=path --no-heading beta < /dev/null');
  assert.equal(dn.stdout, 'f.txt:2:beta\nsub/g.txt:1:beta two\n', `< /dev/null ${out(dn)}`);

  const e = await run(['rg', '-n', '--sort=path', '--no-heading', 'beta', '.'], { cwd });
  assert.equal(e.stdout, './f.txt:2:beta\n./sub/g.txt:1:beta two\n', `path ${out(e)}`);

  const both = 'f.txt:2:beta\nsub/g.txt:1:beta two\n';
  const inl = await run(['rg', '-n', '--no-heading', 'beta', '--in', `${lists}/paths.txt`], { cwd });
  assert.equal(inl.status, 0, `--in ${out(inl)}`);
  assert.equal(inl.stdout, both, `--in ${out(inl)}`);
  assert.equal(inl.stderr, '', `--in ${out(inl)}`);
  const inm = await run(['rg', '-n', '--no-heading', 'beta', '--in', `${lists}/missing.txt`], { cwd });
  assert.equal(inm.status, 2, `--in, a missing path ${out(inm)}`);
  assert.equal(inm.stdout, both, `--in, a missing path ${out(inm)}`);
  assert.equal(inm.stderr, 'rg: nope.txt: IO error for operation on nope.txt: No such file or directory (os error 44)\n', `--in, a missing path ${out(inm)}`);
  const inx = await run(['rg', 'beta', '--in', `${lists}/nolist.txt`], { cwd });
  assert.equal(inx.status, 2, `--in, no such list ${out(inx)}`);
  assert.equal(inx.stdout, '', `--in, no such list ${out(inx)}`);
  assert.equal(inx.stderr, `rg: ${lists}/nolist.txt: No such file or directory (os error 44)\n`, `--in, no such list ${out(inx)}`);
  const ine = await run(['rg', 'beta', '--in', `${lists}/empty.txt`], { cwd });
  assert.equal(ine.status, 2, `--in, an empty list ${out(ine)}`);
  assert.equal(ine.stdout, '', `--in, an empty list does not search the cwd ${out(ine)}`);
  assert.equal(ine.stderr, 'rg: when --in or --in0 are used, ripgrep requires at least one path\n', `--in, an empty list ${out(ine)}`);
  const ins = await sh(`printf 'f.txt\\nsub/g.txt\\n' | rg -n --no-heading beta --in -`);
  assert.equal(ins.status, 0, `--in - ${out(ins)}`);
  assert.equal(ins.stdout, both, `--in - ${out(ins)}`);
  const inc = await run(['rg', '-n', 'beta', '--in', '-'], { cwd, stdin: 'sub/g.txt\n' });
  assert.equal(inc.stdout, '1:beta two\n', `--in -, ctx stdin ${out(inc)}`);
  const in2 = await sh(`printf 'f.txt\\n' | rg beta --in - -`);
  assert.equal(in2.status, 2, `--in - and - ${out(in2)}`);
  assert.equal(in2.stderr, 'rg: error: attempted to read from stdin: stdin has already been consumed\n', `--in - and - ${out(in2)}`);
  const in0 = await run(['rg', '-n', '--no-heading', 'beta', '--in0', `${lists}/paths0`], { cwd });
  assert.equal(in0.status, 0, `--in0 ${out(in0)}`);
  assert.equal(in0.stdout, 'sub/g.txt:1:beta two\nf.txt:2:beta\n', `--in0 ${out(in0)}`);
  const in0s = await sh(`printf 'f.txt\\0' | rg -n beta --in0 -`);
  assert.equal(in0s.stdout, '2:beta\n', `--in0 - ${out(in0s)}`);
  const innul = await run(['rg', 'beta', '--in', `${lists}/paths0`], { cwd });
  assert.equal(innul.status, 2, `--in on NUL-separated paths ${out(innul)}`);
  assert.equal(innul.stderr, `rg: ${lists}/paths0: file contains a NUL byte, did you intend to use --in0 instead of --in?\n`, out(innul));

  const gn = await run(['rg', '-n', '--no-heading', '-G', 'sub/**', 'beta', '.'], { cwd });
  assert.equal(gn.status, 0, `-G ${out(gn)}`);
  assert.equal(gn.stdout, './f.txt:2:beta\n', `-G ${out(gn)}`);
  const gl = await run(['rg', '-n', '--no-heading', '--glob-not', 'sub/**', 'beta', '.'], { cwd });
  assert.equal(gl.stdout, './f.txt:2:beta\n', `--glob-not ${out(gl)}`);
  const gb = await run(['rg', '-n', '--no-heading', '-g', '!sub/**', 'beta', '.'], { cwd });
  assert.equal(gb.stdout, gn.stdout, `-g '!GLOB' is -G GLOB ${out(gb)}`);
  const gi = await run(['rg', '-n', '--no-heading', '-G', '*.txt', '-g', 'g.txt', 'beta', '.'], { cwd });
  assert.equal(gi.stdout, './sub/g.txt:1:beta two\n', `a later -g re-includes ${out(gi)}`);
  const gf = await run(['rg', '--files', '--sort=path', '-G', 'f.*'], { cwd });
  assert.equal(gf.stdout, 'sub/g.txt\n', `--files -G ${out(gf)}`);
  const gd = await run(['rg', '--files', '-G', '!sub/**', '-G', 'f.txt'], { cwd });
  assert.equal(gd.stdout, 'sub/g.txt\n', `-G '!GLOB' re-includes ${out(gd)}`);

  const base = await run(['rg', '-n', '--no-heading', 'beta'], { cwd });
  assert.equal(base.status, 0, `default threads ${out(base)}`);
  assert.deepEqual(base.stdout.split('\n').sort(), ['', 'f.txt:2:beta', 'sub/g.txt:1:beta two'], `default threads ${out(base)}`);
  for (const [label, args, env] of [
    ['-j4', ['-j4'], {}],
    ['--threads=2', ['--threads=2'], {}],
    ['RIPGREP_THREADS=4', [], { RIPGREP_THREADS: '4' }],
    ['RIPGREP_THREADS=0', [], { RIPGREP_THREADS: '0' }],
    ['-j1 over RIPGREP_THREADS=bogus', ['-j1'], { RIPGREP_THREADS: 'bogus' }],
  ]) {
    const j = await run(['rg', ...args, '-n', '--no-heading', 'beta'], { cwd, env });
    assert.equal(j.status, 0, `${label}: ${out(j)}`);
    assert.equal(j.stdout, base.stdout, `${label}: ${out(j)}`);
    assert.equal(j.stderr, '', `${label}: ${out(j)}`);
  }
  const files = await run(['rg', '--files'], { cwd });
  assert.deepEqual(files.stdout.split('\n').sort(), ['', 'f.txt', 'sub/g.txt'], `--files ${out(files)}`);
  for (const [label, args, env] of [['--files -j2', ['-j2'], {}], ['RIPGREP_THREADS=2 --files', [], { RIPGREP_THREADS: '2' }]]) {
    const j = await run(['rg', ...args, '--files'], { cwd, env });
    assert.equal(j.status, 0, `${label}: ${out(j)}`);
    assert.equal(j.stdout, files.stdout, `${label}: ${out(j)}`);
    assert.equal(j.stderr, '', `${label}: ${out(j)}`);
  }
  const jp = await run(['rg', '-n', 'beta', 'f.txt', 'sub/g.txt'], { cwd, env: { RIPGREP_THREADS: '8' } });
  assert.equal(jp.status, 0, `RIPGREP_THREADS=8, two paths ${out(jp)}`);
  assert.equal(jp.stdout, both, `RIPGREP_THREADS=8, two paths ${out(jp)}`);
  const jb = await run(['rg', 'beta'], { cwd, env: { RIPGREP_THREADS: 'bogus' } });
  assert.equal(jb.status, 2, `RIPGREP_THREADS=bogus ${out(jb)}`);
  assert.equal(jb.stdout, '', `RIPGREP_THREADS=bogus ${out(jb)}`);
  assert.equal(jb.stderr, 'rg: invalid RIPGREP_THREADS value: "bogus": invalid digit found in string\n', `RIPGREP_THREADS=bogus ${out(jb)}`);

  const mb = await run(['rg', '-c', '--max-bytes', '8', 'beta', 'f.txt'], { cwd });
  assert.equal(mb.status, 1, `--max-bytes 8 ${out(mb)}`);
  assert.equal(mb.stdout, '', `--max-bytes 8 ${out(mb)}`);
  const mb2 = await run(['rg', '-c', '--max-bytes', '11', 'beta', 'f.txt'], { cwd });
  assert.equal(mb2.status, 0, `--max-bytes 11 ${out(mb2)}`);
  assert.equal(mb2.stdout, '1\n', `--max-bytes 11 ${out(mb2)}`);
}
