export default async function workflow(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'jo' });
  const SSH = '#!/bin/sh\nprintf "%s\\n" "$@" > ~/wf/ssh.log\nfor last; do :; done\nexec sh -c "$last"\n';
  const REJECT = '#!/bin/sh\nwhile read -r old new ref; do case $ref in refs/heads/closed) echo "closed is closed"; exit 1;; esac; done\n';
  const env = { GIT_AUTHOR_NAME: 'W', GIT_AUTHOR_EMAIL: 'w@x', GIT_COMMITTER_NAME: 'W', GIT_COMMITTER_EMAIL: 'w@x' };
  for (const user of ['root', 'jo']) {
    const sh = (cmd, stdin) => run(['bash', '-c', cmd], { cwd: '/tmp', env, stdin, ...(user !== 'root' && { user }) });
    const ok = async (what, cmd, want, stdin) => {
      const r = await sh(cmd, stdin);
      assert.equal(r.status, 0, `${user}: ${what}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, want, `${user}: ${what}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
      return r;
    };
    await ok('a repository with three commits', 'mkdir ~/wf && cd ~/wf && git init -q -b main src && cd src && for i in 1 2 3; do echo $i > f$i && git add f$i && git commit -qm c$i; done && git clone -q --bare . ../srv.git && git -C ../srv.git rev-list --count HEAD', '3\n');

    await ok('clone over file://, whole and shallow', 'cd ~/wf && git clone -q "file://$HOME/wf/srv.git" whole && git clone -q --depth 1 "file://$HOME/wf/srv.git" shallow && git -C whole rev-list --count HEAD && git -C shallow rev-list --count HEAD && git -C whole fsck --strict --no-progress && cat whole/f3', '3\n1\n3\n');

    await ok('an executable for GIT_SSH', 'cat > ~/wf/ssh && chmod +x ~/wf/ssh', '', SSH);
    await ok('clone, push and fetch over the ssh transport', 'cd ~/wf && export GIT_SSH=~/wf/ssh GIT_SSH_VARIANT=ssh && git clone -q "git.test:$HOME/wf/srv.git" s1 && git clone -q "git.test:$HOME/wf/srv.git" s2 && cd s1 && echo 4 > f4 && git add f4 && git commit -qm c4 && git push -q origin main && cd ../s2 && git pull -q --ff-only && git log -1 --format=%s && tail -n 2 ../ssh.log', `c4\ngit.test\ngit-upload-pack '${user === 'root' ? '/root' : '/home/jo'}/wf/srv.git'\n`);

    await ok('a pre-receive hook', 'cat > ~/wf/srv.git/hooks/pre-receive && chmod +x ~/wf/srv.git/hooks/pre-receive', '', REJECT);
    const closed = await sh('cd ~/wf/whole && git push origin main:closed; echo rc=$?; git ls-remote origin closed');
    assert.equal(closed.stdout, 'rc=1\n', `${user}: a push the hook refuses: ${closed.stdout}${closed.stderr}`);
    assert.match(closed.stderr, /^remote: closed is closed/m, `${user}: ${closed.stderr}`);
    assert.match(closed.stderr, /pre-receive hook declined/, `${user}: ${closed.stderr}`);

    await ok('commit hooks', 'cd ~/wf/src && printf \'#!/bin/sh\\n! git diff --cached --name-only | sed -n /bad/p | read -r _\\n\' > .git/hooks/pre-commit && printf \'#!/bin/sh\\nsed "s/^/[t] /" "$1" > "$1.n" && mv "$1.n" "$1"\\n\' > .git/hooks/commit-msg && printf \'#!/bin/sh\\ngit log -1 --format=%%s > ../post\\n\' > .git/hooks/post-commit && chmod +x .git/hooks/pre-commit .git/hooks/commit-msg .git/hooks/post-commit && echo b > bad && git add bad && ! git commit -qm no && git rm -qf --cached bad && echo g > good && git add good && git commit -qm yes && cat ../post && rm .git/hooks/pre-commit .git/hooks/commit-msg .git/hooks/post-commit', '[t] yes\n');

    await ok('git gc packs every object and loses none', 'cd ~/wf/src && git gc -q --prune=now && git count-objects -v | sed -n "s/^count: //p;s/^packs: //p" && git fsck --strict --no-progress && git rev-list --count HEAD && git gc -q --auto && git maintenance run --quiet && git log -1 --format=%s', '0\n1\n4\n[t] yes\n');

    await ok('nested submodules: a recursive clone, foreach and update', 'cd ~/wf && export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=protocol.file.allow GIT_CONFIG_VALUE_0=always && git init -q -b main mid && cd mid && git submodule add -q ~/wf/srv.git in && git commit -qm mid && cd .. && git init -q -b main top && cd top && git submodule add -q ~/wf/mid mid && git commit -qm top && cd .. && git clone -q --recurse-submodules top deep && cd deep && cat mid/in/f1 && git submodule foreach -q --recursive "echo \\$name" && rm mid/in/f1 && git submodule update -q --init --recursive --force && cat mid/in/f1 && git status --short', '1\nmid\nin\n1\n');

    await ok('a rebase and a merge with a conflict', 'cd ~/wf/src && git checkout -q -b a HEAD~1 && echo a > c && git add c && git commit -qm a && git checkout -q -b b HEAD~1 && echo b > c && git add c && git commit -qm b && git rebase -q main && git log --format=%s -2 && ! git merge -q a > /dev/null 2>&1 && git diff --name-only --diff-filter=U && git merge --abort && git checkout -q main', 'b\n[t] yes\nc\n');
  }
  console.log('git workflow: as root and jo, clone (file, shallow, ssh transport), push, fetch, hooks on both sides, gc and maintenance, nested submodules, rebase and a conflicting merge');
}
