export const SINCE = '1.206.0';
export const COMMANDS = ['python3', 'python', 'pip', 'pip3'];

export function loopKernel({ assert, kernel }) {
  const version = String(kernel?.version ?? '');
  const m = /^(\d+)\.(\d+)\.\d+/.exec(version);
  assert.ok(m, `the cert kernel's version ${JSON.stringify(version)} is not x.y.z`);
  const checks = Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 206);
  return { version, checks, limit: checks ? 10 : 2 };
}

export function assertEntries({ assert, installed }) {
  const m = installed?.[0] ?? {};
  const commands = m.slicc?.commands ?? {};
  const without = COMMANDS.filter((c) => commands[c]?.loopSignals !== true);
  assert.deepEqual(without, [], `${m.name}@${m.version}: the ${without.join(', ')} command entries set no "loopSignals": true, so slicc-kernel ${SINCE} leaves their loops without signal checks`);
}
