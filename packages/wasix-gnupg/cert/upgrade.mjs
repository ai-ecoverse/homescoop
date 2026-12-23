import { secretKey } from './lib/keys.mjs';
import { accounts, AGENT_VERSION, generateOld, PREVIOUS, secrets, shell, verified, versions } from './lib/versions.mjs';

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
const CURVE448 = (prefix, sub, ...firsts) => firsts.map((first) => ({ name: `${prefix}-${sub}-${first}`, pw: '', sub, first, signsOnly: sub === 'ed448' }));
const SERIES = {
  '2.4': { keys: [...KEYS, ...CURVE448('old', 'cv448', 2, 3, 0x40)], later: CURVE448('later', 'cv448', 2, 3) },
  '2.5': {
    keys: [
      ...KEYS,
      { name: 'kyber768', pw: 'pw one', primary: 'ed25519', sub: 'ky768_cv25519' },
      { name: 'kyber1024', pw: '', primary: 'ed448', sub: 'ky1024_cv448' },
      ...CURVE448('old', 'cv448', 2, 3, 0x40),
      ...CURVE448('old', 'ed448', 2, 3, 0x40),
    ],
    later: [...CURVE448('later', 'cv448', 2, 3), ...CURVE448('later', 'ed448', 2, 3)],
  },
};
const TEXT = 'secret text';
const LIST = 'gpg --batch --with-colons --with-keygrip -K 2>/dev/null';
const gpg = (pw) => `gpg --batch --yes --no-tty --pinentry-mode loopback --passphrase "${pw}"`;
const plain = (colons) => colons.split('\n').filter((l) => !l.startsWith('tru:')).join('\n');
const version = (v) => new RegExp(`^gpg \\(GnuPG\\) ${v.replaceAll('.', '\\.')}$`, 'm');

async function upgradeFrom(ctx, previous) {
  const { assert } = ctx;
  const v = await versions(ctx, previous);
  const oldest = await versions(ctx);
  const series = SERIES[v.oldUpstream.split('.').slice(0, 2).join('.')];
  const checked = [];
  try {
    for (const user of await accounts(ctx, `from-${previous.replaceAll('.', '-')}`)) {
      const home = `${user.home}/up`;
      const { sh, ok } = shell(ctx, user, home);
      const who = `${previous}, ${user.name}`;
      const keys = [...series.keys];
      const known = new Map();
      const fpr = {};
      const made = {};
      const trusted = async () => (await ok('gpg --batch --export-ownertrust 2>/dev/null')).split('\n').filter((l) => l && !l.startsWith('#')).sort();
      const pw = Object.fromEntries([...series.keys, ...series.later].map((k) => [k.name, k.pw]));
      const fingerprint = async ({ name }) => /^fpr:{9}([0-9A-F]+):/m.exec(await ok(`gpg --batch --with-colons -k ${name}@example.org 2>/dev/null`))?.[1];
      const importKey = async ({ name, sub, first }) => {
        const file = `${user.home}/m/${name}.key`;
        await ctx.write(file, secretKey(`${name} <${name}@example.org>`, { sub, first }));
        await ok(`${gpg('')} --import ${file} 2>/dev/null`);
        fpr[name] = await fingerprint({ name });
      };
      const list = async (step) => {
        const colons = await ok(LIST);
        const have = secrets(colons);
        const files = new Set((await ok(`ls ${home}/private-keys-v1.d`)).split('\n'));
        for (const grip of known.keys()) assert.ok(have.get(grip) === true && files.has(`${grip}.key`), `${who}, ${step}: secret key ${grip} of ${known.get(grip)} is there`);
        for (const [grip, there] of have) {
          assert.equal(there, true, `${who}, ${step}: secret key ${grip} is there`);
          if (!known.has(grip)) known.set(grip, step);
        }
        return plain(colons);
      };
      const use = async (step, wanted) => {
        const one = async ({ name, signsOnly }) => {
          const before = wanted.filter((m) => made[m]?.has(name));
          const decrypts = (m) => (signsOnly ? '' : `[ "$(${gpg(pw[name])} -o - -d ~/m/${m}-${name}.gpg 2>/dev/null)" = "${TEXT}" ] && `);
          const encrypts = signsOnly ? '' : `${gpg(pw[name])} --trust-model always -r ${fpr[name]} -o ~/m/${step}-${name}.gpg -e ~/m/t && ${decrypts(step)}`;
          const out = await ok([
            ...before.map((m) => `${decrypts(m)}${verified(`~/m/${m}-${name}.sig`, '~/m/t', signsOnly)} && echo "${m} ok"`),
            `${gpg(pw[name])} -u ${fpr[name]} -o ~/m/${step}-${name}.sig -b ~/m/t && ${verified(`~/m/${step}-${name}.sig`, '~/m/t', signsOnly)} && ${encrypts}echo "${step} made"`,
          ].join('\n'));
          assert.equal(out, [...before.map((m) => `${m} ok`), `${step} made`, ''].join('\n'), `${who}, ${step}, ${name}: decrypts and verifies what ${before.join(' and ')} made, signs and encrypts`);
          (made[step] ??= new Set()).add(name);
        };
        for (let i = 0; i < keys.length; i += 4) await Promise.all(keys.slice(i, i + 4).map(one));
      };

      await oldest.old();
      await ok(`rm -rf ${home} ~/m; mkdir -m 700 ${home} ~/m; printf '%s' "${TEXT}" > ~/m/t; printf 'personal-digest-preferences SHA512 SHA384\\ncert-digest-algo SHA512\\nkeyid-format 0xlong\\nno-random-seed-file\\n' > ${home}/gpg.conf; printf 'default-cache-ttl 600\\n' > ${home}/gpg-agent.conf`);
      for (const k of series.keys.filter((k) => k.first)) await importKey(k);
      await ok('gpgconf --kill gpg-agent');
      await v.old();
      for (const k of series.keys.filter((k) => !k.first)) {
        await generateOld({ sh, ok }, `${gpg(k.pw)} --quick-gen-key "${k.name} <${k.name}@example.org>" ${k.primary} sign,cert never`, k.primary);
        fpr[k.name] = await fingerprint(k);
        await ok(`${gpg(k.pw)} --quick-add-key ${fpr[k.name]} ${k.sub} encr never`);
      }
      await ok(`${gpg('')} --quick-add-uid ${fpr.ed25519} "gone <gone@example.org>" && ${gpg('')} --quick-revoke-uid ${fpr.ed25519} "gone <gone@example.org>"; echo ${fpr.nistp384}:5: | gpg --batch --import-ownertrust 2>/dev/null; gpg --batch --check-trustdb 2>/dev/null`);
      await use('old', []);
      const byOld = await list('old');
      const trust = await trusted();
      const keyFiles = await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`);

      await v.now();
      assert.match(await ok('gpg --version'), version(v.upstream));
      assert.equal(await list('new'), byOld, `${who}: -K --with-colons lists the same keys after the update`);
      if (v.oldUpstream === v.upstream) {
        await ok(`${gpg(pw.ed448)} -u ${fpr.ed448} -o /dev/null -b ~/m/t && gpgconf --kill gpg-agent`);
        assert.equal(await list('new agent'), byOld, `${who}: and with an agent of its own`);
      }
      assert.deepEqual(await trusted(), trust, `${who}: ownertrust after the update`);
      await use('new', ['old']);
      assert.equal(await ok(`cd ${home}/private-keys-v1.d && sha256sum *.key`), keyFiles, `${who}: listing and using the keys leaves the private key files as they are`);

      await ok(`${gpg('')} --quick-set-expire ${fpr.ed25519} 3y && ${gpg('')} --quick-add-uid ${fpr.ed25519} "added <added@example.org>" && ${gpg(pw.nistp384)} --quick-add-key ${fpr.nistp384} cv25519 encr never && gpg --batch --quick-set-ownertrust ${fpr.dsa2048} full 2>/dev/null`);
      await ok(`gpgconf --kill gpg-agent; printf '%s\\n' "${pw.rsa3072}" "pw two" "pw two" | gpg --no-tty --pinentry-mode loopback --command-fd 0 --status-fd 2 --passwd ${fpr.rsa3072} 2>/dev/null`);
      pw.rsa3072 = 'pw two';
      await ok(`${gpg('pw one')} --quick-gen-key "later <later@example.org>" default default never 2>/dev/null`);
      for (const k of series.later) await importKey(k);
      keys.push(...series.later);
      await use('edited', ['old']);
      const byNew = await list('edited');
      assert.match(byNew, /added@example\.org/);
      const trustNow = await trusted();
      assert.notDeepEqual(trustNow, trust);

      await v.old();
      assert.match(await ok('gpg --version'), version(v.oldUpstream));
      assert.equal(await ok(AGENT_VERSION), `D ${v.upstream}\nOK\n`, `${who}: the ${v.upstream} agent is still running`);
      assert.equal(await list('back'), byNew, `${who}: ${previous} lists the same keys as ${v.upstream}`);
      assert.deepEqual(await trusted(), trustNow, `${who}: ownertrust back on ${previous}`);
      await use('back', ['old', 'edited']);
      const refused = await sh(`gpgconf --kill gpg-agent; ${gpg('pw one')} -u ${fpr.rsa3072} -o /dev/null -b ~/m/t`);
      assert.equal(refused.status, 2, `${who}: the passphrase ${v.upstream} replaced no longer unlocks the key`);
      assert.equal(await list('back, with its own agent'), byNew, `${who}: ${previous} with its own agent lists the same keys`);
      await ok(`${gpg('')} --quick-set-expire ${fpr.dsa2048} 4y && ${gpg('')} --quick-gen-key "last <last@example.org>" nistp384 sign never 2>/dev/null && gpg --batch --check-trustdb 2>/dev/null`);
      await use('returned', ['edited']);
      const byBack = await list('back, edited');

      await v.now();
      assert.equal(await list('again'), byBack, `${who}: ${v.upstream} lists the same keys as ${previous}`);
      await use('again', ['old', 'returned']);

      await ok(`${gpg('')} --quick-gen-key "pq <pq@example.org>" pqc default never 2>/dev/null && ${gpg('')} --allow-9980 --quick-gen-key "six <six@example.org>" ietf27 sign,cert never 2>/dev/null && ${gpg('')} --trust-model always -r pq@example.org -o ~/m/pq.gpg -e ~/m/t`);
      await list('with Kyber and v6 keys');
      await v.old();
      for (const { name } of keys.filter((k) => !k.signsOnly)) assert.equal(await ok(`${gpg(pw[name])} -o - -d ~/m/again-${name}.gpg 2>/dev/null`), TEXT, `${who}: ${previous} still uses ${name} beside Kyber and v6 keys`);
      const pq = await sh(`${gpg('')} -o - -d ~/m/pq.gpg`);
      assert.equal(pq.status, v.oldUpstream === v.upstream ? 0 : 2, `${who}: only 2.5 can use a Kyber key: ${pq.stderr}`);
      await v.now();
      await list(`after ${previous} used a homedir with Kyber and v6 keys`);
      assert.equal(await ok(`${gpg('')} -o - -d ~/m/pq.gpg 2>/dev/null`), TEXT, `${who}: the Kyber key still decrypts`);
      await ok(`${gpg('')} --allow-9980 -u six@example.org -o ~/m/six.sig -b ~/m/t && gpg --batch --allow-9980 --verify ~/m/six.sig ~/m/t 2>/dev/null`);
      await ok(`gpgconf --kill gpg-agent; rm -rf ${home} ~/m`);
      checked.push(`${user.name} (${known.size} secret keys)`);
    }
  } finally {
    await v.now();
  }
  console.log(`upgrade: ${checked.join(' and ')}: ${series.keys.length} keys made by ${previous} were listed, used and edited by ${v.upstream}, then with ${series.later.length} keys made by ${v.upstream} by ${previous} again, then by ${v.upstream}; no secret key went missing`);
}

export default async function upgrade(ctx) {
  for (const previous of PREVIOUS) await upgradeFrom(ctx, previous);
}
