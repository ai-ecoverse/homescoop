import { report } from './lib/registry.mjs';

const text = (value) => [value.length, ...Buffer.from(value)];
const PROGRAM = Uint8Array.from([
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  1, 4, 1, 0x60, 0, 0,
  2, 13, 1, ...text('probe'), ...text('run'), 0, 0,
  3, 2, 1, 0,
  5, 3, 1, 0, 1,
  7, 19, 2, ...text('memory'), 2, 0, ...text('_start'), 0, 1,
  10, 6, 1, 4, 0, 0x10, 0, 0x0b,
]);
const SWAPS = { granted: 'never', opened: 'after the directory is opened', changed: 'after its mode is changed' };

const probe = `
export function createImports (ctx) {
  const bytes = (value) => new TextEncoder().encode(value);
  const until = (path) => { for (const end = Date.now() + 60000; !ctx.fs.exists(path);) if (Date.now() > end) throw new Error('no ' + path); };
  const mode = (path) => (ctx.fs.lstat(path).mode & 0o7777).toString(8);
  return { probe: { run () {
    const [, dir, role] = ctx.argv;
    if (role === 'swap') {
      until(dir + '/ready');
      ctx.fs.rename(dir + '/store/shared', dir + '/moved');
      ctx.fs.symlink(dir + '/other', dir + '/store/shared');
      ctx.fs.writeFile(dir + '/swapped', bytes(''));
      return;
    }
    let swaps = 0;
    const swapAfter = (object, name, when) => {
      const call = object[name].bind(object);
      object[name] = (...args) => {
        const result = call(...args);
        if (when(...args) && swaps++ === 0) { ctx.fs.writeFile(dir + '/ready', bytes('')); until(dir + '/swapped'); }
        return result;
      };
    };
    if (role === 'opened') swapAfter(ctx.fds, 'open', (path, options) => options.directory === true);
    if (role === 'changed') swapAfter(ctx, 'syscall', (request) => request.op === 'fd-chmod');
    const put = (at, value) => { new Uint8Array(ctx.memory().buffer, at, value.length).set(bytes(value)); return [at, value.length]; };
    const result = pnpmImports(ctx).pnpm_fs.grant_directory_mode_beneath(...put(1024, dir + '/store/shared/files'), ...put(64, dir + '/store'), 0o2070);
    const own = ctx.fs.exists(dir + '/moved') ? dir + '/moved' : dir + '/store/shared';
    ctx.fs.writeFile(dir + '/result', bytes(JSON.stringify({ result, swaps, own: mode(own + '/files'), other: mode(dir + '/other/files') })));
  } } };
}
`;

export default async function (ctx) {
  const { run, write, read, assert, npmName, kernel } = ctx;
  const host = await read(`/node_modules/${npmName}/host/pnpm-host.mjs`);
  assert.equal(host.split('export function createImports').length, 2);
  const home = '/node_modules/@cert/directory-modes';
  await write(`${home}/package.json`, JSON.stringify({ name: '@cert/directory-modes', version: '1.0.0', type: 'module', slicc: { abi: 'wasi', commands: { 'directory-modes': { wasm: 'probe.wasm', imports: 'probe.mjs' } } } }));
  await write(`${home}/probe.wasm`, PROGRAM);
  await write(`${home}/probe.mjs`, host.replace('export function createImports', 'function pnpmImports') + probe);
  const [major, minor, patch] = kernel.version.split('.').map(Number);
  const bound = major > 1 || minor > 205 || (minor === 205 && patch >= 13);
  const ENOTSUP = 58;
  const ELOOP = 32;
  for (const [role, when] of Object.entries(SWAPS)) {
    const dir = `/tmp/directory-modes/${role}`;
    const made = await run(['bash', '-c', `mkdir -p ${dir}/store/shared/files ${dir}/other/files && chmod 755 ${dir}/store/shared/files ${dir}/other/files`], { cwd: '/tmp' });
    assert.equal(made.status, 0, report(made));
    const swaps = bound && role !== 'granted';
    const [granted, swapped] = await Promise.all([
      run(['directory-modes', dir, role], { cwd: '/tmp' }),
      swaps ? run(['directory-modes', dir, 'swap'], { cwd: '/tmp' }) : { status: 0 },
    ]);
    assert.deepEqual([granted.status, swapped.status], [0, 0], `a parent replaced ${when}: ${report(granted)}`);
    const expected = !bound ? { result: ENOTSUP, own: '755', other: '755' } : swaps ? { result: ELOOP, own: '755', other: '755' } : { result: 0, own: '2775', other: '755' };
    const { swaps: seen, ...found } = JSON.parse(await read(`${dir}/result`));
    assert.deepEqual(found, expected, `slicc-kernel ${kernel.version}, a parent replaced ${when}: the mode of the store's own directory and of the other one`);
    assert.equal(seen > 0, swaps, 'the parent was replaced at that moment');
  }
  await run(['rm', '-rf', '/tmp/directory-modes', '/node_modules/@cert'], { cwd: '/' });
  console.log(`directory-modes: ${bound ? 'pnpm changes the mode of the directory it opened, and takes the change back when a parent is replaced' : 'this kernel cannot tie a mode change to an open directory, so pnpm changes nothing'}`);
}
