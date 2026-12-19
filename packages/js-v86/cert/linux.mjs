import { BUILDROOT, HOME, asUser, buildroot, output, sha256 } from './lib/v86.mjs';

const PROMPT = '~% $';

export default async function (ctx) {
  const { assert } = ctx;
  const v86 = await asUser(ctx);
  const image = await buildroot();
  assert.equal(sha256(image), BUILDROOT.sha256, 'the Linux guest is the pinned buildroot-bzimage68.bin');
  await ctx.write(`${HOME}/buildroot.bin`, image);
  await ctx.serve(({ url, method, headers }) => ({
    status: 200,
    headers: [['content-type', 'text/plain']],
    body: `hello from the cert: ${method} ${url} ${(headers.find(([k]) => k.toLowerCase() === 'x-cert') ?? [])[1] ?? '-'}\n`,
  }));
  const sh = (cmd, wait, t = 120) => v86(['v86', 'serial', '-n', 'linux', '--send', `${cmd}\\n`, '--wait', wait, '-t', String(t)]);

  let r = await v86(['v86', 'start', '-n', 'linux', '-m', '64', '-kernel', 'buildroot.bin', '-net', 'ne2k,relay=fetch']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'serial', '-n', 'linux', '--wait', PROMPT, '-t', '300', '--tail', '3']);
  assert.equal(r.status, 0, output(r));
  r = await sh('uname -sm; echo done-uname', '^done-uname');
  assert.match(r.stdout, /^Linux i686$/m, 'v86 boots a 32-bit x86 Linux kernel image');

  r = await sh('udhcpc 2>&1 | grep lease; echo done-dhcp', '^done-dhcp');
  assert.match(r.stdout, /lease of 192\.168\.86\.100 obtained from 192\.168\.86\.1/, 'relay=fetch answers DHCP');
  r = await sh("wget -q -T 30 --header 'X-Cert: 42' -O - http://cert.example/hello?x=1; echo done-wget", '^done-wget', 120);
  assert.match(r.stdout, /^hello from the cert: GET https:\/\/cert\.example\/hello\?x=1 42$/m, "the guest's plain HTTP reaches the kernel's fetch, upgraded to https, with its headers");

  r = await sh('ev=$(grep -A5 Mouse /proc/bus/input/devices | sed -n "s/.*Handlers=.*\\\\(event[0-9]*\\\\).*/\\\\1/p"); (od -An -tx1 -N16 /dev/input/$ev > /tmp/m; echo mouse-done) & sleep 1; echo armed', '^armed');
  r = await v86(['v86', 'mouse', '-n', 'linux', 'move', '5', '3']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'serial', '-n', 'linux', '--wait', 'mouse-done', '-t', '30']);
  assert.equal(r.status, 0, output(r));
  r = await sh('cat /tmp/m; echo done-m', '^done-m');
  assert.match(r.stdout, / 02 00 00 00 05 00 00 00\s*$/m, 'v86 mouse move 5 3 reaches the guest as a relative X motion of 5 (EV_REL, REL_X)');

  r = await v86(['v86', 'state', '-n', 'linux', 'save', 'linux.state']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'stop', '-n', 'linux']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'start', '-n', 'linux', '-m', '64', '-state', 'linux.state', '-net', 'ne2k,relay=fetch']);
  assert.equal(r.status, 0, output(r));
  r = await sh('echo resumed-$((6 * 7)) $(cat /tmp/m | wc -c)', '^resumed-42 ');
  assert.match(r.stdout, /^resumed-42 49$/m, 'a saved Linux machine resumes with its files');
  r = await v86(['v86', 'stop', '-n', 'linux']);
  assert.equal(r.status, 0, output(r));
}
