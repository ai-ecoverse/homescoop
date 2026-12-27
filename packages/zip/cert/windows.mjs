import { HOME, USER, sh, storedZip, writeBytes } from './lib/zipkit.mjs';

const DOS = 20;
const NTFS = (11 << 8) | 20;
const raw = (...parts) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));
const entry = (name, more = {}) => ({ name, data: Buffer.from(`${name.toString('hex')}\n`), madeBy: DOS, external: 0, ...more });
const u8 = (s) => Buffer.from(s, 'utf8');

const WINDOWS = [
  [raw('M', [0x81], 'ller.txt'), 'Müller.txt'],
  [raw([0x9a], 'ber/Stra', [0xe1], 'e.txt'), 'Über/Straße.txt'],
  [raw([0x9d, 0x9b], 're.txt'), 'Øøre.txt'],
  [u8('ohne-ü.txt'), 'ohne-ü.txt'],
  [u8('mit-ü.txt'), 'mit-ü.txt', { flags: 0x800 }],
];
const JAPANESE = [
  [raw([0x95, 0x5c], '/', [0x83, 0x5c], '.txt'), '表/ソ.txt'],
  [raw([0x95, 0x5c], '.txt'), '表.txt'],
];
const RUSSIAN = [[raw([0x8f, 0xe0, 0xa8, 0xa2, 0xa5, 0xe2], '.txt'), 'Привет.txt']];
const ANSI = [
  [raw('M', [0xfc], 'ller.txt'), 'Müller.txt', { madeBy: NTFS }],
  [raw('x', [0x81], '.txt'), 'x%81.txt', { madeBy: NTFS }],
];
const UNIX = [
  [raw('caf', [0xe9], '.txt'), 'caf%E9.txt', { madeBy: (3 << 8) | 30, external: (0o100644 << 16) >>> 0 }],
  [u8('naïve.txt'), 'naïve.txt', { madeBy: (3 << 8) | 30, external: (0o100644 << 16) >>> 0 }],
];
const EVIL = [
  [raw('..\\..\\', [0x81], '1.txt'), 'ü1.txt'],
  [raw('/', [0x81], '/../../2.txt'), 'ü/2.txt'],
  [raw([0x81], '/../../../3.txt'), 'ü/3.txt'],
];

export default async function windows(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: USER });
  const cwd = `${HOME}/win/deep/er`;
  await sh(ctx, `mkdir -p ${cwd}`);
  const put = (file, rows) => writeBytes(ctx, `${cwd}/${file}`, storedZip(rows.map(([name, , more]) => entry(name, more))));
  const unzip = (args, lang = 'C.UTF-8') => sh(ctx, `LC_ALL= LANG=${lang} ${args}`, cwd);
  const extracted = async (dir, rows, r) => {
    const found = await sh(ctx, `shopt -s globstar dotglob nullglob; cd '${dir}' && for f in **; do [ -f "$f" ] && printf '%s\\n' "$f"; done; true`, cwd);
    assert.deepEqual(found.stdout.split('\n').filter(Boolean).sort(), rows.map(([, name]) => name).sort(), `${dir}: every entry under its name: rc=${r.status} ${r.stdout}${r.stderr}${found.stderr}`);
    for (const [name, as] of rows) {
      const c = await sh(ctx, `cat '${dir}/${as}'`, cwd);
      assert.equal(c.stdout, `${name.toString('hex')}\n`, `${dir}/${as} has the bytes of its own entry`);
    }
  };

  await put('win.zip', WINDOWS);
  const win = await unzip('unzip -d win win.zip');
  assert.equal(win.status, 0, `a zip from Windows with umlauts unpacks: rc=${win.status} ${win.stdout}${win.stderr}`);
  await extracted('win', WINDOWS, win);
  for (const list of ['unzip -l', 'unzip -Z1', 'zipinfo -1', 'zipinfo', 'unzip -v']) {
    const r = await unzip(`${list} win.zip`);
    assert.equal(r.status, 0, `${list}: ${r.stderr}`);
    for (const [, name] of WINDOWS) assert.ok(r.stdout.split('\n').some((l) => l === name || l.endsWith(` ${name}`)), `${list} shows ${name}: ${r.stdout}`);
  }
  const one = await unzip("unzip -p win.zip 'Müller.txt'");
  assert.equal(one.stdout, `${WINDOWS[0][0].toString('hex')}\n`, `a converted name picks its entry: ${one.stderr}`);
  const c = await sh(ctx, 'LC_ALL=C unzip -d c win.zip', cwd);
  await extracted('c', WINDOWS, c);

  await put('jp.zip', JAPANESE);
  await extracted('jp', JAPANESE, await unzip('unzip -O CP932 -d jp jp.zip'));
  await extracted('jp2', JAPANESE, await unzip('unzip -d jp2 jp.zip', 'ja_JP.UTF-8'));
  const ji = await unzip('zipinfo -1 -O CP932 jp.zip');
  assert.equal(ji.stdout, '表/ソ.txt\n表.txt\n', `zipinfo takes -O: ${ji.stderr}`);
  await put('ru.zip', RUSSIAN);
  await extracted('ru', RUSSIAN, await unzip('unzip -OCP866 -d ru ru.zip'));
  await put('ansi.zip', ANSI);
  await extracted('ansi', ANSI, await unzip('unzip -d ansi ansi.zip'));

  await put('unix.zip', UNIX);
  const unix = await unzip('unzip -q -d unix unix.zip');
  assert.equal(unix.status, 1, `an escaped name is a warning: ${unix.stdout}${unix.stderr}`);
  assert.match(unix.stderr, /warning: +a name in the archive is not UTF-8, extracted as unix\/caf%E9\.txt \(try -O CHARSET\)/);
  await extracted('unix', UNIX, unix);
  const latin = await unzip('unzip -O ISO-8859-1 -d latin unix.zip caf*');
  assert.equal(latin.status, 0, `${latin.stdout}${latin.stderr}`);
  await extracted('latin', [[UNIX[0][0], 'café.txt']], latin);

  await put('evil.zip', EVIL);
  const evil = await unzip('unzip -o -d evil evil.zip');
  await extracted('evil', EVIL, evil);
  for (const dir of ['.', '..', '../..']) {
    const r = await sh(ctx, `ls -A ${dir}`, cwd);
    assert.doesNotMatch(r.stdout, /^(?:ü|[123]\.txt)/m, `nothing outside the target folder: ${dir}: ${r.stdout}`);
  }

  for (const bad of ['-O NOSUCH', '-I NOSUCH', `-O ${'A'.repeat(60)}`]) {
    const r = await unzip(`unzip ${bad} -l win.zip`);
    assert.equal(r.status, 10, `unzip ${bad}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /unknown character encoding/);
  }

  const zone = async (tz, script) => (await sh(ctx, `export TZ='${tz}'; ${script}`, cwd)).stdout.trim();
  await sh(ctx, 'touch -d @1784116800 summer; touch -d @1768478400 winter', cwd);
  const berlin = 'CET-1CEST,M3.5.0,M10.5.0/3';
  await zone(berlin, 'zip -q -X tz.zip summer winter');
  const times = (text) => [...text.matchAll(/(\d\d:\d\d) +(?:summer|winter)$/gm)].map((m) => m[1]).join(' ');
  assert.equal(times(await zone(berlin, 'unzip -l tz.zip')), '14:00 13:00', 'zip stores the time in TZ, summer time too');
  for (const [tz, hours] of [[berlin, '12:00 12:00'], ['JST-9', '05:00 04:00'], ['UTC0', '14:00 13:00']]) {
    assert.equal(await zone(tz, 'rm -rf tz; unzip -q -d tz tz.zip; echo $(for f in summer winter; do date -u -r tz/$f +%H:%M; done)'), hours, `unzip reads the time in TZ=${tz}`);
  }
  console.log('zip: names from Windows archives are converted (CP850, or by locale, -O and -I), names that cannot be are escaped, none leaves the target folder; zip and unzip follow TZ');
}
