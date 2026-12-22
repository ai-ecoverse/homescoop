import { secretKey } from './lib/keys.mjs';
import { accounts, AGENT_VERSION, generateOld, secrets, shell, versions } from './lib/versions.mjs';

const CURVES = [
  ['ed25519', 'cv25519'],
  ['ed448', 'cv448'],
  ...['nistp256', 'nistp384', 'nistp521', 'brainpoolP256r1', 'brainpoolP384r1', 'brainpoolP512r1'].map((c) => [c, c]),
];
const CIPHERS = ['3DES', 'CAST5', 'IDEA', 'BLOWFISH', 'TWOFISH', 'AES', 'CAMELLIA128'];
const CV448 = [2, 3].map((first) => [`cv448-0${first}`, first]);
const ED448 = [2, 3, 0x40];
const TEXT = 'an old message';
const LIST = 'gpg --batch --with-colons --with-keygrip -K 2>/dev/null';
const gpg = (pw) => `gpg --batch --yes --no-tty --trust-model always --pinentry-mode loopback --passphrase "${pw}"`;

export default async function legacy(ctx) {
  const { assert } = ctx;
  const v = await versions(ctx);
  try {
    const [, user] = await accounts(ctx, 'legacy');
    const home = `${user.home}/old`;
    const { sh, ok } = shell(ctx, user, home);
    const decrypts = async (file, what, pw = '', extra = '') => assert.equal(await ok(`${gpg(pw)} ${extra} -o - -d ~/m/${file} 2>/dev/null`), TEXT, what);

    await v.old();
    await ok(`mkdir -m 700 ${home} ~/m; printf '%s' "${TEXT}" > ~/m/t; printf 'line one\\nline two\\n' > ~/m/lines`);
    for (const [primary, sub] of [...CURVES, ['secp256k1', 'secp256k1']]) {
      await generateOld({ sh, ok }, `${gpg('')} --quick-gen-key "${primary} <${primary}@example.org>" ${primary} sign,cert never`, primary);
      const fpr = /^fpr:{9}([0-9A-F]+):/m.exec(await ok(`gpg --batch --with-colons -k ${primary}@example.org 2>/dev/null`))?.[1];
      await ok(`${gpg('')} --quick-add-key ${fpr} ${sub} encr never && ${gpg('')} -r ${fpr} -o ~/m/${primary}.gpg -e ~/m/t && ${gpg('')} -u ${fpr} -o ~/m/${primary}.sig -b ~/m/t`);
    }
    for (const [name, first] of CV448) {
      await ctx.write(`${user.home}/m/${name}.key`, secretKey(`${name} <${name}@example.org>`, { sub: 'cv448', first }));
      await ok(`${gpg('')} --import ~/m/${name}.key 2>/dev/null && ${gpg('')} -r ${name}@example.org -o ~/m/${name}.gpg -e ~/m/t`);
    }
    for (const c of CIPHERS) {
      const old = `--allow-old-cipher-algos --cipher-algo ${c}`;
      await ok(`${gpg('pw')} ${old} -o ~/m/c-${c}.gpg -c ~/m/t && ${gpg('')} ${old} -r nistp384@example.org -o ~/m/k-${c}.gpg -e ~/m/t && ${gpg('pw')} --rfc2440 ${old} -o ~/m/n-${c}.gpg -c ~/m/t`);
    }
    await ok(`${gpg('')} --not-dash-escaped -u nistp384@example.org -o ~/m/nde.asc --clearsign ~/m/lines && gpg --batch --verify ~/m/nde.asc 2>/dev/null && ${gpg('')} -o ~/m/backup.gpg --export-secret-keys`);
    const listed = await ok(LIST);
    const had = secrets(listed);
    assert.deepEqual([...had.values()], Array(2 * (CURVES.length + 1 + CV448.length)).fill(true));
    const files = await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`);
    const ed = shell(ctx, user, `${user.home}/ed448`);
    await ed.ok(`mkdir -m 700 ${user.home}/ed448`);
    for (const first of ED448) {
      await ctx.write(`${user.home}/m/ed448.key`, secretKey(`ed448-${first} <ed448-${first}@example.org>`, { sub: 'ed448', first }));
      await ed.ok(`${gpg('')} --import ~/m/ed448.key 2>/dev/null`);
    }
    await ed.ok('gpgconf --kill gpg-agent');

    await v.now();
    assert.equal(await ok(LIST), listed, `${v.upstream} finds every secret key 2.4.9-18 stored, also cv448 keys whose public key starts with 02 or 03 (libgcrypt from 1.12.5 looks for those under another name)`);
    assert.deepEqual([...secrets(await ed.ok(LIST)).values()], Array(2 * ED448.length).fill(true), `${v.upstream} finds ed448 keys whose public key starts with 02, 03 or 40`);
    await ed.ok('gpgconf --kill gpg-agent');
    for (const [name] of CV448) await decrypts(`${name}.gpg`, `${v.upstream} decrypts with ${name}, imported by 2.4.9-18`);
    for (const [primary, sub] of CURVES) {
      await decrypts(`${primary}.gpg`, `${v.upstream} decrypts what 2.4.9-18 encrypted to a ${sub} key`);
      await ok(`gpg --batch --verify ~/m/${primary}.sig ~/m/t 2>/dev/null && ${gpg('')} -u ${primary}@example.org -o ~/m/now.sig -b ~/m/t && gpg --batch --verify ~/m/now.sig ~/m/t 2>/dev/null && ${gpg('')} -r ${primary}@example.org -o ~/m/now.gpg -e ~/m/t`);
      await decrypts('now.gpg', `${v.upstream} encrypts to a ${sub} key`);
    }
    for (const c of CIPHERS) {
      await decrypts(`c-${c}.gpg`, `${c} with a passphrase`, 'pw');
      await decrypts(`k-${c}.gpg`, `${c} to a key`);
      const bare = await sh(`${gpg('pw')} -o /dev/null -d ~/m/n-${c}.gpg`);
      assert.equal(bare.status, 2, `${c} without integrity protection is refused, as by 2.4.9-18`);
      await decrypts(`n-${c}.gpg`, `${c} without integrity protection, with --ignore-mdc-error`, 'pw', '--ignore-mdc-error');
    }
    const koblitz = await sh(`${gpg('')} -o /dev/null -d ~/m/secp256k1.gpg`);
    assert.deepEqual([koblitz.status, /decryption failed: Unknown algorithm/.test(koblitz.stderr)], [2, true], `upstream's ${v.upstream} doesn't decrypt with a secp256k1 key: ${koblitz.stderr}`);
    const refused = await sh(`${gpg('')} -r secp256k1@example.org -o ~/m/none.gpg -e ~/m/t`);
    assert.deepEqual([refused.status, /encryption failed: Unknown algorithm/.test(refused.stderr)], [2, true], `upstream's ${v.upstream} doesn't encrypt to a secp256k1 key: ${refused.stderr}`);
    await ok(`gpg --batch --verify ~/m/secp256k1.sig ~/m/t 2>/dev/null && ${gpg('')} -u secp256k1@example.org -o ~/m/now.sig -b ~/m/t && gpg --batch --verify ~/m/now.sig ~/m/t 2>/dev/null`);
    const nde = await sh('gpg --batch --verify ~/m/nde.asc');
    assert.deepEqual([nde.status, /BAD signature/.test(nde.stderr)], [2, true], `${v.upstream} ignores the NotDashEscaped header by default, as upstream: ${nde.stderr}`);
    await ok('gpg --batch --compatibility-flags allow-not-dash-escaped --verify ~/m/nde.asc 2>/dev/null');
    const again = shell(ctx, user, `${user.home}/restored`);
    await again.ok(`mkdir -m 700 ${user.home}/restored; ${gpg('')} --import ~/m/backup.gpg 2>/dev/null`);
    assert.deepEqual(secrets(await again.ok('gpg --batch --with-colons --with-keygrip -K 2>/dev/null')), had, `${v.upstream} restores every secret key from a backup made by 2.4.9-18`);
    await again.ok('gpgconf --kill gpg-agent');

    assert.equal(await ok(LIST), listed);
    assert.equal(await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`), files, `${v.upstream} leaves the private key files as they are`);
    await v.old();
    assert.equal(await ok(AGENT_VERSION), `D ${v.upstream}\nOK\n`, `the ${v.upstream} agent is still running`);
    assert.equal(await ok(LIST), listed, '2.4.9-18 still finds every secret key');
    await decrypts('secp256k1.gpg', `back on 2.4.9-18, the secp256k1 key decrypts with the ${v.upstream} agent still running`);
    await ok('gpgconf --kill gpg-agent');
    await decrypts('secp256k1.gpg', 'and with an agent of its own');
    assert.equal(await ok(AGENT_VERSION), 'D 2.4.9\nOK\n');
    await ok('gpgconf --kill gpg-agent; cd; rm -rf old restored ed448 m');
  } finally {
    await v.now();
  }
  console.log(`legacy: ${CURVES.length} curves and ${CIPHERS.length} old ciphers from 2.4.9-18 decrypt with ${v.upstream}, every secret key is found, and a secret-key backup restores; secp256k1 only signs, as upstream, and still decrypts with 2.4.9-18`);
}
