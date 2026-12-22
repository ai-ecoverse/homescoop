import { accounts, shell } from './lib/versions.mjs';

const gpg = 'gpg --batch --yes --no-tty --pinentry-mode loopback --passphrase ""';
const fprOf = (colons) => /^fpr:{9}([0-9A-F]+):/m.exec(colons)?.[1];

export default async function fixes(ctx) {
  const { assert } = ctx;
  const [, user] = await accounts(ctx, 'fixes');
  const { sh, ok } = shell(ctx, user, `${user.home}/fx`);
  await ok(`mkdir -m 700 ~/fx ~/f; ${gpg} --quick-gen-key "Main <main@example.org>" nistp384 sign,cert never 2>/dev/null; echo text > ~/f/t`);

  for (const note of ['1', '12', '123']) {
    const armored = await ok(`${gpg} --armor -N n@example.org=${note} -o - -b ~/f/t`);
    await ctx.write(`${user.home}/f/bare.asc`, armored.split('\n').filter((l) => !l.startsWith('=')).join('\n'));
    const r = await sh('gpg --batch --verify ~/f/bare.asc ~/f/t');
    assert.match(r.stderr, /Good signature from "Main/);
    assert.equal(r.status, 0, `a good armored signature without a checksum line exits 0 (T7071; note ${note}): ${r.stderr}`);
  }

  await ok(`${gpg} --quick-gen-key "Revoker <revoker@example.org>" nistp384 cert never 2>/dev/null`);
  const revoker = fprOf(await ok('gpg --batch --with-colons -k revoker@example.org'));
  await ok(`${gpg} --add-desig-revoker ${revoker} --quick-gen-key "Owner <owner@example.org>" nistp384 sign,cert never 2>/dev/null`);
  await ok(`printf 'y\\n1\\n\\ny\\n' | gpg --no-tty --yes --pinentry-mode loopback --passphrase "" --command-fd 0 --armor -o ~/f/owner.rev --desig-revoke owner@example.org >/dev/null 2>&1; gpg --batch --import ~/f/owner.rev 2>/dev/null`);
  assert.match(await ok('gpg --batch --with-colons -k owner@example.org'), /^pub:r:/m, 'a key that its designated revoker, whose key only certifies, has revoked is listed as revoked (T8196)');

  await ok(`printf '%%no-protection\\nKey-Type: ecdsa\\nKey-Curve: nistp384\\nName-Real: One\\nKeyserver: hkps://keys.example.org\\n%%commit\\n%%no-protection\\nKey-Type: ecdsa\\nKey-Curve: nistp384\\nName-Real: Two\\n%%commit\\n' > ~/f/batch; gpg --batch --generate-key ~/f/batch 2>/dev/null`);
  const server = async (name) => /preferred keyserver/.test(await ok(`gpg --batch --export ${name} | gpg --batch --list-packets 2>/dev/null`));
  assert.deepEqual([await server('One'), await server('Two')], [true, false], 'in one batch, only the key with a Keyserver line gets it (T8277)');

  await ok(`${gpg} -u main@example.org -o ~/f/t.sig -b ~/f/t`);
  const signed = await sh('gpg --batch --status-fd 1 --verify ~/f/t.sig ~/f/t');
  assert.deepEqual([signed.status, /^\[GNUPG:\] GOODSIG /m.test(signed.stdout)], [0, true], signed.stderr);
  assert.match(await ok('gpg --batch --list-packets ~/f/t.sig'), /notation: manu=2,2\.\d+\+1\.\d+,0,0\)/, 'a signature carries the manu note, with no CPU or operating system');
  await ok(`${gpg} --compatibility-flags no-manu -u main@example.org -o ~/f/t.sig -b ~/f/t`);
  assert.doesNotMatch(await ok('gpg --batch --list-packets ~/f/t.sig'), /manu=/, 'compatibility-flags no-manu turns it off');
  await ok('echo "compatibility-flags no-manu" > ~/fx/gpg.conf');
  await ok(`${gpg} -u main@example.org -o ~/f/t.sig -b ~/f/t`);
  assert.doesNotMatch(await ok('gpg --batch --list-packets ~/f/t.sig'), /manu=/, 'also in gpg.conf');

  await ok(`echo "default-cache-ttl 2" > ~/fx/gpg-agent.conf; gpgconf --kill gpg-agent; sleep 0.3; gpg --batch --yes --pinentry-mode loopback --passphrase pw --quick-gen-key "Timed <timed@example.org>" nistp384 sign never 2>/dev/null`);
  const held = 'gpg --batch --yes --pinentry-mode error -u timed@example.org -o ~/f/s -b ~/f/t';
  await ok(`gpg --batch --yes --pinentry-mode loopback --passphrase pw -u timed@example.org -o ~/f/s -b ~/f/t && ${held}`);
  assert.equal((await sh(`sleep 4; ${held}`)).status, 2, 'the agent forgets a passphrase after default-cache-ttl');
  await ok('gpgconf --kill gpg-agent; cd; rm -rf fx f');
  console.log('fixes: T7071, T8196 and T8277 hold; the manu note is there and can be turned off; a cached passphrase expires');
}
