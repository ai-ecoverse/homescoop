const P = 'home/build';
const config = (more = {}) => JSON.stringify({ compilerOptions: { composite: true, outDir: 'out', rootDir: '.', types: [] }, ...more });
const why = (r) => r.stdout.split('\n').filter((l) => / is (?:up to date|out of date) /.test(l)).map((l) => l.replace(/^.*? - Project /, ''));

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const tsrs = (...args) => run(['tsrs', ...args], { cwd: `/${P}` });
  await write(`${P}/tsconfig.json`, JSON.stringify({ files: [], references: [{ path: './lib' }, { path: './app' }] }));
  await write(`${P}/lib/tsconfig.json`, config());
  await write(`${P}/lib/l.ts`, 'export const l = 1;\n');
  await write(`${P}/app/tsconfig.json`, config({ references: [{ path: '../lib' }] }));
  await write(`${P}/app/m.ts`, "import { l } from '../lib/l';\nexport const m: number = l;\n");

  const first = await tsrs('-b', '--verbose');
  assert.equal(first.status, 0, `tsrs -b: ${first.stdout}${first.stderr}`);
  assert.match(await read(`${P}/app/out/m.js`), /^export const m = l;$/m);
  assert.match(await read(`${P}/lib/out/l.d.ts`), /^export declare const l = 1;$/m);

  const again = await tsrs('-b', '--verbose');
  assert.equal(again.status, 0, `tsrs -b again: ${again.stdout}${again.stderr}`);
  const reused = why(again);
  assert.equal(reused.length, 2, again.stdout);
  for (const line of reused) assert.match(line, / is up to date /, `tsrs -b builds again without a change: ${line}`);

  await write(`${P}/app/m.ts`, "import { l } from '../lib/l';\nexport const m: string = l;\n");
  const changed = await tsrs('-b', '--verbose', '--pretty', 'false');
  assert.equal(changed.status, 2, `tsrs -b with a type error: ${changed.stdout}${changed.stderr}`);
  assert.match(why(changed)[0], /^'lib\/tsconfig\.json' is up to date /, changed.stdout);
  assert.match(why(changed)[1], /^'app\/tsconfig\.json' is out of date /, changed.stdout);
  assert.match(changed.stdout, /^app\/m\.ts\(2,14\): error TS2322: Type 'number' is not assignable to type 'string'\.$/m);

  const shown = await tsrs('--showConfig', '-p', 'lib');
  assert.equal(shown.status, 0, `tsrs --showConfig: rc=${shown.status} ${shown.stdout}${shown.stderr}`);
  const { compilerOptions, files } = JSON.parse(shown.stdout);
  assert.deepEqual([compilerOptions.composite, compilerOptions.outDir, files], [true, './out', ['./l.ts']]);
  console.log('project: tsrs -b builds two projects, reuses both without a change and the unchanged one after a change; --showConfig prints the configuration');
}
