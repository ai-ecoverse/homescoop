export default async function ({ run, write, read, assert, addUser }) {
  await addUser({ name: 'tsblind' });
  const P = '/tsblind';
  for (const [path, text] of Object.entries({
    's.ts': 'const who: "S" = 1;\n', 'ok.ts': 'const ok = 1;\nexport {};\n',
    'main.ts': 'import { a } from "./lib";\nexport const b: number = a;\n', 'lib.ts': 'export const a: string = "x";\n',
    'proj/s.ts': 'const who: "S" = 1;\n', 'proj/ok.ts': 'export const ok = 1;\n',
    'proj/tsconfig.json': '{"compilerOptions":{"noEmit":true,"types":[]},"include":["*.ts"]}',
  })) await write(`${P}/${path}`, text);
  const setup = await run(['bash', '-c', `chmod 777 ${P} && chmod 600 ${P}/s.ts ${P}/lib.ts ${P}/proj/s.ts`], { cwd: '/' });
  assert.equal(setup.status, 0, setup.stderr);
  const tsrs = async (args, user) => {
    const r = await run(['tsrs', '--pretty', 'false', ...args], { cwd: P, ...(user && { user }) });
    return { status: r.status, output: (r.stdout + r.stderr).trim() };
  };
  const silent = { status: 0, output: '' };
  const wrongType = (file) => ({ status: 2, output: `${file}(1,7): error TS2322: Type '1' is not assignable to type '"S"'.` });

  for (const [args, asRoot] of [
    [['--noEmit', 's.ts'], wrongType('s.ts')],
    [['--noEmit', 's.ts', 'ok.ts'], wrongType('s.ts')],
    [['-p', 'proj'], wrongType('proj/s.ts')],
  ]) {
    assert.deepEqual(await tsrs(args), asRoot, `root: tsrs ${args.join(' ')}`);
    assert.deepEqual(await tsrs(args, 'tsblind'), silent, `tsblind: tsrs ${args.join(' ')}: tsrs reports the file it may not read now; update the README's sentence and this row`);
  }
  assert.deepEqual(await tsrs(['--outDir', 'out', 's.ts', 'ok.ts'], 'tsblind'), silent, 'tsblind: tsrs --outDir out s.ts ok.ts');
  assert.match(await read(`${P}/out/ok.js`), /const ok = 1/, 'the readable file is compiled');
  assert.equal(await read(`${P}/out/s.js`), null, 'the unreadable one is left out');
  const imported = await tsrs(['--noEmit', 'main.ts'], 'tsblind');
  assert.equal(imported.status, 2, imported.output);
  assert.match(imported.output, /^main\.ts\(1,19\): error TS2307: Cannot find module '\.\/lib'/, imported.output);
  console.log('unreadable: a source file the user may not read is left out with exit 0 and no message when it is named or matched by include (upstream tsrs), and is TS2307 when it is imported');
}
