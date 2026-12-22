import { secretKey } from './lib/keys.mjs';
import { accounts, AGENT_VERSION, secrets, shell, versions } from './lib/versions.mjs';

const TEXT = 'an old message';
const gpg = (pw = '') => `gpg --batch --yes --no-tty --trust-model always --pinentry-mode loopback --passphrase "${pw}"`;
const LIST = 'gpg --batch --with-colons --with-keygrip -K 2>/dev/null';
const SIGN = '-u primes@example.org -o ~/p/t.sig -b ~/p/t';

export default async function primes(ctx) {
  const { assert } = ctx;
  const v = await versions(ctx);
  try {
    const [, user] = await accounts(ctx, 'primes');
    const at = (name) => shell(ctx, user, `${user.home}/p/${name}`);
    const [used, unused, restored, back, running] = ['used', 'unused', 'restored', 'back', 'running'].map(at);
    const stop = 'gpgconf --kill gpg-agent';

    await v.old();
    await used.ok(`mkdir -m 700 ~/p; mkdir -m 700 ~/p/used ~/p/unused ~/p/restored ~/p/back ~/p/running; printf '%s' "${TEXT}" > ~/p/t`);
    await ctx.write(`${user.home}/p/primes.key`, secretKey('primes <primes@example.org>', { largerPrimeFirst: true }));
    await used.ok(`${gpg()} --import ~/p/primes.key 2>/dev/null && ${gpg()} --quick-gen-key "after <after@example.org>" nistp384 sign,cert never 2>/dev/null && ${gpg()} -o ~/p/backup.gpg --export-secret-keys && ${gpg()} -r primes@example.org -o ~/p/t.gpg -e ~/p/t`);
    const both = secrets(await used.ok(LIST));
    assert.deepEqual([...both.values()], [true, true]);
    await used.ok(`printf 'pw\\npw\\n' | gpg --no-tty --pinentry-mode loopback --command-fd 0 --passwd primes@example.org >/dev/null 2>&1; ${stop}; ${gpg('pw')} -o ~/p/protected.gpg --export-secret-keys primes@example.org && ${stop}`);
    await unused.ok(`gpg --batch --import ~/p/protected.gpg 2>/dev/null && ${stop}`);
    const stored = await unused.ok('sha256sum ~/p/unused/private-keys-v1.d/*.key');

    await v.now();
    assert.equal(await used.ok(`${gpg('pw')} -o - -d ~/p/t.gpg 2>/dev/null`), TEXT, `${v.upstream} decrypts with an RSA key whose larger prime comes first, once 2.4.9-18 has used it`);
    await used.ok(`${gpg('pw')} ${SIGN} && gpg --batch --verify ~/p/t.sig ~/p/t 2>/dev/null; ${stop}`);
    const late = await unused.sh(`${gpg('pw')} ${SIGN}`);
    assert.deepEqual([late.status, /signing failed: Bad secret key/.test(late.stderr)], [2, true], `upstream's ${v.upstream} can't use such a key that 2.4.9-18 imported but never used: ${late.stderr}`);
    assert.deepEqual([[...secrets(await unused.ok(LIST)).values()], await unused.ok(`${stop}; sha256sum ~/p/unused/private-keys-v1.d/*.key`)], [[true], stored], 'that key is still there and unchanged');
    const partly = await restored.sh(`${gpg()} --import ~/p/backup.gpg`);
    assert.deepEqual([partly.status, /import from .* failed: Bad secret key/.test(partly.stderr)], [2, true], `upstream's ${v.upstream} stops importing at such a key: ${partly.stderr}`);
    assert.equal(secrets(await restored.ok(LIST)).size, 0, 'neither that key nor the one after it in the backup is imported');
    await restored.ok(stop);
    await running.ok('gpg-connect-agent /bye');

    await v.old();
    assert.equal(await running.ok(AGENT_VERSION), `D ${v.upstream}\nOK\n`, `the ${v.upstream} agent is still running`);
    await running.ok(`${gpg()} --import ~/p/primes.key 2>/dev/null`);
    const served = await running.sh(`${gpg()} ${SIGN}`);
    assert.deepEqual([served.status, /signing failed: Bad secret key/.test(served.stderr)], [2, true], `back on 2.4.9-18, such a key doesn't work while the ${v.upstream} agent is running: ${served.stderr}`);
    await running.ok(`${stop}; ${gpg()} ${SIGN} && gpg --batch --verify ~/p/t.sig ~/p/t 2>/dev/null; ${stop}`);
    await unused.ok(`${gpg('pw')} ${SIGN} && ${stop}`);
    await back.ok(`${gpg()} --import ~/p/backup.gpg 2>/dev/null && ${gpg()} ${SIGN} && ${stop}`);
    assert.deepEqual(secrets(await back.ok(LIST)), both, '2.4.9-18 restores the whole backup');

    await v.now();
    await unused.ok(`${gpg('pw')} ${SIGN} && gpg --batch --verify ~/p/t.sig ~/p/t 2>/dev/null; ${stop}`);
    await back.ok(`${gpg()} ${SIGN} && gpg --batch --verify ~/p/t.sig ~/p/t 2>/dev/null; ${stop}`);
    assert.deepEqual(secrets(await back.ok(LIST)), both, `${v.upstream} has every key 2.4.9-18 restored`);
    await back.ok(`${stop}; rm -rf ~/p`);
  } finally {
    await v.now();
  }
  console.log(`primes: ${v.upstream} uses an RSA key whose larger prime comes first once 2.4.9-18 has imported and used it, and doesn't import one itself, as upstream`);
}
