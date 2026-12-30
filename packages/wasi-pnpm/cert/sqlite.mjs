export default async function ({ read, readBytes, assert, npmName }) {
  const home = `/node_modules/${npmName}/bin`;
  const names = await read(`${home}/pnpm.wasm.names`);
  for (const kept of ['sqlite3VdbeExec', 'sqlite3BtreeInsert']) assert.ok(names.includes(kept), `pnpm.wasm has SQLite's ${kept}`);
  const left = ['sqlite3Fts5Init', 'fts5InitVtab', 'sqlite3Fts3Init', 'fts3InitVtab', 'sqlite3RtreeInit', 'rtreeInit', 'sqlite3DbstatRegister'].filter((name) => names.includes(name));
  assert.deepEqual(left, [], "pnpm.wasm has SQLite without the extensions pnpm doesn't use");
  const wasm = Buffer.from(await readBytes(`${home}/pnpm.wasm`));
  assert.ok(wasm.includes('ENABLE_COLUMN_METADATA'), "pnpm.wasm lists SQLite's compile options");
  for (const name of ['ENABLE_FTS3', 'ENABLE_FTS5', 'ENABLE_RTREE', 'ENABLE_DBSTAT_VTAB', 'fts5vocab']) assert.ok(!wasm.includes(name), `pnpm.wasm has no ${name}`);
  console.log('sqlite: pnpm.wasm has SQLite without FTS3, FTS5, R-Tree and dbstat');
}
