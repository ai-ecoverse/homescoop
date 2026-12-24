import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LONG_AGO, REGISTRY, responder } from '../../wasi-pnpm/cert/lib/registry.mjs';
import { accounts, FILES, PREVIOUS, shell, versions } from './lib/versions.mjs';

const TEXT = 'for me';
const gpg = (pw = '') => `gpg --batch --yes --no-tty --trust-model always --pinentry-mode loopback --passphrase "${pw}"`;

function pack(files) {
  const dir = mkdtempSync(join(tmpdir(), 'gnupg-pack-'));
  try {
    for (const [name, bytes] of files) {
      const file = join(dir, 'package', name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      chmodSync(file, name.endsWith('.wasm') ? 0o755 : 0o644);
    }
    execFileSync('tar', ['-czf', 'package.tgz', 'package'], { cwd: dir });
    return readFileSync(join(dir, 'package.tgz'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export default async function ownInstall(ctx) {
  const { assert, npmName, run, serve } = ctx;
  const releases = [];
  for (const previous of PREVIOUS) releases.push({ previous, ...(await versions(ctx, previous)) });
  const [{ now, upstream }] = releases;
  const files = new Map();
  for (const f of FILES) files.set(f, await ctx.readBytes(`/node_modules/${npmName}/${f}`));
  const manifest = JSON.parse(files.get('package.json').toString('utf8'));
  const tgz = pack(files);
  await serve(responder({
    [npmName]: { [manifest.version]: { manifest, published: LONG_AGO, tgz: tgz.toString('base64'), integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` } },
  }));
  const [root, user] = await accounts(ctx, 'own');
  const [, other] = await accounts(ctx, 'other');
  const roots = `/node_modules/${npmName}`;
  const asRoot = shell(ctx, root, '/root/own');
  const { sh, ok } = shell(ctx, user, `${user.home}/keys`);
  const agent = async ({ ok: ask }, what) => {
    const [, pid, version] = /^D (\d+)\nOK\nD (\S+)\nOK\n$/.exec(await ask('gpg-connect-agent --no-autostart "GETINFO pid" "GETINFO version" /bye')) ?? [];
    assert.ok(pid, `${what}: a gpg-agent answers`);
    const [program, args] = (await ask(`readlink /proc/${pid}/exe; tr '\\0' ' ' < /proc/${pid}/cmdline`)).split('\n');
    return { pid, version, program, args };
  };
  const works = async (s, what, pw = '') => {
    const out = await s.ok(`${gpg(pw)} -u own@example.org -o ~/own.sig -b ~/own.txt && gpg --batch --verify ~/own.sig ~/own.txt 2>/dev/null && ${gpg(pw)} -r own@example.org -o ~/own.gpg -e ~/own.txt && ${gpg(pw)} -o - -d ~/own.gpg 2>/dev/null`);
    assert.equal(out, TEXT, `${what}: signs, verifies, encrypts and decrypts`);
  };
  const setUp = (s, home, pw) => s.ok(`mkdir -m 700 ${home}; printf '%s' "${TEXT}" > ~/own.txt; ${gpg(pw)} --quick-gen-key "Own <own@example.org>" default default never 2>/dev/null`);
  const lists = (s) => s.ok('gpgconf --list-components && gpgconf --list-dirs');
  const hide = async (from, to) => assert.deepEqual(await run(['mv', from, to], { cwd: roots }), { status: 0, stdout: '', stderr: '' }, `mv ${from} ${to}`);

  try {
    await setUp(asRoot, '/root/own', 'root pw');
    await works(asRoot, 'root', 'root pw');
    const current = await agent(asRoot, 'root');
    assert.deepEqual([current.program, current.version], [`${roots}/bin/gpg-agent.wasm`, upstream], "root's gpg starts root's gpg-agent");
    const listed = { root: await lists(asRoot), user: await lists(shell(ctx, user, '/tmp')) };
    assert.match(listed.root, /^gpg:OpenPGP:\/usr\/bin\/gpg$/m);
    assert.match(listed.root, /^gpg-agent:Private Keys:\/usr\/bin\/gpg-agent$/m);
    await asRoot.ok('gpgconf --kill gpg-agent');
    const last = releases.at(-1);
    await last.old();
    await works(asRoot, `root on ${last.previous}`, 'root pw');
    const before = await agent(asRoot, `root on ${last.previous}`);
    assert.deepEqual({ ...current, pid: 0 }, { ...before, pid: 0 }, `root's gpg starts the same command as in ${last.previous}`);
    assert.deepEqual({ root: await lists(asRoot), user: await lists(shell(ctx, user, '/tmp')) }, listed, `with root's installation, gpgconf names the same programs as in ${last.previous}, for root and for a user`);
    await asRoot.ok('gpgconf --kill gpg-agent');
    await now();

    await ok(`npm install -g ${npmName}@${manifest.version} --registry ${REGISTRY}`);
    await hide('package.json', 'package.json.off');
    await ok('[ ! -e /usr/bin/gpg-agent ]');
    const own = (await ok(`type -p gpg; cd ~/.local/share/pnpm/global/v11/*-*/node_modules/${npmName}/bin && pwd -P`)).trim().split('\n');
    assert.equal(own[0], `${user.home}/.local/share/pnpm/bin/gpg`);
    const bin = own[1];
    const mine = async (what) => {
      const a = await agent({ ok }, what);
      assert.deepEqual([a.program, a.version], [`${bin}/gpg-agent.wasm`, upstream], `${what}: the gpg-agent is the one from the user's own installation`);
      return a;
    };
    const made = await sh(`mkdir -m 700 ${user.home}/keys; printf '%s' "${TEXT}" > ~/own.txt; ${gpg('pw')} --quick-gen-key "Own <own@example.org>" default default never`);
    assert.equal(made.status, 0, `only a user has it: gpg makes a key with its own gpg-agent: ${made.stderr}`);
    await works({ ok }, 'only a user has it', 'pw');
    const first = await mine('only a user has it');
    assert.match(first.args, /^gpg-agent --homedir \S+ (?:--use-standard-socket )?--daemon $/, 'and has the same command line as before');
    for (const start of ['gpg-connect-agent /bye', 'gpgconf --launch gpg-agent', 'gpg-agent --daemon']) {
      await ok('gpgconf --kill gpg-agent');
      assert.equal((await sh('gpg-connect-agent --no-autostart /bye')).stderr, 'gpg-connect-agent: no gpg-agent running in this session\n', `${start}: gpgconf --kill gpg-agent stopped it`);
      await ok(`${start}; for i in {1..100}; do gpg-connect-agent --no-autostart /bye 2>/dev/null; [ -S ${user.home}/keys/S.gpg-agent ] && break; sleep 0.1; done`);
      await mine(start);
    }
    const programs = await ok('gpgconf --list-components');
    for (const [name, program] of [['gpg:OpenPGP', 'gpg'], ['gpg-agent:Private Keys', 'gpg-agent']]) {
      assert.ok(programs.includes(`${name}:${bin}/${program}.wasm\n`), `gpgconf names the user's own ${program}: ${programs}`);
    }
    assert.match(await ok(`GNUPGHOME=~/keys ${bin}/gpg.wasm --version`), new RegExp(`^gpg \\(GnuPG\\) ${upstream.replaceAll('.', '\\.')}$`, 'm'));
    await hide('package.json.off', 'package.json');

    for (const { previous, oldUpstream, old } of releases) {
      const what = `root has ${previous}`;
      await old();
      await ok('gpgconf --kill gpg-agent');
      await works({ ok }, what, 'pw');
      await mine(what);
      await works(asRoot, `${what}, as root`, 'root pw');
      const theirs = await agent(asRoot, what);
      assert.deepEqual([theirs.program, theirs.version], [`${roots}/bin/gpg-agent.wasm`, oldUpstream], `${what}: root's gpg still uses root's gpg-agent`);
      await asRoot.ok('gpgconf --kill gpg-agent');

      await ok(`gpgconf --kill gpg-agent; /usr/bin/${gpg('pw')} -u own@example.org -o ~/own.sig -b ~/own.txt`);
      const shared = await agent({ ok }, what);
      assert.deepEqual([shared.program, shared.version], [`${roots}/bin/gpg-agent.wasm`, oldUpstream], `${what}: the user can run root's gpg too, and it starts root's gpg-agent`);
      const next = await sh(`${gpg('pw')} -u own@example.org -o ~/own.sig -b ~/own.txt`);
      assert.equal(next.status, 0, next.stderr);
      if (oldUpstream === upstream) {
        assert.equal((await agent({ ok }, what)).pid, shared.pid, `${what}: an agent of the same GnuPG version goes on`);
      } else {
        assert.match(next.stderr, /^gpg: gpg-agent 2\.4\.9 was older than gpg \S+ and has been restarted; passphrases have to be entered again$/m, `${what}: the user's gpg replaces root's older gpg-agent`);
        await mine(`${what}, after the restart`);
      }
      await works({ ok }, `${what}, after both`, 'pw');
    }
    await ok('gpgconf --kill gpg-agent');
    await now();

    const shared = '/tmp/own-shared';
    await asRoot.ok(`mkdir -m 1777 ${shared} && chmod 1777 ${shared}`);
    await ok(`cp ${bin}/gpg.wasm ${shared}/gpg.wasm`);
    await shell(ctx, other, '/tmp').ok(`cp ${roots}/bin/gpg-agent.wasm ${shared}/gpg-agent.wasm && chmod 755 ${shared}/gpg-agent.wasm`);
    await ok(`${shared}/${gpg('pw').replace('gpg', 'gpg.wasm')} -u own@example.org -o ~/own.sig -b ~/own.txt`);
    assert.equal((await agent({ ok }, 'a gpg in a shared folder')).program, `${roots}/bin/gpg-agent.wasm`, "gpg doesn't start a gpg-agent that another user put beside it");
    await asRoot.ok(`rm -rf ${shared}`);
    await ok('gpgconf --kill gpg-agent');

    await ok(`npm remove -g ${npmName}; hash -r; [ "$(type -p gpg)" = /usr/bin/gpg ]`);
    await works({ ok }, "back on root's installation", 'pw');
    const back = await agent({ ok }, "back on root's installation");
    assert.equal(back.program, `${roots}/bin/gpg-agent.wasm`);
    await ok('gpgconf --kill gpg-agent; rm -rf ~/keys ~/own.*');
    await asRoot.ok('rm -rf /root/own /root/own.*');
  } finally {
    await now();
    await run(['rm', '-f', 'package.json.off'], { cwd: roots });
  }
  console.log(`own-install: a user's own installation works alone and beside root's ${PREVIOUS.join(' and ')}, always with its own gpg-agent; root's installation starts and lists the same programs as ${PREVIOUS.at(-1)}`);
}
