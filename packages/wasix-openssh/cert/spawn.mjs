import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const commands = ['ssh', 'scp', 'sftp', 'ssh-add', 'ssh-keygen'];
const spawners = ['ssh', 'scp', 'sftp'];
const spawning = ['function slicc.posix_spawn1', 'function slicc_tty.ioctl'];
const knownHosts = ['function slicc_fs.fd_chown', 'function wasi_snapshot_preview1.fd_sync', 'function wasi_snapshot_preview1.path_readlink', 'function wasix_32v1.chdir'];

function imports(dir, command) {
  const module = new WebAssembly.Module(readFileSync(join(dir, 'bin', `${command}.wasm`)));
  return WebAssembly.Module.imports(module).map(i => `${i.kind} ${i.module}.${i.name}`).sort();
}

export default async function spawn(ctx) {
  const { assert, hostKeyPub, hostXfer, nodeModules, pkgDir, readFile, run, work, writeFile } = ctx;
  const baseline = join(nodeModules, '@ai-ecoverse/wasix-openssh');
  assert.equal(JSON.parse(readFileSync(join(baseline, 'package.json'))).version, '10.6.0-13');
  for (const name of commands) {
    const old = imports(baseline, name);
    const current = imports(pkgDir, name);
    const added = current.filter(i => !old.includes(i));
    const removed = old.filter(i => !current.includes(i));
    console.log(`imports ${name}: added ${JSON.stringify(added)}, removed ${JSON.stringify(removed)}`);
    assert.deepEqual(removed, [], name);
    assert.deepEqual(added, spawners.includes(name) ? spawning : name === 'ssh-keygen' ? knownHosts : [], name);
  }

  const dir = `/tmp/${basename(work)}`;
  for (const name of spawners) {
    await writeFile(`${dir}/old/${name}`, readFileSync(join(baseline, 'bin', `${name}.wasm`)), { mode: 0o755 });
  }
  const probe = '/node_modules/cert-spawn-shell';
  const wat = fileURLToPath(new URL('./spawn-sh.wat', import.meta.url));
  const wasm = join(work, 'spawn-sh.wasm');
  execFileSync(join(nodeModules, '.bin/wat2wasm'), [wat, '-o', wasm]);
  await writeFile(`${probe}/sh.wasm`, readFileSync(wasm));
  await writeFile(`${probe}/package.json`, JSON.stringify({ name: 'cert-spawn-shell', version: '1.0.0', slicc: { abi: 'wasi', commands: { sh: { wasm: 'sh.wasm' } } } }));
  const host = 'sshd.cert.internal';
  const source = join(hostXfer, 'spawn.txt');
  const payload = 'scp and sftp spawn ssh\n';
  writeFileSync(source, payload);
  try {
    const shell = await run(['/bin/sh', '-c', 'exit 91']);
    assert.equal(shell.status, 7, `probe shell: ${JSON.stringify(shell)}`);
    assert.equal(shell.stderr.trim(), 'INT/QUIT default; SIGCHLD clear');
    for (const [label, bin, mask] of [['10.6.0-13', `${dir}/old/`, 'blocked'], ['candidate', '', 'clear']]) {
      const ssh = await run([`${bin}ssh`, '-vv', '-X', '-oForwardX11Trusted=no', '-oXAuthLocation=/bin/sh', host, 'exit 23'], { env: { DISPLAY: ':42' } });
      assert.equal(ssh.status, 23, ssh.stderr);
      assert.match(ssh.stderr, /xauth command: .* generate :42 /);
      const child = ssh.stderr.split(/\r?\n/).filter(line => line.startsWith('INT/QUIT '));
      assert.deepEqual(child, [`INT/QUIT default; SIGCHLD ${mask}`], ssh.stderr);
      assert.match(ssh.stderr, /untrusted X11 forwarding setup failed/);
      assert.doesNotMatch(ssh.stderr, /x11_get_proto: .* list /);
      console.log(`${label} system() child: ${child[0]}; helper exit 7, remote exit ${ssh.status}`);

      for (const tool of ['scp', 'sftp']) {
        const dest = `${dir}/${label}-${tool}`;
        const env = { CERT_HOST_FILE: `${dest}.known` };
        const args = [`${bin}${tool}`, '-S', `${bin}ssh`, '-oBatchMode=yes', '-oUserKnownHostsFile=${CERT_HOST_FILE}'];
        const transfer = tool === 'scp'
          ? await run([...args, `${host}:${source}`, dest], { env })
          : await run([...args, '-b', '-', host], { env, stdin: `get ${source} ${dest}\nbye\n` });
        assert.equal(transfer.status, 0, `${tool}: ${transfer.stderr}`);
        assert.equal(Buffer.from(await readFile(dest)).toString(), payload);
        const known = Buffer.from(await readFile(env.CERT_HOST_FILE)).toString().trim().split(/\s+/);
        assert.deepEqual(known, [host, ...hostKeyPub.split(/\s+/).slice(0, 2)]);
        console.log(`${label} ${tool}: ssh used the inherited host-file path and transferred the expected bytes`);
      }
    }
  } finally {
    const cleanup = await run(['rm', '-rf', probe, dir]);
    assert.equal(cleanup.status, 0, cleanup.stderr);
  }
}
