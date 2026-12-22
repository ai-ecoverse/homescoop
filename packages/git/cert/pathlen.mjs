export default async function pathlen(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'fay' });
  const NAME = 'a-somewhat-long-path-name';
  const env = { GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@x', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@x' };
  for (const user of ['root', 'fay']) {
    const sh = (cmd) => run(['bash', '-c', cmd], { cwd: '/tmp', env, ...(user !== 'root' && { user }) });
    const made = await sh(
      [
        'mkdir ~/pathlen && cd ~/pathlen',
        `git init -q -b main src && cd src && echo long > ${NAME} && git add ${NAME} && git commit -qm long && cd ..`,
        'git init -q -b main sup && cd sup && git -c protocol.file.allow=always submodule add -q ~/pathlen/src sub && git commit -qm sub',
      ].join(' && '),
    );
    assert.equal(made.status, 0, `${user}: ${made.stdout}${made.stderr}`);

    const add = await sh(`cd ~/pathlen && git init -q -b main new && cd new && echo new > ${NAME} && git -c index.maxPathLen=12 add ${NAME}; echo rc=$?; git ls-files`);
    assert.match(add.stdout, /^rc=[1-9]\d*\n$/, `${user}: git add refuses a path longer than index.maxPathLen (CVE-2026-111760): ${add.stdout}${add.stderr}`);
    assert.match(add.stderr, new RegExp(`invalid path '${NAME}'`), `${user}: ${add.stderr}`);

    const clone = await sh(`cd ~/pathlen && git -c index.maxPathLen=12 clone -q src c1; echo rc=$?; test -e c1/${NAME} && echo out || echo none`);
    assert.match(clone.stdout, /^rc=[1-9]\d*\nnone\n$/, `${user}: git clone checks no such path out: ${clone.stdout}${clone.stderr}`);
    assert.match(clone.stderr, new RegExp(`invalid path '${NAME}'`), `${user}: ${clone.stderr}`);

    const deep = await sh(`cd ~/pathlen && git -c protocol.file.allow=always -c index.maxPathLen=12 clone -q --recurse-submodules sup c2; echo rc=$?; test -e c2/sub/${NAME} && echo out || echo none`);
    assert.match(deep.stdout, /^rc=[1-9]\d*\nnone\n$/, `${user}: a recursive clone checks no such path out in the submodule: ${deep.stdout}${deep.stderr}`);
    assert.match(deep.stderr, new RegExp(`invalid path '${NAME}'`), `${user}: ${deep.stderr}`);

    const range = await sh('cd ~/pathlen/src && git -c index.maxPathLen=2147483648 status; echo rc=$?');
    assert.match(range.stdout, /^rc=[1-9]\d*\n$/, `${user}: ${range.stdout}${range.stderr}`);
    assert.match(range.stderr, /value for 'index\.maxpathlen' exceeds maximum of 2147483647/, `${user}: ${range.stderr}`);

    const ok = await sh(
      [
        'cd ~/pathlen && git -c protocol.file.allow=always clone -q --recurse-submodules sup c3',
        `cat c3/sub/${NAME} c3/sub/.git`,
        'git -C c3 status --short',
        'git -C c3/sub fsck --strict --no-progress 2>&1',
      ].join(' && '),
    );
    assert.equal(ok.status, 0, `${user}: a recursive clone with the default limit: ${ok.stdout}${ok.stderr}`);
    assert.equal(ok.stdout, 'long\ngitdir: ../.git/modules/sub\n', `${user}: ${JSON.stringify(ok.stdout)}`);
  }
  console.log('git pathlen: as root and fay, add, clone and a recursive clone refuse a path over index.maxPathLen and write nothing; with the default limit a recursive clone is complete and clean');
}
