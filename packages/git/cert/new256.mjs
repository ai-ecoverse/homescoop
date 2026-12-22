export default async function new256(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'lee' });
  const IMAPD = `#!/bin/bash
printf '* PREAUTH ready\\r\\n'
while IFS= read -r line; do
  line=\${line%$'\\r'}
  tag=\${line%% *} cmd=\${line#* }
  case $cmd in
    CAPABILITY) printf '* CAPABILITY IMAP4rev1\\r\\n' ;;
    APPEND*) echo "$cmd" > ~/n/imap.log; n=\${cmd##*\\{} n=\${n%\\}}; printf '+ go\\r\\n'; while ((n > 0)) && IFS= read -r mail; do ((n -= \${#mail} + 1)); [[ $mail == Subject:* ]] && echo "\${mail%$'\\r'}" >> ~/n/imap.log; done; read -r _ ;;
    LOGOUT) printf '* BYE\\r\\n%s OK\\r\\n' "$tag"; exit ;;
  esac
  printf '%s OK\\r\\n' "$tag"
done
`;
  const env = { GIT_AUTHOR_NAME: 'N', GIT_AUTHOR_EMAIL: 'n@x', GIT_COMMITTER_NAME: 'N', GIT_COMMITTER_EMAIL: 'n@x' };
  for (const user of ['root', 'lee']) {
    const sh = (cmd, stdin) => run(['bash', '-c', cmd], { cwd: '/tmp', env, stdin, ...(user !== 'root' && { user }) });
    const ok = async (what, cmd, want, stdin) => {
      const r = await sh(cmd, stdin);
      assert.equal(r.status, 0, `${user}: ${what}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, want, `${user}: ${what}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
    };
    await ok('git -h of a command exits 0', 'mkdir ~/n && cd ~/n && git init -q -b main r && cd r && for i in 1 2 3; do echo $i > f$i && git add f$i && git commit -qm c$i; done; git status -h > h; echo rc=$?; head -n 1 h; rm h', 'rc=0\nusage: git status [<options>] [--] [<pathspec>...]\n');
    await ok('git refs create, update, rename and delete', 'cd ~/n/r && git refs create refs/heads/x HEAD~1 && git log -1 --format=%s x && git refs update refs/heads/x HEAD && git log -1 --format=%s x && git refs rename refs/heads/x refs/heads/y && git refs delete refs/heads/y && git for-each-ref --format="%(refname)"', 'c2\nc3\nrefs/heads/main\n');
    await ok('git history drop', 'cd ~/n/r && git checkout -q -b h && git history drop --update-refs=head HEAD~1 > /dev/null && git log --format=%s && git ls-files && git checkout -q main && git branch -q -D h', 'c3\nc1\nf1\nf3\n');
    await ok('git add --resolved', 'cd ~/n/r && git checkout -q -b p && echo p > f1 && git commit -qam p && git checkout -q main && echo q > f1 && git commit -qam q && ! git merge -q p > /dev/null 2>&1 && ! git add --resolved 2> /dev/null && echo both > f1 && echo later > f2 && git add --resolved && git diff --cached --name-only && git diff --name-only && git commit -qm merged && git checkout -q -- f2', 'f1\nf2\n');
    await ok('git branch --delete-merged', 'cd ~/n && git clone -q r t && cd t && git checkout -q -b done origin/main && git checkout -q main && git branch --delete-merged origin > /dev/null && git branch --format="%(refname:short)"', 'main\n');
    await ok('git cat-file remote-object-info asks the remote for a size', 'cd ~/n && git -C r config transfer.advertiseObjectInfo true && cd t && printf "remote-object-info file://$HOME/n/r %s\\n" "$(git rev-parse HEAD:f1)" | git cat-file --batch-command="%(objectsize)"', '5\n');
    await ok('an IMAP server for imap.tunnel', 'cat > ~/n/imapd && chmod +x ~/n/imapd', '', IMAPD);
    await ok('git imap-send --draft', 'cd ~/n && git -c imap.tunnel="$HOME/n/imapd" imap-send -q --draft -f Drafts > /dev/null 2>&1; echo rc=$?; cat imap.log', 'rc=0\nAPPEND "Drafts" (\\Draft) {74}\nSubject: m\n', 'From 1 Mon Sep 17 00:00:00 2001\nFrom: N <n@x>\nDate: Tue, 22 Dec 2026 10:00:00 +0000\nSubject: m\n\nbody\n');
  }
  console.log('git new256: as root and lee, -h exits 0, git refs create/update/rename/delete, history drop, add --resolved, branch --delete-merged, cat-file remote-object-info and imap-send --draft work');
}
