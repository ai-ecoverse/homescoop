const DIR = '/home/ts71'

const MAPPER = {
  name: 'note-mapper',
  version: '1.0.0',
  typescript: { contentMapper: { extensions: ['.note'], exec: ['node', 'mapper.js'], compilerOptions: [], dynamicConfig: false } },
}

export default async function (ctx) {
  const { assert, read, run, write } = ctx
  const tsc = (...args) => run(['tsc', '--pretty', 'false', ...args], { cwd: DIR })
  const out = r => `rc=${r.status}\n${r.stdout}${r.stderr}`

  await write(`${DIR}/lib.ts`, 'const m = new Map<string, number>()\nexport const n: number = m.getOrInsert("a", 1)\nexport const s: number = Math.sumPrecise([n, 2])\n')
  let r = await tsc('--noEmit', 'lib.ts')
  assert.equal(r.status, 0, `es2026 is the default target: ${out(r)}`)

  await write(`${DIR}/generic.ts`, 'type Show<A extends number, B extends A> = `${B} extends ${A}`\nexport type Pick2<A extends number, B extends A> = A extends B ? never : Show<A, B>\n')
  r = await tsc('--noEmit', 'generic.ts')
  assert.equal(r.status, 2, out(r))
  assert.match(r.stdout, /^generic\.ts\(2,82\): error TS2344: Type 'B' does not satisfy the constraint 'A'\.$/m, out(r))

  await write(`${DIR}/source.ts`, 'import source wasm from "./add.wasm"\nexport const instance = await WebAssembly.instantiate(wasm as WebAssembly.Module)\n')
  r = await tsc('--module', 'esnext', '--target', 'esnext', '--outDir', 'dist', 'source.ts')
  assert.equal(r.status, 0, out(r))
  assert.match(await read(`${DIR}/dist/source.js`), /^import source wasm from "\.\/add\.wasm";$/m)

  await write(`${DIR}/notes/node_modules/note-mapper/package.json`, JSON.stringify(MAPPER))
  await write(`${DIR}/notes/node_modules/note-mapper/mapper.js`, '')
  await write(`${DIR}/notes/a.note`, 'hello\n')
  await write(`${DIR}/notes/a.ts`, 'import note from "./a.note"\nexport const text: string = note\n')
  await write(`${DIR}/notes/tsconfig.json`, JSON.stringify({ compilerOptions: { noEmit: true, module: 'esnext', moduleResolution: 'bundler' }, contentMappers: [{ package: 'note-mapper' }], files: ['a.ts'] }))
  r = await tsc('-p', 'notes', '--runExternalCode')
  assert.equal(r.status, 2, out(r))
  assert.match(r.stdout, /^error TS18099: The content mapper 'note-mapper' could not be initialized\.\n +The content mapper command 'node' could not be started: /m, out(r))
}
