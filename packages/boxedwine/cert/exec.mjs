import { boot, spawn, spawnRaw, write } from './lib/engine.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const ready = await boot(ctx);
  assert.ok(ready.size > 96_000_000, `WORKERFS hands the engine the OPFS File of boxedwine-fs: ${ready.size} bytes`);
  assert.ok(ready.reads > 0 && ready.reads < 1000, `the engine starts with fewer than 1,000 reads of the zip: ${ready.reads}`);

  const echo = await spawn(ctx, ['/bin/busybox', 'echo', 'hello from boxedwine']);
  assert.ok(echo.pid > 0, `host spawn gives a guest pid: ${JSON.stringify(echo)}`);
  assert.equal(echo.type, 'exit', JSON.stringify(echo));
  assert.equal(echo.code, 0);
  assert.equal(echo.stdout, 'hello from boxedwine\n');

  const err = await spawn(ctx, ['/bin/busybox', 'sh', '-c', 'echo to-stderr >&2; exit 7']);
  assert.equal(err.code, 7, 'the exit status reaches boxedwineHost.exit');
  assert.equal(err.stdout, '');
  assert.equal(err.stderr, 'to-stderr\n', 'fd 2 is its own host channel');

  const cat = await spawn(ctx, ['/bin/busybox', 'cat'], { input: 'line one\nline two\n' });
  assert.equal(cat.code, 0);
  assert.equal(cat.stdout, 'line one\nline two\n', 'host input reaches stdin, and end-input closes it');

  const big = 'x'.repeat(200000);
  const wc = await spawn(ctx, ['/bin/busybox', 'wc', '-c'], { input: big });
  assert.equal(wc.stdout.trim(), '200000', 'stdin larger than the pipe buffer is fed as the guest reads');

  const seq = await spawn(ctx, ['/bin/busybox', 'seq', '1', '20000']);
  assert.equal(seq.stdout.split('\n').length, 20001, 'stdout larger than one host buffer arrives whole');
  assert.ok(seq.stdout.endsWith('19999\n20000\n'));

  assert.equal(await write(ctx, '/tmp/homescoop/cert/note.txt', 'written by the host\n'), 0, 'host write creates the file and its directories');
  const read = await spawn(ctx, ['/bin/busybox', 'cat', '/tmp/homescoop/cert/note.txt']);
  assert.equal(read.stdout, 'written by the host\n', 'the guest reads what the host wrote');

  assert.equal(await write(ctx, '/home/username/host-note.txt', 'beside the prefix\n'), 0, 'host write into a directory the image already has (homescoop#2271)');
  const beside = await spawn(ctx, ['/bin/busybox', 'cat', '/home/username/host-note.txt']);
  assert.equal(beside.stdout, 'beside the prefix\n', 'the guest reads it there');
  const listed = await spawn(ctx, ['/bin/busybox', 'ls', '-a', '/home/username']);
  assert.match(listed.stdout, /^\.wine$/m, 'and the image\'s own entries are still there');
  assert.match(listed.stdout, /^host-note\.txt$/m);

  const sleeper = spawn(ctx, ['/bin/busybox', 'sleep', '60'], { kill: { afterMs: 500, signal: 9 } });
  const slept = await sleeper;
  assert.equal(slept.killed, 0, 'host kill signals the run');
  assert.equal(slept.signal, 9, 'the run ends signalled');

  const missing = await spawn(ctx, ['/no/such/program']);
  assert.ok(missing.pid < 0 || missing.code !== 0, `a program that isn't there fails: ${JSON.stringify(missing)}`);

  assert.ok(await spawnRaw(ctx, 1000, ['/bin/busybox', 'sleep', '3']) > 0);
  assert.equal(await spawnRaw(ctx, 1000, ['/bin/busybox', 'true']), -1, 'a run id that is still running is refused');
  assert.equal(await spawnRaw(ctx, 1001, []), -1, 'an empty argv is refused');

  const wget = await spawn(ctx, ['/bin/busybox', 'wget', '-q', '-O', '-', 'http://192.0.2.7:8080/']);
  assert.notEqual(wget.code, 0, 'the refused connection fails the guest');
  assert.ok(wget.net.sawNet, 'the custom transport gets the socket table as transport.net');
  assert.ok(wget.net.sawHeap, 'and the heap as transport.heap()');
  assert.deepEqual(wget.net.connects.at(-1), { ip: '192.0.2.7', port: 8080 }, 'guest connect() goes through the custom transport');

  const wine = await spawn(ctx, ['/opt/wine/bin/wine', 'cmd', '/c', 'echo wine-ok'], { cwd: '/home/username' });
  assert.equal(wine.code, 0, `wine cmd runs: ${wine.stderr}`);
  assert.match(wine.stdout, /wine-ok\r?\n/, 'Wine 11 runs cmd.exe in the engine');
  console.log(`boxedwine: boot ${ready.ms} ms with ${ready.reads} reads, echo ${echo.ms} ms, wine cmd ${wine.ms} ms`);
}
