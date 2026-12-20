import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILDROOT, HOME, spec, buildroot, output, sha256 } from './lib/v86.mjs';

const PROMPT = '~% $';
const PLANTED = 'planted by linux.mjs\n';

async function withPlantedTmp(get) {
  const tmp = mkdtempSync(join(tmpdir(), 'js-v86-cert-'));
  const victim = join(tmp, 'victim');
  writeFileSync(victim, PLANTED);
  symlinkSync(victim, join(tmp, `js-v86-cert-${BUILDROOT.sha256}.bin`));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    const image = await get();
    return { image, untouched: readFileSync(victim).equals(Buffer.from(PLANTED)) };
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    rmSync(tmp, { recursive: true, force: true });
  }
}

export default spec(async (ctx, v86) => {
  const { assert } = ctx;
  const { image, untouched } = await withPlantedTmp(buildroot);
  assert.ok(untouched, 'fetching the image writes nothing through a link planted at a fixed name in the tmp dir');
  assert.equal(sha256(image), BUILDROOT.sha256, 'the Linux guest is the pinned buildroot-bzimage68.bin');
  await ctx.write(`${HOME}/buildroot.bin`, image);
  await ctx.serve(({ url, method, headers }) => ({
    status: 200,
    headers: [['content-type', 'text/plain']],
    body: `hello from the cert: ${method} ${url} ${(headers.find(([k]) => k.toLowerCase() === 'x-cert') ?? [])[1] ?? '-'}\n`,
  }));
  let steps = 100;
  const sh = async (cmd, t = 120) => {
    const step = ++steps;
    const r = await v86(['v86', 'serial', '-n', 'linux', '--send', `${cmd}; echo step-$((${step} * 2))\\n`, '--wait', `^step-${step * 2}$`, '-t', String(t)]);
    assert.equal(r.status, 0, `${cmd}: ${output(r)}`);
    return r;
  };

  let r = await v86(['v86', 'start', '-n', 'linux', '-m', '64', '-kernel', 'buildroot.bin', '-net', 'ne2k,relay=fetch']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'serial', '-n', 'linux', '--wait', PROMPT, '-t', '300', '--tail', '3']);
  assert.equal(r.status, 0, output(r));
  r = await sh('uname -sm');
  assert.match(r.stdout, /^Linux i686$/m, 'v86 boots a 32-bit x86 Linux kernel image');

  r = await sh('udhcpc 2>&1 | grep lease');
  assert.match(r.stdout, /lease of 192\.168\.86\.100 obtained from 192\.168\.86\.1/, 'relay=fetch answers DHCP');
  r = await sh("wget -q -T 30 --header 'X-Cert: 42' -O - http://cert.example/hello?x=1 2>&1");
  assert.match(r.stdout, /^hello from the cert: GET https:\/\/cert\.example\/hello\?x=1 42$/m, "the guest's plain HTTP reaches the kernel's fetch, upgraded to https, with its headers");

  r = await sh('ev=$(grep -A5 Mouse /proc/bus/input/devices | sed -n "s/.*Handlers=.*\\\\(event[0-9]*\\\\).*/\\\\1/p"); (od -An -tx1 -N16 /dev/input/$ev > /tmp/m; echo mouse-$((40 + 2))) & until ls -l /proc/[0-9]*/fd 2>/dev/null | grep -q "/dev/input/$ev"; do sleep 1; done; echo listening on $ev', 60);
  assert.match(r.stdout, /^listening on event\d+$/m, "the guest has a process reading its mouse's event device");
  r = await v86(['v86', 'mouse', '-n', 'linux', 'move', '5', '3']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'serial', '-n', 'linux', '--wait', 'mouse-42$', '-t', '30']);
  assert.equal(r.status, 0, output(r));
  r = await sh('cat /tmp/m');
  assert.match(r.stdout, / 02 00 00 00 05 00 00 00\s*$/m, 'v86 mouse move 5 3 reaches the guest as a relative X motion of 5 (EV_REL, REL_X)');

  r = await v86(['v86', 'state', '-n', 'linux', 'save', 'linux.state']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'stop', '-n', 'linux']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'start', '-n', 'linux', '-m', '64', '-state', 'linux.state', '-net', 'ne2k,relay=fetch']);
  assert.equal(r.status, 0, output(r));
  r = await sh('echo resumed-$((6 * 7)) $(cat /tmp/m | wc -c)');
  assert.match(r.stdout, /^resumed-42 49$/m, 'a saved Linux machine resumes with its files');
  r = await v86(['v86', 'stop', '-n', 'linux']);
  assert.equal(r.status, 0, output(r));
});
