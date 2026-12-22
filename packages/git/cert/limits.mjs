export default async function limits(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'ida' });
  const TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const SIG = '-----BEGIN PGP SIGNATURE-----\n Y2VydA==\n -----END PGP SIGNATURE-----';
  const COMMIT = `tree ${TREE}\nauthor L <l@x> 1700000000 +0000\ncommitter L <l@x> 1700000000 +0000\n${[1, 2, 3].map((n) => `x-note ${n}\ngpgsig ${SIG}\n`).join('')}x-note 4\n\nsigned\n`;
  const PATCH = 'diff --git a/file b/file\nnew file mode 100644\nindex 0000000000000000000000000000000000000000..e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\nGIT binary patch\nliteral 1072693248\nAcmZQzfB*mh\n\n';
  const env = { GIT_AUTHOR_NAME: 'L', GIT_AUTHOR_EMAIL: 'l@x', GIT_COMMITTER_NAME: 'L', GIT_COMMITTER_EMAIL: 'l@x' };
  for (const user of ['root', 'ida']) {
    const sh = (cmd, stdin) => run(['bash', '-c', cmd], { cwd: '/tmp', env, stdin, ...(user !== 'root' && { user }) });
    const made = await sh('git init -q -b main ~/lim && cd ~/lim && git commit -q --allow-empty -m base && git hash-object -t tree -w /dev/null');
    assert.equal(made.status, 0, `${user}: ${made.stdout}${made.stderr}`);
    assert.equal(made.stdout, `${TREE}\n`);

    const big = await sh('cd ~/lim && git apply; echo rc=$?; test -e file && echo made || echo none', PATCH);
    assert.match(big.stdout, /^rc=[1-9]\d*\nnone\n$/, `${user}: ${big.stdout}${big.stderr}`);
    assert.match(big.stderr, /^error: patch too large$/m, `${user}: git apply refuses a binary patch by the size it names (CVE-2026-114469): ${big.stderr}`);

    const graft = await sh('cd ~/lim && c=$(git hash-object -t commit -w --stdin) && git replace --graft $c && git cat-file commit $c', COMMIT);
    assert.equal(graft.status, 0, `${user}: ${graft.stdout}${graft.stderr}`);
    assert.equal(
      graft.stdout,
      `tree ${TREE}\nauthor L <l@x> 1700000000 +0000\ncommitter L <l@x> 1700000000 +0000\nx-note 1\nx-note 2\nx-note 3\nx-note 4\n\nsigned\n`,
      `${user}: git replace --graft removes every signature and nothing else (CVE-2026-114467)`,
    );

    const merge = await sh(
      [
        'cd ~/lim && echo "f conflict-marker-size=2000000000" > .gitattributes && echo base > f && git add . && git commit -qm f',
        'git checkout -q -b ours && echo ours > f && git commit -qam ours',
        'git checkout -q -b theirs main && echo theirs > f && git commit -qam theirs',
        'git merge-tree --write-tree ours theirs; echo rc=$?',
        'echo "f conflict-marker-size=9" > .gitattributes; git merge-tree --write-tree ours theirs > out; echo rc=$?; git show "$(head -n 1 out):f"',
      ].join('; '),
    );
    assert.match(merge.stdout, /^rc=(?!0\n|1\n)\d+\nrc=1\n<{9} ours\nours\n={9}\ntheirs\n>{9} theirs\n$/, `${user}: a merge result too large for memory stops the merge, and an ordinary conflict still shows (CVE-2026-105437): ${merge.stdout}${merge.stderr}`);
    assert.match(merge.stderr, /size_t overflow|failure to merge|failed to execute internal merge/, `${user}: ${merge.stderr}`);
  }
  console.log('git limits: as root and ida, an oversized binary patch, a commit with three signatures and a merge result too large for memory are each handled without a crash');
}
