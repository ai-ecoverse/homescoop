import { interrupt, noise } from './lib/interrupt.mjs';

export default async function (ctx) {
  const { run, assert, write } = ctx;
  const cwd = '/home/rsd';
  const sh = (script) => run(['bash', '-c', script], { cwd });
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: rc=${r.status}\n${r.stdout}\n--- stderr\n${r.stderr}`);
    return r;
  };
  const lines = (s) => s.split('\n').filter((l) => l && !/^created directory /.test(l));
  const isLink = (l) => l.startsWith('cL');
  const snap = async (dir) =>
    (
      await ok(
        `cd ${dir} && shopt -s globstar dotglob && echo ". $(stat -c '%a %Y' .)" && for p in **; do ` +
          'if [ -L "$p" ]; then echo "$p -> $(readlink "$p") $(stat -c %Y "$p")"; ' +
          'elif [ -f "$p" ]; then echo "$p $(stat -c \'%a %Y %s\' "$p") $(md5sum < "$p" | cut -c1-32)"; ' +
          'else echo "$p/ $(stat -c \'%a %Y\' "$p")"; fi; done',
      )
    ).stdout;
  const links = async (dir, names) =>
    (await ok(names.map((n) => `if [ -L ${dir}/${n} ]; then echo "${n} -> $(readlink ${dir}/${n})"; else echo "${n} missing"; fi`).join('; '))).stdout;

  const mk = await run(['mkdir', '-p', cwd], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  await ok(
    'mkdir -p src/sub && echo t > src/t.txt && echo s > src/sub/f && echo u > src/sub/u && ' +
      'ln -s t.txt src/a-rel && ln -s /home/rsd/src/t.txt src/abs && ln -s sub src/dl && ln -s nowhere src/dang && ln -s ../t.txt src/sub/up && ' +
      'touch -d @1577934245 src/t.txt src/sub/f src/sub/u && touch -h -d @1001001001 src/a-rel src/abs src/dl src/dang src/sub/up && ' +
      'touch -d @1620284889 src/sub src',
  );

  const change = 'ln -sfn sub/f src/a-rel && touch -h -d @1002002002 src/a-rel && echo n > src/sub/new && ln -s sub/new src/new-link && ' +
    'touch -h -d @1003003003 src/new-link && touch -d @1577934245 src/sub/new && touch -d @1620284889 src/sub src';
  for (const [step, setup] of [['fresh', 'true'], ['changed', change]]) {
    await ok(setup);
    const plain = lines((await ok('rsync -a -i src/ plain/')).stdout);
    const delayed = lines((await ok('rsync -a -i --delay-symlinks src/ delayed/')).stdout);
    assert.ok(plain.some(isLink) && plain.some((l) => !isLink(l)), `${step}: the plain run itemized no links or no files:\n${plain.join('\n')}`);
    assert.ok(plain.findIndex(isLink) < plain.findLastIndex((l) => !isLink(l)), `${step}: the plain run made every link last already:\n${plain.join('\n')}`);
    assert.deepEqual(delayed, [...plain.filter((l) => !isLink(l)), ...plain.filter(isLink)],
      `${step}: --delay-symlinks did not create the links after the files, or itemized other changes than the plain run:\nplain:\n${plain.join('\n')}\ndelayed:\n${delayed.join('\n')}`);
    const want = await snap('src');
    assert.equal(await snap('plain'), want, `${step}: the plain copy differs from the source`);
    assert.equal(await snap('delayed'), want, `${step}: the --delay-symlinks copy differs from the source and the plain copy`);
    const again = await ok('rsync -a -i --delay-symlinks src/ delayed/');
    assert.equal(again.stdout, '', `${step}: --delay-symlinks re-run itemized:\n${again.stdout}`);
  }

  await ok('mkdir -p isrc && ln -s big isrc/a-link && ln -s big isrc/z-link');
  await write(`${cwd}/isrc/big`, noise('rsync delay-symlinks'));
  await ok('touch -d @1577934245 isrc/big && touch -h -d @1001001001 isrc/a-link isrc/z-link && touch -d @1620284889 isrc');
  const AT = 1048576;
  const prep = (to) => `mkdir -p ${to} && ln -s old ${to}/z-link`;
  const stopped = {};
  for (const [opts, to] of [['--inplace', 'iplain'], ['--inplace --delay-symlinks', 'idelay']]) {
    const r = await interrupt(sh, { from: 'isrc', to, file: 'big', opts, at: AT, prep: prep(to) });
    assert.ok(r.seen >= AT, `${opts}: big never reached ${AT} bytes: ${r.what}`);
    assert.equal(r.rc, 20, r.what);
    assert.equal(r.procs, 'none', `${opts}: rsync still running: ${r.what}`);
    stopped[to] = await links(to, ['a-link', 'z-link']);
  }
  assert.equal(stopped.iplain, 'a-link -> big\nz-link -> big\n', 'a plain transfer stopped in big has not made its links yet');
  assert.equal(stopped.idelay, 'a-link missing\nz-link -> old\n',
    'a --delay-symlinks transfer stopped in big has already made or changed its links');
  await ok('rsync -a --inplace --delay-symlinks isrc/ idelay/');
  assert.equal(await snap('idelay'), await snap('isrc'), 'the finished --delay-symlinks run differs from the source');
}
