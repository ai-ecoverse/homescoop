const SHOW = `show() {
  (
    cd "$1" || exit 1
    shopt -s globstar dotglob
    for f in **; do
      if [ -L "$f" ]; then echo "link $f -> $(readlink "$f")"
      elif [ -d "$f" ]; then echo "dir $f"
      else set -- $(sha256sum < "$f"); echo "file $f $1"
      fi
    done
  )
}`;

const LONG = 'long'.repeat(35);

export default async function formats(ctx) {
  const { assert } = ctx;
  const cwd = '/home/tarf';
  const sh = async (script) => {
    const r = await ctx.run(['bash', '-c', `${SHOW}\n${script}`], { cwd });
    assert.equal(r.status, 0, `${script}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${script}: stderr ${r.stderr}`);
    return r.stdout;
  };
  await ctx.write(`${cwd}/.keep`, '');
  await sh(`mkdir -p tree/dir/sub tree/empty; echo alpha > tree/a.txt; echo beta > tree/dir/b.txt; : > tree/zero
    for i in {1..4000}; do echo "line $i of a file that is longer than one record"; done > tree/dir/long.txt
    ln -s a.txt tree/link; ln -s ../dir/sub tree/dir/up; ln -s gone tree/dangling; echo c > 'tree/dir/sub/a name with spaces'`);
  await sh(`cp -R tree wide; echo deep > wide/dir/${LONG}; ln -s ${LONG} wide/dir/longlink
    echo start > wide/holes; echo end | dd of=wide/holes bs=1 seek=3000000 conv=notrunc status=none`);

  const check = async (archive, source, opts = '') => {
    const out = await sh(`rm -rf out; mkdir out; tar ${opts} -tf ${archive} > listed; tar ${opts} -xvf ${archive} -C out > extracted; cat listed; echo ==; cat extracted`);
    const [listed, extracted] = out.split('==\n');
    assert.equal(extracted, listed, `${archive}: tar -x writes what tar -t lists`);
    assert.ok(listed.split('\n').length > 1, `${archive}: lists its members`);
    if (source) assert.equal(await sh('show out'), await sh(`show ${source}`), `${archive}: everything comes back as it was`);
    return listed;
  };

  for (const format of ['v7', 'ustar', 'oldgnu', 'gnu', 'pax']) {
    await sh(`tar --format=${format} -cf ${format}.tar -C tree .`);
    await check(`${format}.tar`, 'tree');
  }
  for (const [name, opts] of [['gnu', '--format=gnu'], ['pax', '--format=pax'], ['sparse-gnu', '-S --format=gnu'], ['sparse-0.0', '-S --format=pax --sparse-version=0.0'], ['sparse-0.1', '-S --format=pax --sparse-version=0.1'], ['sparse-1.0', '-S --format=pax --sparse-version=1.0']]) {
    await sh(`tar ${opts} -cf wide-${name}.tar -C wide .`);
    assert.match(await check(`wide-${name}.tar`, 'wide'), new RegExp(`^\\./dir/${LONG}$`, 'm'), `wide-${name}.tar: the long name is whole`);
  }

  await sh('tar -V label -cf label.tar -C tree .');
  assert.match(await check('label.tar', 'tree'), /^label$/m, 'a volume label is listed');
  await sh('cp -R tree inc; tar -g snap -cf full.tar -C inc .; echo new > inc/new; rm inc/zero; tar -g snap -cf later.tar -C inc .');
  await check('full.tar', 'tree');
  assert.match(await check('later.tar'), /^\.\/new$/m, 'the second incremental backup has the new file');
  await sh('rm -rf back; mkdir back; tar -x -g /dev/null -f full.tar -C back; tar -x -g /dev/null -f later.tar -C back');
  assert.equal(await sh('show back'), await sh('show inc'), 'both incremental backups restore the last state, without the deleted file');

  await sh('tar -cf a.tar -C tree a.txt; tar -rf a.tar -C tree dir; tar -cf b.tar -C tree link zero; tar -Af a.tar b.tar; tar --delete -f a.tar dir/b.txt');
  await check('a.tar');
  assert.equal(await sh('LC_ALL=C sort listed'), ['a.txt', 'dir/', 'dir/long.txt', 'dir/sub/', 'dir/sub/a name with spaces', 'dir/up', 'link', 'zero', ''].join('\n'), 'after append, concatenate and delete');
  assert.equal(await sh('tar -xOf gnu.tar ./a.txt ./dir/b.txt'), 'alpha\nbeta\n', '-O');
  assert.equal(await sh("tar -xf gnu.tar --to-command='cat > /dev/null; echo $TAR_FILENAME' ./dir/b.txt ./zero | LC_ALL=C sort"), './dir/b.txt\n./zero\n', '--to-command');

  const { patches } = JSON.parse(await ctx.read(`/node_modules/${ctx.npmName}/package.json`)).homescoop;
  assert.deepEqual(patches, ['CVE-2026-5704.patch'], "tar is built with upstream's fix for CVE-2026-5704");
}
