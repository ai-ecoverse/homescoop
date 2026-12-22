import { createHash } from 'node:crypto';
import { SIZE, firstDiff, interrupt, noise } from './lib/interrupt.mjs';

export default async function (ctx) {
  const { run, assert, readBytes, write } = ctx;
  const cwd = '/home/rsi';
  const sh = (script) => run(['bash', '-c', script], { cwd });
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: rc=${r.status}\n${r.stdout}\n--- stderr\n${r.stderr}`);
    return r;
  };
  const stat = (out, name) => {
    const m = new RegExp(`^${name}: ([\\d,]+) bytes$`, 'm').exec(out);
    assert.ok(m, `no "${name}" in --stats:\n${out}`);
    return Number(m[1].replaceAll(',', ''));
  };
  const sum = async (path) => (await ok(`sha256sum < ${path}`)).stdout.split(' ')[0];

  const mk = await run(['mkdir', '-p', `${cwd}/big`], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  const src = noise('rsync interrupted');
  await write(`${cwd}/big/z`, src);
  await ok('touch -d @1577934245 big/z && touch -d @1620284889 big');
  const want = await sum('big/z');
  assert.equal(want, createHash('sha256').update(src).digest('hex'), 'big/z is not the bytes the spec wrote');
  const AT = 1048576;

  const kept = {};
  for (const [opts, to] of [['--inplace', 'ip'], ['--append', 'ap']]) {
    const r = await interrupt(sh, { from: 'big', to, file: 'z', opts, at: AT });
    assert.ok(r.seen >= AT, `${opts}: z never reached ${AT} bytes: ${r.what}`);
    assert.equal(r.rc, 20, r.what);
    assert.match(r.stderr, /received SIGINT, SIGTERM, or SIGHUP \(code 20\)/, r.what);
    assert.equal(r.procs, 'none', `${opts}: rsync still running: ${r.what}`);
    const bytes = await readBytes(`${cwd}/${to}/z`);
    assert.ok(bytes.length >= AT && bytes.length < SIZE, `${opts}: kept ${bytes.length} bytes, not ${AT} to ${SIZE - 1}: ${r.what}`);
    const at = firstDiff(src, bytes);
    assert.equal(at, -1, `${opts}: the kept ${bytes.length} bytes are not the source's first ${bytes.length}: byte ${at} differs`);
    kept[opts] = bytes.length;
  }

  await ok('mkdir -p twice && { cat ap/z; tail -c 262144 ap/z; } > twice/z');
  const doubled = await readBytes(`${cwd}/twice/z`);
  const bad = firstDiff(src, doubled);
  assert.ok(bad >= kept['--append'], `the prefix check passed a kept file whose last 256 KiB is written twice (first difference ${bad}, kept ${kept['--append']})`);
  await ok('rsync -a --append big/ twice/');
  assert.notEqual(await sum('twice/z'), want, '--append resumed a destination that is not a prefix and reached the source checksum');

  const ip = await ok('rsync -a --inplace --no-W --stats big/ ip/');
  assert.match(ip.stdout, /^Number of regular files transferred: 1$/m, `--inplace resume sent z more than once:\n${ip.stdout}`);
  const matched = stat(ip.stdout, 'Matched data');
  assert.ok(matched <= kept['--inplace'] && matched > kept['--inplace'] - 131072,
    `--inplace resume matched ${matched} bytes of the kept ${kept['--inplace']}:\n${ip.stdout}`);
  assert.equal(stat(ip.stdout, 'Literal data'), SIZE - matched, ip.stdout);
  assert.equal(await sum('ip/z'), want, '--inplace resume did not repair z to the source checksum');

  const ap = await ok('rsync -a --append --stats big/ ap/');
  assert.equal(stat(ap.stdout, 'Literal data'), SIZE - kept['--append'], `--append resume sent more than the missing bytes:\n${ap.stdout}`);
  assert.equal(await sum('ap/z'), want, '--append resume did not repair z to the source checksum');

  for (const to of ['ip', 'ap']) {
    const again = await ok(`rsync -a -i big/ ${to}/`);
    assert.equal(again.stdout, '', `${to} re-run itemized:\n${again.stdout}`);
  }
}
