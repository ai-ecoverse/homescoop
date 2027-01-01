import { ECHO, SECTORS, sha256 as imageSha } from './lib/images.mjs';
import { HOME, output, recipeField, spec, v86Processes } from './lib/v86.mjs';

export default spec(async (ctx, v86) => {
  const { assert } = ctx;
  assert.equal(imageSha(ECHO), SECTORS.echo, 'the boot floppy the spec builds is the pinned one');
  await ctx.write(`${HOME}/echo.img`, ECHO);

  let r = await v86(['v86', '--version']);
  assert.equal(r.status, 0, output(r));
  const said = /^v86 0\.5\.498 \((copy\/v86@[0-9a-f]{8}); @ai-ecoverse\/js-v86 0\.5\.498-\d+\), SeaBIOS 1\.16\.2\n$/.exec(r.stdout);
  assert.ok(said, output(r));
  const { source } = JSON.parse(await ctx.read('/node_modules/@ai-ecoverse/js-v86/package.json')).homescoop;
  assert.equal(said[1], source.slice(0, said[1].length), 'v86 --version names the commit in homescoop.source');
  assert.equal(source, `copy/v86@${recipeField('sources.upstream.commit')}`, 'homescoop.source is the commit the build pins');
  r = await v86(['v86', '--help']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /v86 screenshot \[-n NAME\] FILE\.png/);

  r = await v86(['v86', 'start', '-fda', 'echo.img']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /^v86: started VM 'vm0' \(pid \d+\)\n$/);
  const pid = Number(/pid (\d+)/.exec(r.stdout)[1]);
  assert.deepEqual((await v86Processes(v86)).map((l) => Number(l.split(/\s+/)[0])), [pid], 'the VM runs in one background v86 process');

  r = await v86(['v86', 'text', '--wait', 'ready>$', '-t', '60']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /^SeaBIOS \(version rel-1\.16\.2-0-gea1b7a0\)\n/, 'it boots the bundled SeaBIOS 1.16.2');
  assert.match(r.stdout, /Booting from Floppy\.\.\.\nv86 cert ready>\n$/);

  r = await v86(['v86', 'type', 'hi there\\n']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'key', 'a', 'shift-b', 'minus', 'enter']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'text', '--wait', '^aB-$', '-t', '30']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /v86 cert ready> hi there\naB-\n$/, 'type and key reach the guest through the keyboard controller');

  r = await v86(['v86', 'ls', '--json']);
  const listed = JSON.parse(r.stdout);
  assert.deepEqual(listed.map((vm) => [vm.name, vm.pid, vm.memoryMiB, vm.devices]), [['vm0', pid, 128, [`fda=${HOME}/echo.img`]]]);

  r = await v86(['v86', 'start', '-fda', 'echo.img']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /VM 'vm0' is already running \(pid \d+\)/);

  r = await v86(['v86', 'state', 'save', 'ready.state']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /saved ready\.state \(\d+ bytes\)/);
  r = await v86(['v86', 'type', 'lost']);
  r = await v86(['v86', 'text', '--wait', 'lost$', '-t', '30']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'state', 'load', 'ready.state']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'text']);
  assert.match(r.stdout, /aB-\n$/, 'state load brings back the saved machine');

  r = await v86(['v86', 'stop']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /stopped VM 'vm0'/);
  assert.deepEqual(await v86Processes(v86), [], 'after v86 stop no v86 process is left');
  r = await v86(['v86', 'ls', '--json']);
  assert.deepEqual(JSON.parse(r.stdout), []);
  r = await v86(['v86', 'text']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no VM 'vm0' is running/);

  r = await v86(['v86', 'start', '-n', 'again', '-state', 'ready.state']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'text', '-n', 'again']);
  assert.match(r.stdout, /v86 cert ready> hi there\naB-\n$/, 'v86 start -state resumes a saved machine');
  r = await v86(['v86', 'stop', '-n', 'again', '--force']);
  assert.equal(r.status, 0, output(r));
  assert.deepEqual(await v86Processes(v86), [], 'v86 stop --force ends it too');

  r = await v86(['v86', 'start', '-fda', 'echo.img']);
  const [term] = (await v86Processes(v86)).map((l) => Number(l.split(/\s+/)[0]));
  r = await v86(['kill', '-TERM', String(term)]);
  for (let i = 0; i < 100 && (await v86Processes(v86)).length; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(await v86Processes(v86), [], 'kill ends a VM');
  r = await v86(['v86', 'ls', '--json']);
  assert.deepEqual(JSON.parse(r.stdout), [], 'and its record goes with it');

  for (const [argv, re] of [
    [['v86', 'start'], /nothing to boot/],
    [['v86', 'start', '-fda', 'echo.img', '-fs9p', 'https://example.com/'], /-fs9p is not available/],
    [['v86', 'start', '-fda', 'echo.img', '-net', 'e1000'], /-net must be ne2k or virtio/],
    [['v86', 'start', '-fda', 'echo.img', '-m', '4096'], /-m must be a whole number from 8 to 512/],
    [['v86', 'start', '-n', '../x', '-fda', 'echo.img'], /invalid VM name/],
    [['v86', 'key', 'nosuchkey'], /unknown key 'nosuchkey'/],
    [['v86', 'serve'], /v86 serve is not available yet/],
    [['v86', 'bogus'], /unknown command 'bogus'/],
  ]) {
    r = await v86(argv);
    assert.equal(r.status, 2, `${argv.join(' ')}: ${output(r)}`);
    assert.match(r.stderr, re);
  }
  r = await v86(['v86', 'start', '-fda', 'missing.img']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /-fda \/home\/cone\/missing\.img: ENOENT/);
  assert.deepEqual(await v86Processes(v86), []);
});
