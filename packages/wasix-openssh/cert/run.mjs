#!/usr/bin/env node
/**
 * host-node cert for wasix-openssh.
 *
 *   node packages/wasix-openssh/cert/run.mjs --tarball <package.tgz>
 *
 * Starts (on the HOST):
 *   1. ephemeral OpenSSH sshd (temp host/user keys, loopback)
 *   2. cert/none-auth-server.py (paramiko; accepts auth method none)
 *   3. a seeded bare git repo under the work dir (clone/push over sshd)
 * Then boots slicc-kernel's Node entry with an uplink that routes those
 * peers, installs the package tarball, and runs cert/*.mjs specs
 * (excluding this file).
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  chmodSync,
  existsSync,
  statSync,
} from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { ptySession } from '../../../scripts/browser-cert/context.mjs';

/** Bridge a fakeUplink peer conn to a host TCP service (sshd / none-auth). */
function tcpProxy(host, port) {
  return (conn) => {
    const sock = net.connect({ host, port });
    const fail = (err) => {
      try {
        conn.end?.();
      } catch {
        /* ignore */
      }
      sock.destroy(err);
    };
    sock.on('error', fail);
    sock.on('connect', () => {
      void (async () => {
        try {
          for (;;) {
            const piece = await conn.read();
            if (!piece) break;
            if (!sock.write(Buffer.from(piece))) await new Promise((r) => sock.once('drain', r));
          }
        } catch (e) {
          fail(e);
        } finally {
          sock.end();
        }
      })();
      sock.on('data', (buf) => {
        try {
          conn.write(buf);
        } catch (e) {
          fail(e);
        }
      });
      sock.on('end', () => {
        try {
          conn.end?.();
        } catch {
          /* ignore */
        }
      });
    });
  };
}

const PUBLISHED = '10.6.0-16';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const tarball = opt('--tarball');
const only = opt('--only')?.split(',');
if (!tarball) {
  console.error('usage: run.mjs --tarball <package.tgz> [--kernel <npm spec>] [--only <spec.mjs,…>]');
  process.exit(2);
}

const meta = JSON.parse(readFileSync(join(here, 'meta.json'), 'utf8'));
const kernelSpec = opt('--kernel') ?? meta.kernel;
const work = mkdtempSync(join(tmpdir(), 'wasix-openssh-cert-'));
const children = [];

function sh(cmd, argv, o = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', ...o });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${argv.join(' ')} failed: ${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

function freePort() {
  return new Promise((res, rej) => {
    const probe = net.createServer();
    probe.on('error', rej);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => res(port));
    });
  });
}

function cleanup() {
  for (const c of children) {
    try {
      c.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  rmSync(work, { recursive: true, force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

async function main() {
  console.log(`== wasix-openssh cert: ${resolve(tarball)} on ${kernelSpec}`);
  const extract = join(work, 'pkg');
  mkdirSync(extract, { recursive: true });
  sh('tar', ['xzf', resolve(tarball), '-C', extract]);
  const pkg = join(extract, 'package');
  if (!existsSync(join(pkg, 'bin/ssh.wasm'))) {
    throw new Error('package lacks bin/ssh.wasm — host-build must succeed first');
  }

  // --- host sshd (publickey) ---
  const sshdDir = join(work, 'sshd');
  mkdirSync(sshdDir, { recursive: true });
  const hostKey = join(sshdDir, 'host_ed25519');
  const userKey = join(sshdDir, 'id_ed25519');
  sh('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', hostKey, '-q']);
  sh('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', userKey, '-q']);
  const authKeys = join(sshdDir, 'authorized_keys');
  writeFileSync(authKeys, readFileSync(`${userKey}.pub`));
  chmodSync(authKeys, 0o600);
  const sshdConfig = join(sshdDir, 'sshd_config');
  const sshdPort = await freePort();
  const pidFile = join(sshdDir, 'sshd.pid');
  writeFileSync(
    sshdConfig,
    [
      `Port ${sshdPort}`,
      'ListenAddress 127.0.0.1',
      `HostKey ${hostKey}`,
      `PidFile ${pidFile}`,
      'UsePAM no',
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'PubkeyAuthentication yes',
      `AuthorizedKeysFile ${authKeys}`,
      'StrictModes no',
      'Subsystem sftp internal-sftp',
      '',
    ].join('\n'),
  );
  const sshdBin = sh('bash', ['-c', 'command -v sshd || echo /usr/sbin/sshd']).trim();
  const sshdVersion = /OpenSSH_(\d+)\.(\d+)/.exec(spawnSync(sshdBin, ['-V'], { encoding: 'utf8' }).stderr)?.slice(1).map(Number) ?? [0, 0];
  console.log(`== host sshd ${sshdBin}: OpenSSH ${sshdVersion.join('.')}`);
  const plain = readFileSync(sshdConfig, 'utf8');
  writeFileSync(sshdConfig, `${plain}PerSourcePenalties no\n`);
  if (spawnSync(sshdBin, ['-t', '-f', sshdConfig]).status !== 0) writeFileSync(sshdConfig, plain);
  // High port + privsep off: unprivileged sshd on CI runners (no sudo).
  const sshd = spawn(sshdBin, ['-f', sshdConfig, '-D', '-e'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(sshd);
  sshd.stderr.on('data', (c) => process.stderr.write(c));
  await new Promise((r) => setTimeout(r, 400));
  if (sshd.exitCode !== null) {
    throw new Error(`sshd exited early with ${sshd.exitCode}`);
  }

  // --- none-auth server ---
  const paramikoServer = (name, ...extra) => new Promise((resolvePort, reject) => {
    const none = spawn('python3', [join(here, 'none-auth-server.py'), '--host', '127.0.0.1', '--port', '0', '--host-key', join(work, `${name}_host_rsa`), ...extra], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(none);
    let buf = '';
    const t = setTimeout(() => reject(new Error('none-auth-server: no PORT=')), 60000);
    none.stdout.on('data', (c) => {
      buf += c;
      const m = buf.match(/PORT=(\d+)/);
      if (m) {
        clearTimeout(t);
        resolvePort(Number(m[1]));
      }
    });
    none.stderr.on('data', (c) => process.stderr.write(c));
    none.on('exit', (code) => {
      clearTimeout(t);
      reject(new Error(`none-auth-server exited ${code}`));
    });
  });
  const nonePort = await paramikoServer('none');
  const password = 'cert pass-word';
  const passwordPort = await paramikoServer('password', '--password', password);

  // --- host bare git repo (clone/push over sshd) ---
  const xferDir = join(work, 'xfer');
  mkdirSync(xferDir, { recursive: true });
  const seedDir = join(work, 'seed');
  const bareDir = join(work, 'bare.git');
  mkdirSync(seedDir, { recursive: true });
  sh('git', ['-c', 'init.defaultBranch=main', 'init'], { cwd: seedDir });
  writeFileSync(join(seedDir, 'README'), 'wasix-openssh cert seed\n');
  sh('git', ['-c', 'user.email=cert@example.com', '-c', 'user.name=cert', 'add', 'README'], {
    cwd: seedDir,
  });
  sh('git', ['-c', 'user.email=cert@example.com', '-c', 'user.name=cert', 'commit', '-m', 'seed'], {
    cwd: seedDir,
  });
  sh('git', ['clone', '--bare', seedDir, bareDir]);
  console.log(`== host sshd :${sshdPort}, none-auth :${nonePort}, bare ${bareDir}`);

  // --- kernel ---
  const nm = join(work, 'nm');
  mkdirSync(nm);
  sh('npm', [
    'install',
    '--prefix',
    nm,
    '--no-fund',
    '--no-audit',
    '--silent',
    kernelSpec,
    'wabt@1.0.39',
    ...(meta.needsInstall || meta.needs || []),
  ]);
  const kernelRoot = join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  const { createNodeKernel } = await import(pathToFileURL(join(kernelRoot, 'dist/node.js')).href);
  // Published package ships dist/ only; exports map "./testing" → dist/testing.js.
  const { fakeUplink } = await import(pathToFileURL(join(kernelRoot, 'dist/testing.js')).href);

  const second = { port: 0 };
  const uplink = fakeUplink({
    names: {
      'sshd.cert.internal': ['100.64.1.10'],
      'none.cert.internal': ['100.64.1.11'],
      'ca.cert.internal': ['100.64.1.12'],
      'password.cert.internal': ['100.64.1.13'],
    },
    routes: { prefixes: ['100.64.0.0/10'] },
    peers: {
      '100.64.1.10:22': tcpProxy('127.0.0.1', sshdPort),
      '100.64.1.11:22': tcpProxy('127.0.0.1', nonePort),
      '100.64.1.12:22': (conn) => tcpProxy('127.0.0.1', second.port)(conn),
      '100.64.1.13:22': tcpProxy('127.0.0.1', passwordPort),
    },
  });

  const kernel = await createNodeKernel({ network: { uplink } });
  const copyTree = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copyTree(p, `${dest}/${e}`);
      else await kernel.writeFile(`${dest}/${e}`, readFileSync(p));
    }
  };
  for (const need of meta.needs || []) {
    await copyTree(join(nm, 'node_modules', need), `/node_modules/${need}`);
  }
  await copyTree(pkg, '/node_modules/@ai-ecoverse/wasix-openssh');

  // Seed ~/.ssh with the user key for publickey tests.
  await kernel.writeFile('/root/.ssh/id_ed25519', readFileSync(userKey));
  await kernel.writeFile('/root/.ssh/id_ed25519.pub', readFileSync(`${userKey}.pub`));
  // writeFile defaults to 0644; OpenSSH rejects open private keys — chmod via coreutils.
  const chmod = await kernel.run(['chmod', '700', '/root/.ssh'], {
    cwd: '/root',
    env: {},
  });
  if (chmod.status !== 0) throw new Error(`chmod .ssh: ${chmod.stderr}`);
  const chmodKey = await kernel.run(['chmod', '600', '/root/.ssh/id_ed25519'], {
    cwd: '/root',
    env: {},
  });
  if (chmodKey.status !== 0) throw new Error(`chmod id_ed25519: ${chmodKey.stderr}`);

  // sshd authenticates a real host account; the guest must pass that name.
  const hostUser = sh('bash', ['-lc', 'id -un']).trim();

  // Guest ssh_config so scp/sftp/git share the same identity options.
  await kernel.writeFile(
    '/root/.ssh/config',
    [
      'Host sshd.cert.internal',
      `  User ${hostUser}`,
      '  IdentityFile /root/.ssh/id_ed25519',
      '  IdentitiesOnly yes',
      '  StrictHostKeyChecking accept-new',
      '  UserKnownHostsFile /root/.ssh/known_hosts',
      '',
      'Host none.cert.internal',
      '  User user',
      '  StrictHostKeyChecking no',
      '  UserKnownHostsFile /dev/null',
      '',
    ].join('\n'),
  );
  await kernel.run(['chmod', '600', '/root/.ssh/config'], {
    cwd: '/root',
    env: {},
  });

  // Root's home from the kernel's passwd (wasix-sysroot -20+: OpenSSH's ~ is
  // getpwuid()'s pw_dir, and HOME agrees); before -20 the cert faked /root.
  const guestEnv = {};
  const publishedDirs = {};
  const published = async (name, revision = PUBLISHED) => {
    if (!publishedDirs[revision]) {
      const dir = join(work, 'published', revision);
      mkdirSync(dir, { recursive: true });
      const tgz = sh('npm', ['pack', '--silent', '--pack-destination', dir, `@ai-ecoverse/wasix-openssh@${revision}`]).trim().split('\n').pop();
      sh('tar', ['xzf', join(dir, tgz), '-C', dir]);
      const version = JSON.parse(readFileSync(join(dir, 'package/package.json'), 'utf8')).version;
      if (version !== revision) throw new Error(`the published control is ${version}, not ${revision}`);
      for (const f of readdirSync(join(dir, 'package/bin')))
        await kernel.writeFile(`/tmp/published/${revision}/${f.replace(/\.wasm$/, '')}`, readFileSync(join(dir, 'package/bin', f)), { mode: 0o755 });
      publishedDirs[revision] = `/tmp/published/${revision}`;
    }
    return `${publishedDirs[revision]}/${name}`;
  };
  const ctx = {
    assert,
    work,
    sshdPort,
    sshdVersion,
    nonePort,
    password,
    freePort,
    hostUser,
    hostXfer: xferDir,
    hostBare: bareDir,
    // ssh://user@host/abs/path → absolute path on the sshd host.
    gitUrl: `ssh://${hostUser}@sshd.cert.internal${bareDir}`,
    hostKeyPub: readFileSync(`${hostKey}.pub`, 'utf8').trim(),
    published,
    startSecondSshd: async (certificate) => {
      const config = join(sshdDir, 'second_config');
      const file = join(sshdDir, 'host_ed25519-cert.pub');
      writeFileSync(file, certificate);
      second.port = await freePort();
      writeFileSync(
        config,
        readFileSync(sshdConfig, 'utf8')
          .replace(/^Port .*$/m, `Port ${second.port}`)
          .replace(/^PidFile .*$/m, `PidFile ${join(sshdDir, 'second.pid')}\nHostCertificate ${file}`),
      );
      const child = spawn(sshdBin, ['-f', config, '-D', '-e'], { stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      child.stderr.on('data', (c) => process.stderr.write(c));
      await new Promise((r) => setTimeout(r, 1000));
      if (child.exitCode !== null) throw new Error(`the second sshd exited early with ${child.exitCode}`);
    },
    run: (argv, o = {}) =>
      kernel.run(argv, {
        cwd: o.cwd || '/root',
        env: { ...guestEnv, ...(o.env || {}) },
        stdin: o.stdin,
      }),
    pty: (argv, o = {}) =>
      ptySession(kernel, argv, {
        ...o,
        cwd: o.cwd || '/root',
        env: { ...guestEnv, TERM: 'xterm-256color', ...(o.env || {}) },
      }),
    writeFile: (path, data, options) => kernel.writeFile(path, data, options),
    readFile: path => kernel.readFile(path),
    nodeModules: join(nm, 'node_modules'),
    // wasix-openssh 10.6.0-6 (wasix-sysroot -22): users, host keys, the package.
    pkgDir: pkg,
    addUser: (o) => kernel.users.add(o),
    authorize: (pub) => appendFileSync(authKeys, `${pub.trim()}\n`),
    runAs: (user, argv, o = {}) =>
      kernel.run(argv, { cwd: o.cwd || '/', env: o.env || {}, stdin: o.stdin, ...(user !== 'root' && { user }) }),
  };

  let failed = 0;
  const all = readdirSync(here).filter((f) => f.endsWith('.mjs') && f !== 'run.mjs').sort();
  const unknown = (only ?? []).filter((f) => !all.includes(f));
  if (unknown.length) throw new Error(`no such spec: ${unknown.join(', ')}`);
  for (const spec of only ?? all) {
    try {
      await (await import(pathToFileURL(join(here, spec)).href)).default(ctx);
      console.log(`PASS cert/${spec}`);
    } catch (e) {
      failed = 1;
      console.log(`FAIL cert/${spec}\n${e.stack}`);
    }
  }
  try {
    await kernel.terminate();
  } catch {
    /* ignore */
  }
  process.exit(failed);
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
