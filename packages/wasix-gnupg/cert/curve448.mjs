import { secretKey } from './lib/keys.mjs';
import { accounts, secrets, shell, verified, versions } from './lib/versions.mjs';

const PREVIOUS = '2.5.25-1';
const COUNT = 200;
const TEXT = 'curve 448';
const LIST = 'gpg --batch --with-colons --with-keygrip -K 2>/dev/null';
const RESTORED = [2, 3, 0x40].map((first) => ({ name: `ed448-${first}`, first }));
const X25519 = {
  grip: 'CD21175D39E6DBDDEFC1FDBBBDE55E02629E94A9',
  secret: 'Key: (private-key (ecc (curve ietf25)(q #03FB77113CB156C0DABF4EBB9BD5C8EFC5C1F1CD816F7CC2AB847ED3885BE60A#)\n (d #F8EC30C457636DE1A48E29D9AECB0B450CA6B9FBDF6D889E1CE412FC2A5CE453#)))\n',
  pub: 'xioGayxQWBsAAAAg25m7WRG+Ndxr6hmU2SWx2NZYzlMwCx4m7fKOC5HKCf20GngyNTUxOSB2NiA8djZAZXhhbXBsZS5vcmc+wrAGExsIAAAAYSIhBqb/jA4LLHWpc9sHsyXZHH1/ABDRpXuTGSxMTuET+CJsBQJrLFBYGxSAAAAAAAQADm1hbnUyLDIuNSsxLjEyLDAsMAIbAwULCQgHAgIiAgYVCgkICwICFgACHgcCF4AAAAAAZLMAzyK2pYcnHdJcv2aLiqTiReBkRrjcRAXSE2qZtOLf1Jr9XdDNZx4Nt+Fh+eEaWc6ZhTSRz+hBfrCXAPpY3qALBM4qBmssULoZAAAAIAP7dxE8sVbA2r9Ou5vVyO/FwfHNgW98wquEftOIW+YKwpcGGBsIAAAASCIhBqb/jA4LLHWpc9sHsyXZHH1/ABDRpXuTGSxMTuET+CJsBQJrLFC6GxSAAAAAAAQADm1hbnUyLDIuNSsxLjEyLDAsMAIbDAAAAACeNQDNsNzIkoXjnJnOJfKz5P6wcd0QJRwr43BKMil9FoEnT4kx5Tz89UtgHktq8e+FEk636TGT9JNDFj1sN+ACsGYN',
};
const gpg = 'gpg --batch --yes --no-tty --trust-model always --pinentry-mode loopback --passphrase ""';
const block = (i) => ['Key-Type: eddsa', 'Key-Curve: ed448', 'Key-Usage: sign,cert', 'Subkey-Type: ecdh', 'Subkey-Curve: cv448', 'Subkey-Usage: encrypt', `Name-Real: made ${i}`, `Name-Email: made${i}@example.org`, 'Expire-Date: 0', '%commit'];

const startingWith = (colons, firsts) => {
  const found = [];
  let uid;
  for (const f of colons.split('\n').map((l) => l.split(':'))) {
    if (f[0] === 'uid') uid = /<(\S+)>/.exec(f[9])[1];
    if (f[0] === 'pkd' && f[1] === '1' && f[3].length >= 112 && firsts.includes(f[3].slice(0, 2))) found.push(uid);
  }
  return found;
};

export default async function curve448(ctx) {
  const { assert } = ctx;
  const v = await versions(ctx, PREVIOUS);
  const [, user] = await accounts(ctx, 'curve448');
  const missing = (colons) => [...secrets(colons)].filter(([, there]) => !there).map(([grip]) => grip);
  try {
    const made = shell(ctx, user, `${user.home}/made`);
    const files = ({ ok }) => ok('cd $GNUPGHOME/private-keys-v1.d && sha256sum *.key');
    await ctx.write(`${user.home}/batch`, ['%no-protection', ...Array.from({ length: COUNT }, (_, i) => block(i)).flat(), ''].join('\n'));
    await v.old();
    await made.ok(`mkdir -m 700 $GNUPGHOME; printf '%s' "${TEXT}" > ~/t; gpg --batch --generate-key ~/batch 2>/dev/null`);
    const listed = await made.ok(LIST);
    assert.deepEqual([secrets(listed).size, missing(listed)], [2 * COUNT, []], `${PREVIOUS} makes ${COUNT} ed448 and ${COUNT} cv448 keys and finds them`);
    const special = [...new Set(startingWith(await made.ok(`gpg --batch --with-colons --with-key-data -k 2>/dev/null`), ['02', '03', '40']))];
    const before = await files(made);
    for (const uid of special) await made.ok(`${gpg} -r ${uid} -o ~/${uid}.gpg -e ~/t`);
    await made.ok('gpgconf --kill gpg-agent');
    const uses = async (what) => {
      for (const uid of special) assert.equal(await made.ok(`${gpg} -u ${uid} -o ~/s -b ~/t && ${verified('~/s', '~/t', true)} && ${gpg} -o - -d ~/${uid}.gpg 2>/dev/null`), TEXT, `${what} signs and decrypts with ${uid}`);
    };
    await v.now();
    assert.equal(await made.ok(LIST), listed, `${v.upstream} finds all ${2 * COUNT} keys, under the same names`);
    await uses(v.upstream);
    assert.equal(await files(made), before, 'and leaves their files as they are');
    await made.ok('gpgconf --kill gpg-agent');
    await v.old();
    assert.equal(await made.ok(LIST), listed, `${PREVIOUS} still finds all of them afterwards`);
    await uses(`back on ${PREVIOUS}`);
    await made.ok('gpgconf --kill gpg-agent; rm -rf $GNUPGHOME ~/batch ~/*.gpg');

    const again = shell(ctx, user, `${user.home}/again`);
    const restore = async () => {
      for (const { name } of RESTORED) await again.ok(`${gpg} --import ~/${name}.key 2>/dev/null`);
    };
    const sign = async (what) => {
      assert.deepEqual(missing(await again.ok(LIST)), [], `${what} finds every ed448 key`);
      for (const { name } of RESTORED) await again.ok(`${gpg} -u ${name}@example.org -o ~/s -b ~/t && ${verified('~/s', '~/t', true)} || { echo "${what}: ${name} doesn't sign" >&2; false; }`);
    };
    await again.ok('mkdir -m 700 $GNUPGHOME');
    for (const { name, first } of RESTORED) await ctx.write(`${user.home}/${name}.key`, secretKey(`${name} <${name}@example.org>`, { sub: 'ed448', first }));
    await restore();
    assert.equal(missing(await again.ok(LIST)).length, RESTORED.length, `${PREVIOUS} stores an ed448 key from a backup whose public key starts with 02, 03 or 40 under a name that it does not look for`);
    const stored = (await files(again)).trim().split('\n');
    await again.ok('gpgconf --kill gpg-agent');
    await v.now();
    await restore();
    await sign(`${v.upstream}, after the backup is restored again,`);
    const now = (await files(again)).trim().split('\n');
    assert.deepEqual([stored.filter((f) => !now.includes(f)), now.length], [[], stored.length + RESTORED.length], 'every file that was there stays');
    await again.ok('gpgconf --kill gpg-agent');
    await v.old();
    await sign(`back on ${PREVIOUS}, it`);
    await again.ok('gpgconf --kill gpg-agent; rm -rf $GNUPGHOME ~/*.key ~/s');

    const six = shell(ctx, user, `${user.home}/six`);
    const v6 = `${gpg} --allow-9980`;
    const read = () => six.sh(`${v6} -o - -d ~/six.gpg; r=$?; gpgconf --kill gpg-agent; exit $r`);
    const reads = async (what) => {
      const r = await read();
      assert.deepEqual([r.status, r.stdout], [0, TEXT], `${what} decrypts with a v6 X25519 key whose public key starts with 03: ${r.stderr}`);
    };
    await v.now();
    await six.ok('mkdir -m 700 $GNUPGHOME $GNUPGHOME/private-keys-v1.d');
    await ctx.write(`${user.home}/six.pub`, Buffer.from(X25519.pub, 'base64'));
    await ctx.write(`${user.home}/six.key`, X25519.secret);
    await six.ok(`install -m 600 ~/six.key $GNUPGHOME/private-keys-v1.d/${X25519.grip}.key && ${v6} --import ~/six.pub 2>/dev/null && ${v6} -r v6@example.org -o ~/six.gpg -e ~/t`);
    await reads(v.upstream);
    await v.old();
    const refused = await read();
    assert.deepEqual([refused.status, /error computing keygrip/.test(refused.stderr)], [2, true], `${PREVIOUS}, with libgcrypt 1.12.4, can't use that key: ${refused.stderr}`);
    await v.now();
    await reads(`${v.upstream} again`);
    await six.ok('rm -rf $GNUPGHOME ~/six.* ~/t');
    console.log(`curve448: ${v.upstream} and then ${PREVIOUS} again find ${COUNT} ed448 and ${COUNT} cv448 keys made by ${PREVIOUS}, and use the ${special.length} whose public keys start with 02, 03 or 40; restored ed448 keys of that kind work, too; a v6 X25519 key that starts with 03 works, except back on ${PREVIOUS}`);
  } finally {
    await v.now();
  }
}
