import { readFileSync } from 'node:fs';

export const kernelOptions = { users: 'enforce' };

export default async function ({ assert, kernel, kernelVersion, run, wasm }) {
  const baseline = process.env.R45_BASELINE === '1';
  const stub = kernelVersion === '1.195.23';
  assert.ok(stub || kernelVersion === '1.195.29', kernelVersion);
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(wasm)));
  assert.equal(imports.some(i => i.module === 'slicc' && i.name === 'posix_spawn1'), !baseline);
  const check = async (args, lines, options = {}) => {
    const r = await run(['r45', ...args], { cwd: '/tmp', ...options });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual(r.stdout.trimEnd().split('\n'), lines);
    console.log(r.stdout.trimEnd());
  };
  const exit = name => `${name}: child exit 7`;
  const refused = (name, errno) => `${name}: ${errno} no-child=1`;
  const { name, uid } = await kernel.users.add({ name: 'spawn-a' });
  const lines = stub ? ['setsid', 'newgroup', 'group', 'mask'].map(n => refused(n, 'ENOSYS')) : [
    `setsid child: sid=pid ${baseline ? 0 : 1}`, exit('setsid'),
    `newgroup child: pgid=pid ${baseline ? 0 : 1}`, exit('newgroup'),
    'group child: pgid=parent-group 1', exit('group'),
    `mask child:${baseline ? '' : ' 1 31 40 64'}`, exit('mask'),
  ];
  for (const [n, e] of [['schedparam', 'ENOTSUP'], ['scheduler', 'ENOTSUP'], ['unknown', 'EINVAL']]) {
    lines.push(baseline ? exit(n) : refused(n, stub ? 'ENOSYS' : e));
  }
  lines.push(exit('zero'), exit('hint'));
  if (stub) lines.push(exit('null'), refused('sigdef', 'ENOSYS'), 'system: ENOSYS');
  else if (!baseline) lines.push(exit('null'), 'sigdef child: default', exit('sigdef'),
    'inherit-disposition child: ignored', exit('inherit-disposition'), refused('missing-group', 'EPERM'),
    'inherit-mask child: 12', exit('inherit-mask'), 'empty-mask child:', exit('empty-mask'), 'system: exit 7');
  await check(baseline ? ['baseline'] : stub ? ['stub'] : [], lines, { user: name });
  if (!baseline && !stub) {
    const b = await kernel.users.add({ name: 'spawn-b' });
    await check(['ids', String(uid), String(b.uid)], [
      `inherit-ids child: ${uid}:${b.uid}/${uid}:${b.uid}`, exit('inherit-ids'),
      `ids child: ${uid}:${uid}/${uid}:${uid}`, exit('ids'), 'ids parent: unchanged 1',
    ]);
  }
}
