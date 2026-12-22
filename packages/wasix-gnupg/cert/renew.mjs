import { readFileSync } from 'node:fs';
import { accounts, shell, versions } from './lib/versions.mjs';

const RUBY = '/tmp/gnupg-cert-sockets.rb';
const TEXT = 'cached';
const RESTARTED = /^gpg: gpg-agent 2\.4\.9 was older than gpg \S+ and has been restarted; passphrases have to be entered again$/gm;
const OLDER = /WARNING: server 'gpg-agent' is older than us/;
const gpg = 'gpg --batch --yes --no-tty --pinentry-mode loopback';
const ask = 'gpg-connect-agent --no-autostart "GETINFO pid" "GETINFO version" /bye';

export default async function renew(ctx) {
  const { assert } = ctx;
  const v = await versions(ctx);
  await ctx.write(RUBY, readFileSync(new URL('./lib/sockets.rb', import.meta.url), 'utf8'));
  const users = await accounts(ctx, 'renew');
  const restarts = (r) => (r.stderr.match(RESTARTED) ?? []).length;
  try {
    for (const user of users) {
      const home = `${user.home}/agent`;
      const { sh, ok } = shell(ctx, user, home);
      const agent = async () => {
        const [, pid, version] = /^D (\d+)\nOK\nD (\S+)\nOK\n/.exec(await ok(ask)) ?? [];
        assert.ok(pid, `${user.name}: a gpg-agent answers`);
        return { pid, version };
      };
      const cached = 'gpg --batch --no-tty --pinentry-mode error -o - -d ~/a/m.gpg';
      const old = async () => {
        await v.old();
        await ok(`gpgconf --kill gpg-agent; sleep 0.3; ${gpg} --passphrase pw -o - -d ~/a/m.gpg 2>/dev/null`);
        assert.equal(await ok(`${cached} 2>/dev/null`), TEXT, `${user.name}: 2.4.9-18 decrypts with the passphrase its agent holds`);
        const a = await agent();
        assert.equal(a.version, '2.4.9');
        await v.now();
        return a;
      };

      await v.old();
      await ok(`rm -rf ${home} ~/far ~/a; mkdir -m 700 ${home} ~/far ~/a; ${gpg} --passphrase pw --quick-gen-key "Renew <renew@example.org>" default default never 2>/dev/null; printf '%s' "${TEXT}" > ~/a/m; ${gpg} -r renew@example.org -o ~/a/m.gpg -e ~/a/m 2>/dev/null`);
      let before = await old();
      const first = await sh(cached);
      assert.deepEqual([first.status, restarts(first), OLDER.test(first.stderr)], [2, 1, false], `${user.name}: the updated gpg restarts the 2.4.9 agent, says so once and needs the passphrase again: ${first.stderr}`);
      let after = await agent();
      assert.equal(after.version, v.upstream);
      assert.notEqual(after.pid, before.pid);
      const typed = await sh(`${gpg} --passphrase pw -o - -d ~/a/m.gpg && ${cached}`);
      assert.deepEqual([typed.status, typed.stdout, restarts(typed)], [0, TEXT + TEXT, 0], `${user.name}: with the passphrase it decrypts, and the new agent holds it: ${typed.stderr}`);
      assert.deepEqual(await agent(), after, `${user.name}: the same agent goes on`);

      for (let round = 1; round <= 3; round++) {
        before = await old();
        const race = await sh(`rm -f ~/a/r.*; for n in 1 2 3 4; do (${gpg} --passphrase pw -o ~/a/r.$n -d ~/a/m.gpg; echo "$n=$?") & done; wait; cat ~/a/r.*`);
        for (const n of [1, 2, 3, 4]) assert.match(race.stdout, new RegExp(`^${n}=0$`, 'm'), `${user.name}, round ${round}: run ${n} of four at once decrypts:\n${race.stdout}${race.stderr}`);
        assert.ok(race.stdout.endsWith(TEXT.repeat(4)), race.stdout);
        assert.equal(restarts(race), 1, `${user.name}, round ${round}: four gpg runs at once restart the agent once:\n${race.stderr}`);
        after = await agent();
        assert.equal(after.version, v.upstream);
        assert.notEqual(after.pid, before.pid);
      }

      before = await old();
      const busy = await sh(`(echo NOP; sleep 3) | gpg-connect-agent --no-autostart >/dev/null & sleep 1; ${gpg} --passphrase pw -o - -d ~/a/m.gpg; r=$?; wait; exit $r`);
      assert.deepEqual([busy.status, busy.stdout, restarts(busy)], [0, TEXT, 1], `${user.name}: it waits until another client of the agent is done: ${busy.stderr}`);

      await v.old();
      await ok(`gpgconf --kill gpg-agent; sleep 0.3; gpg-agent --homedir ${home} --default-cache-ttl 60 --daemon; ${gpg} --passphrase pw -u renew@example.org -o ~/a/s -b ~/a/m`);
      before = await agent();
      await v.now();
      const own = await sh(`${gpg} --passphrase pw -u renew@example.org -o ~/a/s -b ~/a/m`);
      assert.deepEqual([own.status, restarts(own), OLDER.test(own.stderr)], [0, 0, true], `${user.name}: an agent started with options of the user's own stays, with upstream's warning: ${own.stderr}`);
      assert.deepEqual(await agent(), before);
      await ok('gpgconf --kill gpg-agent; sleep 0.3');

      await v.old();
      await ok(`export GNUPGHOME=~/far; ${gpg} --passphrase "" --quick-gen-key "Far <far@example.org>" nistp384 sign never 2>/dev/null; gpg --batch --export > ~/a/far.pub`);
      const far = await ok(`GNUPGHOME=~/far ${ask}`);
      await v.now();
      await ok('gpg --batch --import ~/a/far.pub 2>/dev/null');
      const forward = (mode, arg, script) => sh(`rm -f ${home}/S.gpg-agent; ruby ${RUBY} ${mode} ${home}/S.gpg-agent ${arg} & p=$!; for i in {1..100}; do [ -S ${home}/S.gpg-agent ] && break; sleep 0.1; done; sleep 0.2; ${script}; r=$?; kill $p; wait $p 2>/dev/null; rm -f ${home}/S.gpg-agent; exit $r`);
      const relayed = await forward('relay', '~/far/S.gpg-agent', `${gpg} --passphrase "" -u far@example.org -o ~/a/far.sig -b ~/a/m && gpg --batch --verify ~/a/far.sig ~/a/m`);
      assert.deepEqual([relayed.status, restarts(relayed), OLDER.test(relayed.stderr)], [0, 0, true], `${user.name}: gpg signs through a forwarded socket and leaves the agent behind it running: ${relayed.stderr}`);
      assert.equal(await ok(`GNUPGHOME=~/far ${ask}`), far, `${user.name}: that agent is still the same`);
      const logged = await forward('log', '~/a/log', `${gpg} --passphrase pw -u renew@example.org -o ~/a/s -b ~/a/m; cat ~/a/log`);
      assert.match(logged.stdout, /^GETINFO version$/m);
      assert.doesNotMatch(logged.stdout, /KILLAGENT/, `${user.name}: an older agent that isn't a local process is never asked to stop`);
      assert.equal(restarts(logged), 0);
      await ok(`GNUPGHOME=~/far gpgconf --kill gpg-agent; gpgconf --kill gpg-agent; rm -rf ${home} ~/far ~/a`);
    }
  } finally {
    await v.now();
  }
  console.log(`renew: as ${users.map((u) => u.name).join(' and ')}, gpg ${v.upstream} restarts a 2.4.9 agent once, also when four start together or another client is connected, and leaves an agent with its own options or behind a forwarded socket alone`);
}
