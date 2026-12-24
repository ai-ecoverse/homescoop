const PKG = '/node_modules/@ai-ecoverse/wasm-boxedwine';
const COMMIT = '0fa70a84992fb5bf638f05eaf889e0b465282d90';

export default async function ({ read, readBytes, assert }) {
  assert.match(await read(`${PKG}/LICENSE`), /GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/);
  const notices = await read(`${PKG}/THIRD-PARTY-NOTICES.md`);
  for (const p of ['0001-headless-host-exec.patch', '0002-sorted-sources.patch', '0003-current-qsort.patch']) {
    assert.ok(notices.includes(p), `THIRD-PARTY-NOTICES.md names ${p}`);
    assert.ok((await read(`${PKG}/patches/${p}`))?.includes('+++ b/'), `patches/${p} is the patch`);
  }
  for (const name of ['zlib', 'SoftFloat', 'SIMDe', 'libudfread', 'SDL2', 'Emscripten']) {
    assert.ok(notices.includes(name), `THIRD-PARTY-NOTICES.md has ${name}`);
  }
  const tree = await readBytes(`${PKG}/source/boxedwine-${COMMIT}.tar.xz`);
  assert.ok(tree && tree.length > 10_000_000, 'source/ has the upstream tree');
  assert.deepEqual([...tree.subarray(0, 6)], [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], 'as xz');
  const pins = JSON.parse(await read(`${PKG}/source/pins.json`));
  assert.equal(pins.commit, COMMIT, 'source/pins.json names the commit');
  assert.equal(pins.emsdk.version, '5.0.7', 'and the emsdk');
  assert.match(pins.emsdk.sha256['linux-x86_64'], /^[0-9a-f]{64}$/);
  assert.match(await read(`${PKG}/source/build.sh`), /-C "\$SRC\/project\/emscripten" headless/);
}
