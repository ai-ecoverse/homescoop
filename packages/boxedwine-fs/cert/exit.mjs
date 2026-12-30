import { boot, spawn, write } from '../../boxedwine/cert/lib/engine.mjs';
import { program } from './lib/pe32.mjs';

const WINE = '/opt/wine/bin/wine';
const ROWS = [
  { code: 60, socket: true, ldap: true },
  { code: 7, socket: true, ldap: true },
  { code: 0, socket: true, ldap: true },
  { code: 37, ldap: true },
  { code: 9, socket: true },
];

export default async function (ctx) {
  const { assert } = ctx;
  await boot(ctx);
  for (const row of ROWS) {
    const what = `a program ${row.ldap ? 'with' : 'without'} wldap32.dll exits with ${row.code} ${row.socket ? 'after' : 'without'} a socket`;
    assert.equal(await write(ctx, '/home/username/exit.exe', [...program(row)]), 0);
    const run = await spawn(ctx, [WINE, 'exit.exe']);
    assert.equal(run.code, row.code, `${what}, and got ${run.code}`);
    const shell = await spawn(ctx, ['/bin/busybox', 'sh', '-c', `${WINE} exit.exe; echo status=$?`]);
    assert.equal(shell.stdout, `status=${row.code}\n`, `${what}, to a shell in the guest`);
    console.log(what);
  }
}
