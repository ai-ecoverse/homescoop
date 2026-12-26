export default async function timezone(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'quinn' });
  const env = { GIT_AUTHOR_NAME: 'Z', GIT_AUTHOR_EMAIL: 'z@x', GIT_COMMITTER_NAME: 'Z', GIT_COMMITTER_EMAIL: 'z@x' };
  for (const user of ['root', 'quinn']) {
    const sh = async (cmd, want, what) => {
      const r = await run(['bash', '-c', cmd], { cwd: '/tmp', env, ...(user !== 'root' && { user }) });
      assert.equal(r.status, 0, `${user}: ${what}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, want, `${user}: ${what}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
    };
    await sh('mkdir ~/z && cd ~/z && git init -q -b main . && for z in Asia/Tokyo America/Phoenix Asia/Kolkata UTC; do TZ=$z git commit -q --allow-empty -m $z; done; git log --format="%s %ad" --date=format:%z', 'UTC +0000\nAsia/Kolkata +0530\nAmerica/Phoenix -0700\nAsia/Tokyo +0900\n', 'a commit has the offset of TZ');
    await sh('cd ~/z && git commit -q --allow-empty -m now && test "$(git log -1 --format=%ad --date=format:%z)" = "$(date +%z)" && echo same', 'same\n', "a commit has the offset date prints when nobody set TZ");
    await sh('cd ~/z && GIT_AUTHOR_DATE="2026-07-01T12:00:00Z" git commit -q --allow-empty -m july && for z in Europe/Berlin America/New_York; do TZ=$z git log -1 --format=%ad --date=local; done', 'Wed Jul 1 14:00:00 2026\nWed Jul 1 08:00:00 2026\n', '--date=local shows the time in TZ, with summer time');
    await sh('cd ~/z && TZ=Europe/Berlin GIT_AUTHOR_DATE="2026-01-15 09:30" git commit -q --allow-empty -m winter && TZ=Europe/Berlin GIT_AUTHOR_DATE="2026-07-15 09:30" git commit -q --allow-empty -m summer && git log -2 --format=%aI', '2026-07-15T09:30:00+02:00\n2026-01-15T09:30:00+01:00\n', 'a date without an offset is in TZ');
    await sh('cd ~/z && TZ=Europe/Berlin GIT_AUTHOR_DATE="2026-03-29 02:30" git commit -q --allow-empty -m gap && TZ=America/New_York GIT_AUTHOR_DATE="2026-03-08 02:30" git commit -q --allow-empty -m gap && git log -2 --format=%aI', '2026-03-08T02:30:00-05:00\\n2026-03-29T02:30:00+01:00\\n', 'a time in the hour that spring skips has the offset of winter');
    await sh('cd ~/z && [ ! -e /etc/localtime ] && for z in unset empty; do if [ $z = unset ]; then unset TZ; else export TZ=; fi; for d in 2026-01-15 2026-07-15; do GIT_AUTHOR_DATE="$d 09:30" git commit -q --allow-empty -m $z 2>&1 && git log -1 --format=%aI 2>&1; done; done', '2026-01-15T09:30:00Z\n2026-07-15T09:30:00Z\n2026-01-15T09:30:00Z\n2026-07-15T09:30:00Z\n', 'without TZ and /etc/localtime git uses UTC and says nothing');
  }
  console.log('git timezone: as root and quinn, commits, --date=local and dates without an offset follow TZ, summer time included; without TZ and /etc/localtime they are in UTC');
}
