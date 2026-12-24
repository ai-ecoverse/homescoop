import { accounts, shell } from './lib/versions.mjs';

const RUNS = 24;
const TEXT = 'many at once';
const gpg = 'gpg --batch --yes --no-tty --trust-model always --pinentry-mode loopback --passphrase pw';
const COMPLAINS = /Fatal|can't (?:read|lock|stat|write)|invalid size/;
const HOLD = `f = File.open(ARGV[0], File::RDWR | File::CREAT, 0600)
f.fcntl(14, [1, 0, 0, 0, 0].pack("s s x4 q q l x4"))
File.write(ARGV[1], "")
sleep`;

export default async function randomSeed(ctx) {
  const { assert } = ctx;
  for (const user of await accounts(ctx, 'seed')) {
    const home = `${user.home}/seed`;
    const { sh, ok } = shell(ctx, user, home);
    const wide = `${user.name}: ${RUNS} gpg at once`;
    const runs = (command) => `for n in {1..${RUNS}}; do (${command}; echo "$n=$?") & done; wait`;
    const allEnd = (r, what) => {
      for (let n = 1; n <= RUNS; n++) assert.match(r.stdout, new RegExp(`^${n}=0$`, 'm'), `${what}: run ${n} ends well:\n${r.stdout}${r.stderr}`);
      assert.doesNotMatch(r.stderr, COMPLAINS, what);
    };
    await ok(`mkdir -m 700 ${home} ~/s; printf '%s' "${TEXT}" > ~/s/t; ${gpg} --quick-gen-key "Seed <seed@example.org>" default default never 2>/dev/null; ${gpg} -o ~/s/first -c ~/s/t`);
    assert.equal(await ok(`stat -c '%s %a' ${home}/random_seed`), '600 600\n');

    const locked = await sh([
      `ruby -e '${HOLD}' ${home}/random_seed ~/s/held & holder=$!`,
      'for i in {1..100}; do [ -e ~/s/held ] && break; sleep 0.1; done',
      `(${gpg} -o ~/s/after -c ~/s/t; echo "gpg=$?") & sleep 2`,
      '[ -e ~/s/after ] && echo early || echo waits',
      'kill -9 $holder; wait $holder 2>/dev/null; wait',
    ].join('\n'));
    assert.equal(locked.stdout, 'waits\ngpg=0\n', `${user.name}: gpg waits for a lock on the seed file, and goes on when the process that holds it is killed: ${locked.stderr}`);

    for (let round = 1; round <= 3; round++) {
      const what = `${wide}, round ${round}`;
      if (round === 3) await ok(`rm ${home}/random_seed`);
      allEnd(await sh(runs(`if [ $((n % 2)) = 0 ]; then ${gpg} -u seed@example.org -r seed@example.org -o ~/s/$n -se ~/s/t; else ${gpg} -o ~/s/$n -c ~/s/t; fi`)), `${what}, sign or encrypt`);
      const texts = await sh(runs(`[ "$(${gpg} -o - -d ~/s/$n 2>/dev/null)" = "${TEXT}" ]`));
      allEnd(texts, `${what}, decrypt`);
      assert.equal(await ok(`stat -c %s ${home}/random_seed`), '600\n', `${what}: the seed file is complete`);
    }

    const killed = await sh(`pids=; for n in {1..${RUNS}}; do ${gpg} -o ~/s/k$n -c ~/s/t 2>/dev/null & pids="$pids $!"; done; i=0; for p in $pids; do i=$((i + 1)); [ $((i % 2)) = 0 ] && { sleep 0.05; kill -9 $p 2>/dev/null; }; done; i=0; for p in $pids; do i=$((i + 1)); wait $p 2>/dev/null; r=$?; [ $((i % 2)) = 1 ] && echo "$i=$r"; done; true`);
    assert.equal(killed.stdout, Array.from({ length: RUNS / 2 }, (_, i) => `${2 * i + 1}=0\n`).join(''), `${user.name}: of ${RUNS} gpg at once, those that aren't killed end well: ${killed.stderr}`);
    const next = await sh(`${gpg} -o ~/s/next -c ~/s/t && ${gpg} -o - -d ~/s/next`);
    assert.deepEqual([next.status, next.stdout], [0, TEXT], `${user.name}: and the next one works: ${next.stderr}`);

    if (user.name !== 'root') {
      await ok(`chmod 400 ${home}/random_seed; chmod 500 ${home}`);
      const readOnly = await sh(`${gpg} -o ~/s/ro -c ~/s/t && ${gpg} -o - -d ~/s/ro`);
      assert.deepEqual([readOnly.status, readOnly.stdout], [0, TEXT], `${user.name}: in a read-only homedir gpg works without writing the seed file: ${readOnly.stderr}`);
      assert.match(readOnly.stderr, /can't create `[^']*random_seed': Permission denied/);
      await ok(`chmod 000 ${home}/random_seed`);
      const unreadable = await sh(`${gpg} -o ~/s/none -c ~/s/t && ${gpg} -o - -d ~/s/none`);
      assert.deepEqual([unreadable.status, unreadable.stdout], [0, TEXT], `${user.name}: and without reading it: ${unreadable.stderr}`);
      assert.match(unreadable.stderr, /can't open `[^']*random_seed': Permission denied/);
      await ok(`chmod 700 ${home}`);
    }
    await ok(`gpgconf --kill gpg-agent; rm -rf ${home} ~/s`);
  }
  console.log(`random-seed: as root and as a user, ${RUNS} gpg at once in one homedir all end well, and gpg waits for the lock on random_seed and goes on when its holder is killed`);
}
