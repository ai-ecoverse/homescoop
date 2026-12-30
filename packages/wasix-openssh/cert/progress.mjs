import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const OLD = '10.7.0-1';

export default async function progress(ctx) {
  const { assert, hostUser, hostXfer, nodeModules, pty, published, run } = ctx;
  const remote = join(hostXfer, 'progress');
  rmSync(remote, { recursive: true, force: true });
  mkdirSync(remote, { recursive: true });
  const peer = `${hostUser}@sshd.cert.internal`;
  const options = '-o BatchMode=yes';
  const made = await run(['bash', '-c', 'head -c 300000 /dev/urandom > /tmp/meter.bin && sha256sum < /tmp/meter.bin']);
  assert.equal(made.status, 0, made.stderr);

  const old = await published('scp', OLD);
  const shown = async (scp, background) => {
    const name = `${scp === 'scp' ? 'new' : 'old'}-${background ? 'back' : 'front'}`;
    const t = await pty(['bash', '--norc', '--noediting', '-i'], {
      env: { PS1: '$ ' },
      timeoutMs: 60000,
      steps: [
        { expect: '\\$ ' },
        { write: `${scp} ${options} /tmp/meter.bin ${peer}:${remote}/${name}${background ? ' & wait $!' : ''}; echo "status $?"\n` },
        { expect: 'status \\d', timeoutMs: 40000 },
        { write: 'exit\n' },
      ],
    });
    assert.ok(!t.failedStep, `${name}: stuck at ${JSON.stringify(t.failedStep)}: ${t.out}`);
    assert.match(t.out, /status 0/, `${name}: ${t.out}`);
    assert.equal(readFileSync(join(remote, name)).length, 300000, name);
    return /meter\.bin +100% +293KB/.test(t.out);
  };
  const { version } = JSON.parse(readFileSync(join(nodeModules, '@ai-ecoverse/slicc-kernel/package.json'), 'utf8'));
  const [major, minor, patch] = version.split('.').map(Number);
  const foreground = major > 1 || minor > 227 || (minor === 227 && patch >= 3);
  assert.equal(await shown('scp', false), true, 'scp in the foreground draws its progress');
  assert.equal(await shown('scp', true), !foreground, `scp & draws no progress on a kernel that names the terminal's foreground job (slicc-kernel ${version})`);
  assert.equal(await shown(old, false), true, `${OLD} in the foreground draws its progress`);
  assert.equal(await shown(old, true), true, `${OLD} & draws its progress over the shell`);
  console.log(`progress (slicc-kernel ${version}): scp draws its progress in the foreground, and ${foreground ? 'none' : 'as before'} as a background job; ${OLD} always draws it`);
  rmSync(remote, { recursive: true, force: true });
}
