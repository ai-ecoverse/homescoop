const NOTICES = 'node_modules/@ai-ecoverse/wasm-picocom/THIRD-PARTY-NOTICES.md';

export default async function (ctx) {
  const { run, read, assert } = ctx;
  const r = await run(['picocom', '-b', '57600', '-p', 'e', '-d', '7', '-f', 'h', '/dev/nope'], { cwd: '/tmp' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout.replaceAll('\r', ''), /^port is {8}: \/dev\/nope\nflowcontrol {4}: RTS\/CTS\nbaudrate is {4}: 57600\nparity is {6}: even\ndatabits are {3}: 7\n/m, 'the settings picocom was given');
  assert.match(r.stderr, /FATAL: cannot open \/dev\/nope: No such file or directory/, 'a port that does not exist');
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`picocom prints its settings and refuses a missing port; ${heading}`);
}
