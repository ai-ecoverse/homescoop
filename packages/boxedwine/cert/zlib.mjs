const PKG = '/node_modules/@ai-ecoverse/wasm-boxedwine';

export default async function ({ read, readBytes, assert }) {
  const text = Buffer.from(await readBytes(`${PKG}/engine/boxedwine.wasm`)).toString('latin1');
  assert.ok(text.includes('invalid distance too far back'), 'the engine has zlib');
  const found = [...new Set([...text.matchAll(/(?<=\0)1\.(?:2\.\d+|3(?:\.\d+)*|4(?:\.\d+)*)(?=\0)/g)].map(([version]) => version))];
  assert.deepEqual(found, ['1.4'], `the engine opens its zip with zlib 1.4: ${found}`);
  const { zlib } = JSON.parse(await read(`${PKG}/source/pins.json`));
  assert.equal(zlib.version, '1.4', 'source/pins.json names it');
  assert.ok((await read(`${PKG}/THIRD-PARTY-NOTICES.md`)).includes('## zlib 1.4 and its contrib/minizip'), 'and THIRD-PARTY-NOTICES.md');
  console.log(`boxedwine: zlib ${found}`);
}
