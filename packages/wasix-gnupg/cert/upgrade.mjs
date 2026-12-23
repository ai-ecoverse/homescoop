import { accounts, AGENT_VERSION, generateOld, secrets, shell, versions } from './lib/versions.mjs';

const KEYS = [
  { name: 'ed25519', pw: '', primary: 'ed25519', sub: 'cv25519' },
  { name: 'rsa3072', pw: 'pw one', primary: 'rsa3072', sub: 'rsa3072' },
  { name: 'nistp384', pw: 'pw one', primary: 'nistp384', sub: 'nistp384' },
  { name: 'nistp521', pw: '', primary: 'nistp521', sub: 'nistp521' },
  { name: 'brainpool', pw: 'pw one', primary: 'brainpoolP256r1', sub: 'brainpoolP256r1' },
  { name: 'ed448', pw: 'pw one', primary: 'ed448', sub: 'cv448' },
  { name: 'dsa2048', pw: '', primary: 'dsa2048', sub: 'elg2048' },
  { name: 'nistp256', pw: '', primary: 'nistp256', sub: 'nistp256' },
];
const TEXT = 'secret text';
const LIST = 'gpg --batch --with-colons --with-keygrip -K 2>/dev/null';
const gpg = (pw) => `gpg --batch --yes --no-tty --pinentry-mode loopback --passphrase "${pw}"`;
const plain = (colons) => colons.split('\n').filter((l) => !l.startsWith('tru:')).join('\n');

export default async function upgrade(ctx) {
  const { assert } = ctx;
  const v = await versions(ctx);
  const checked = [];
  try {
    for (const user of await accounts(ctx, 'upgrade')) {
      const home = `${user.home}/up`;
      const { sh, ok } = shell(ctx, user, home);
      const known = new Map();
      const fpr = {};
      const trusted = async () => (await ok('gpg --batch --export-ownertrust 2>/dev/null')).split('\n').filter((l) => l && !l.startsWith('#')).sort();
      const pw = Object.fromEntries(KEYS.map((k) => [k.name, k.pw]));
      const list = async (step) => {
        const colons = await ok(LIST);
        const have = secrets(colons);
        const files = new Set((await ok(`ls ${home}/private-keys-v1.d`)).split('\n'));
        for (const grip of known.keys()) assert.ok(have.get(grip) === true && files.has(`${grip}.key`), `${user.name}, ${step}: secret key ${grip} of ${known.get(grip)} is there`);
        for (const [grip, there] of have) {
          assert.equal(there, true, `${user.name}, ${step}: secret key ${grip} is there`);
          if (!known.has(grip)) known.set(grip, step);
        }
        return plain(colons);
      };
      const use = async (step, made) => {
        const one = async ({ name }) => {
          const out = await ok([
            ...made.map((m) => `[ "$(${gpg(pw[name])} -o - -d ~/m/${m}-${name}.gpg 2>/dev/null)" = "${TEXT}" ] && gpg --batch --verify ~/m/${m}-${name}.sig ~/m/t 2>/dev/null && echo "${m} ok"`),
            `${gpg(pw[name])} -u ${fpr[name]} -o ~/m/${step}-${name}.sig -b ~/m/t && ${gpg(pw[name])} --trust-model always -r ${fpr[name]} -o ~/m/${step}-${name}.gpg -e ~/m/t && echo "${step} made"`,
          ].join('\n'));
          assert.equal(out, [...made.map((m) => `${m} ok`), `${step} made`, ''].join('\n'), `${user.name}, ${step}, ${name}: decrypts and verifies what ${made.join(' and ')} made, signs and encrypts`);
        };
        for (let i = 0; i < KEYS.length; i += 4) await Promise.all(KEYS.slice(i, i + 4).map(one));
      };

      await v.old();
      await ok(`rm -rf ${home} ~/m; mkdir -m 700 ${home} ~/m; printf '%s' "${TEXT}" > ~/m/t; printf 'personal-digest-preferences SHA512 SHA384\\ncert-digest-algo SHA512\\nkeyid-format 0xlong\\n' > ${home}/gpg.conf; printf 'default-cache-ttl 600\\n' > ${home}/gpg-agent.conf`);
      for (const k of KEYS) {
        await generateOld({ sh, ok }, `${gpg(k.pw)} --quick-gen-key "${k.name} <${k.name}@example.org>" ${k.primary} sign,cert never`, k.primary);
        fpr[k.name] = /^fpr:{9}([0-9A-F]+):/m.exec(await ok(`gpg --batch --with-colons -k ${k.name}@example.org 2>/dev/null`))?.[1];
        await ok(`${gpg(k.pw)} --quick-add-key ${fpr[k.name]} ${k.sub} encr never`);
      }
      await ok(`${gpg('')} --quick-add-uid ${fpr.ed25519} "gone <gone@example.org>" && ${gpg('')} --quick-revoke-uid ${fpr.ed25519} "gone <gone@example.org>"; echo ${fpr.nistp384}:5: | gpg --batch --import-ownertrust 2>/dev/null; gpg --batch --check-trustdb 2>/dev/null`);
      await use('old', []);
      const byOld = await list('old');
      const trust = await trusted();
      const keyFiles = await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`);

      await v.now();
      assert.match(await ok('gpg --version'), new RegExp(`^gpg \\(GnuPG\\) ${v.upstream.replaceAll('.', '\\.')}$`, 'm'));
      assert.equal(await list('new'), byOld, `${user.name}: -K --with-colons lists the same keys after the update`);
      assert.deepEqual(await trusted(), trust, `${user.name}: ownertrust after the update`);
      await use('new', ['old']);
      assert.equal(await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`), keyFiles, `${user.name}: listing and using the keys leaves the private key files as they are`);

      await ok(`${gpg('')} --quick-set-expire ${fpr.ed25519} 3y && ${gpg('')} --quick-add-uid ${fpr.ed25519} "added <added@example.org>" && ${gpg(pw.nistp384)} --quick-add-key ${fpr.nistp384} cv25519 encr never && gpg --batch --quick-set-ownertrust ${fpr.dsa2048} full 2>/dev/null`);
      await ok(`gpgconf --kill gpg-agent; printf '%s\\n' "${pw.rsa3072}" "pw two" "pw two" | gpg --no-tty --pinentry-mode loopback --command-fd 0 --status-fd 2 --passwd ${fpr.rsa3072} 2>/dev/null`);
      pw.rsa3072 = 'pw two';
      await ok(`${gpg('pw one')} --quick-gen-key "later <later@example.org>" default default never 2>/dev/null`);
      await use('edited', ['old']);
      const byNew = await list('edited');
      assert.match(byNew, /added@example\.org/);
      const trustNow = await trusted();
      assert.notDeepEqual(trustNow, trust);

      await v.old();
      assert.match(await ok('gpg --version'), /^gpg \(GnuPG\) 2\.4\.9$/m);
      assert.equal(await ok(AGENT_VERSION), `D ${v.upstream}\nOK\n`, `${user.name}: the ${v.upstream} agent is still running`);
      assert.equal(await list('back'), byNew, `${user.name}: 2.4.9-18 lists the same keys as ${v.upstream}`);
      assert.deepEqual(await trusted(), trustNow, `${user.name}: ownertrust back on 2.4.9-18`);
      await use('back', ['old', 'edited']);
      const refused = await sh(`gpgconf --kill gpg-agent; ${gpg('pw one')} -u ${fpr.rsa3072} -o /dev/null -b ~/m/t`);
      assert.equal(refused.status, 2, `${user.name}: the passphrase ${v.upstream} replaced no longer unlocks the key`);
      await ok(`${gpg('')} --quick-set-expire ${fpr.dsa2048} 4y && ${gpg('')} --quick-gen-key "last <last@example.org>" nistp384 sign never 2>/dev/null && gpg --batch --check-trustdb 2>/dev/null`);
      const byBack = await list('back, edited');

      await v.now();
      assert.equal(await list('again'), byBack, `${user.name}: ${v.upstream} lists the same keys as 2.4.9-18`);
      await use('again', ['old', 'back']);

      await ok(`${gpg('')} --quick-gen-key "pq <pq@example.org>" pqc default never 2>/dev/null && ${gpg('')} --allow-9980 --quick-gen-key "six <six@example.org>" ietf27 sign,cert never 2>/dev/null && ${gpg('')} --trust-model always -r pq@example.org -o ~/m/pq.gpg -e ~/m/t`);
      await list('with Kyber and v6 keys');
      await v.old();
      for (const { name } of KEYS) assert.equal(await ok(`${gpg(pw[name])} -o - -d ~/m/again-${name}.gpg 2>/dev/null`), TEXT, `${user.name}: 2.4.9-18 still uses ${name} beside Kyber and v6 keys`);
      const pq = await sh(`${gpg('')} -o - -d ~/m/pq.gpg`);
      assert.equal(pq.status, 2, `${user.name}: 2.4.9-18 can't use a Kyber key`);
      await v.now();
      await list('after 2.4.9-18 used a homedir with Kyber and v6 keys');
      assert.equal(await ok(`${gpg('')} -o - -d ~/m/pq.gpg 2>/dev/null`), TEXT, `${user.name}: the Kyber key still decrypts`);
      await ok(`${gpg('')} --allow-9980 -u six@example.org -o ~/m/six.sig -b ~/m/t && gpg --batch --allow-9980 --verify ~/m/six.sig ~/m/t 2>/dev/null`);
      await ok(`gpgconf --kill gpg-agent; rm -rf ${home} ~/m`);
      checked.push(`${user.name} (${known.size} secret keys)`);
    }
  } finally {
    await v.now();
  }
  console.log(`upgrade: ${checked.join(' and ')}: ${KEYS.length} key types made by 2.4.9-18 were listed, used and edited by ${v.upstream}, then by 2.4.9-18 again, then by ${v.upstream}; no secret key went missing`);
}
