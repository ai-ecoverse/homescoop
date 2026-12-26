async function responder(req) {
  const u = new URL(req.url);
  window.retryLog ??= [];
  if (u.pathname !== '/r.git/info/refs') return { status: 404, statusText: 'Not Found', headers: [['content-type', 'text/plain']], body: 'nope\n' };
  window.retryLog.push(req.method);
  if (window.retryLog.length % 2 === 1) return { status: 503, statusText: 'Service Unavailable', headers: [['content-type', 'text/plain'], ['retry-after', '1']], body: 'later\n' };
  const pkt = (s) => (s.length + 4).toString(16).padStart(4, '0') + s;
  const sha = '0123456789abcdef0123456789abcdef01234567';
  return {
    headers: [['content-type', 'application/x-git-upload-pack-advertisement'], ['cache-control', 'no-cache']],
    body: `${pkt('# service=git-upload-pack\n')}0000${pkt(`${sha} refs/heads/main\0agent=git/fake\n`)}0000`,
  };
}

export default async function new298(ctx) {
  const { run, assert, addUser, serve } = ctx;
  await serve(responder);
  await addUser({ name: 'pat' });
  const env = { GIT_AUTHOR_NAME: 'N', GIT_AUTHOR_EMAIL: 'n@x', GIT_COMMITTER_NAME: 'N', GIT_COMMITTER_EMAIL: 'n@x', GIT_TERMINAL_PROMPT: '0' };
  for (const user of ['root', 'pat']) {
    const sh = (cmd) => run(['bash', '-c', cmd], { cwd: '/tmp', env, ...(user !== 'root' && { user }) });
    const ok = async (what, cmd, want) => {
      const r = await sh(cmd);
      assert.equal(r.status, 0, `${user}: ${what}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, want, `${user}: ${what}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
      return r;
    };
    await ok('git var takes several names', 'mkdir ~/v && cd ~/v && git init -q -b main r && cd r && for i in 1 2 3 4; do echo $i > f$i && git add f$i && git commit -qm c$i; done; git var GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMENT_STRING && test "$(git var GIT_HOSTNAME)" = "$(uname -n)" && git var GIT_AUTHOR_IDENT | sed "s/ [0-9]* [+-][0-9]*$//"', 'GIT_AUTHOR_NAME=N\nGIT_AUTHOR_EMAIL=n@x\nGIT_COMMENT_STRING=#\nN <n@x>\n');
    await ok('git history squash', 'cd ~/v/r && git checkout -q -b s && git history squash --no-edit --update-refs=head HEAD~3..HEAD~1 > /dev/null && git log --format=%s && git show --name-only --format= HEAD~1 && git status --short && git fsck --strict --no-progress && git checkout -q main', 'c4\nc2\nc1\nf2\nf3\n');
    await ok('git init takes the old and the new name of the ref storage option', 'cd ~/v && git init -q --ref-storage-format=reftable a && git init -q --ref-format=reftable b && GIT_DEFAULT_REF_FORMAT=reftable git init -q c && GIT_DEFAULT_REF_STORAGE_FORMAT=reftable git init -q d && git init -q e && for i in a b c d e; do git -C $i rev-parse --show-ref-format; done', 'reftable\nreftable\nreftable\nreftable\nfiles\n');
    await ok('git blame reads .git-blame-ignore-revs', 'cd ~/v && git init -q -b main bl && cd bl && printf "a\\nb\\n" > t && git add t && git commit -qm one && printf " a\\n b\\n" > t && git commit -qam indent && git rev-parse HEAD > .git-blame-ignore-revs && git blame -s t | cut -c2-8 | sort -u > got && git rev-parse HEAD~1 | cut -c1-7 | diff - got && git -c blame.ignoreRevsFile= blame -s t | cut -c1-7 | sort -u > got && git rev-parse HEAD | cut -c1-7 | diff - got', '');
    await ok('includeIf by hostname', 'cd ~/v/r && printf "[x]\\n\\ty = here\\n" > .git/inc && git config "includeIf.hostname:$(uname -n).path" inc && git config "includeIf.hostname:elsewhere.path" nowhere && git config x.y', 'here\n');
    await ok('git ls-remote --show-object-format of an empty SHA-256 repository', 'cd ~/v && git init -q --bare --object-format=sha256 e.git && git ls-remote --show-object-format "file://$PWD/e.git"', 'object-format: sha256\n');
    await ok('a server that is busy once', 'cd ~/v && git -c http.maxRetries=2 -c http.retryStatusCodes=503 ls-remote https://cert.test/r.git 2> err && cat err', '0123456789abcdef0123456789abcdef01234567\trefs/heads/main\nwarning: HTTP 503, waiting 1 seconds before retry\n');
    const once = await sh('git ls-remote https://cert.test/r.git');
    assert.equal(once.status, 128, `${user}: no retry unless http.maxRetries is set: ${once.stdout}${once.stderr}`);
    assert.match(once.stderr, /returned error: 503/, `${user}: ${once.stderr}`);
    await sh('git ls-remote https://cert.test/r.git');
    await ok('git reflog expire', 'cd ~/v && git init -q -b main rl && cd rl && now=$(date +%s) && at() { export GIT_COMMITTER_DATE="$((now - $1 * 86400)) +0000"; } && at 100 && git commit -q --allow-empty -m d100 && at 60 && git commit -q --allow-empty -m d60 && at 59 && git commit -q --allow-empty -m gone && at 58 && git reset -q --hard HEAD~1 && at 10 && git commit -q --allow-empty -m d10 && git reflog expire --all && git reflog --format=%gs main', 'commit: d10\ncommit: d60\n');
    await ok('hook.<event>.enabled turns off the script in .git/hooks', 'cd ~/v/r && printf "#!/bin/sh\\nexit 1\\n" > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit && ! git commit -q --allow-empty -m no && git -c hook.pre-commit.enabled=false commit -q --allow-empty -m yes && git log -1 --format=%s', 'yes\n');
    const ro = await sh('cd ~/v && git init -q ro && chmod 444 ro/.git/config && git -C ro config user.name x; echo rc=$?; git -C ro config --get user.name');
    if (user === 'root') assert.equal(ro.stdout, 'rc=0\nx\n', `root writes a read-only configuration file: ${ro.stdout}${ro.stderr}`);
    else {
      assert.equal(ro.stdout, 'rc=4\n', `${user}: a read-only configuration file stays as it is: ${ro.stdout}${ro.stderr}`);
      assert.match(ro.stderr, /config unwritable: Permission denied/, `${user}: ${ro.stderr}`);
    }
  }
  console.log('git new298: as root and pat, git var with several names, history squash, both names of the ref storage option, .git-blame-ignore-revs, includeIf hostname, ls-remote --show-object-format, http.retryStatusCodes, hook.<event>.enabled, git reflog expire, and a read-only configuration file');
}
