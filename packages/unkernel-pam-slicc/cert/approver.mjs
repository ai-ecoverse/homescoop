import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { boot, fetchPinned, json, pin, root, scratch, sdk, tarballArg, unpack } from '../../unkernel/cert/lib/unkernel.mjs';

const PAM_SUCCESS = 0;
const PAM_AUTH_ERR = 7;
const PAM_AUTHINFO_UNAVAIL = 9;
const PAM_ERROR_MSG = 3;
const FRAME_MAX = 65536;
const DENIED = 'sudo: approval denied';
const EXPIRED = 'sudo: the request expired';
const WITHDRAWN = 'sudo: the request was withdrawn';
const GONE = 'slicc: the approver went away';
const UNCLEAR = "slicc: the approver's reply was not understood";
const WAITING = 'slicc: waiting for approval in the browser…';
const DIR = '/usr/local/libexec/pam-slicc-cert';
const DRIVER = `${DIR}/pam-driver`;
const MODULE = `${DIR}/pam_slicc.so`;
const TTY = 'pts/"9"\\ \x01';
const FIELDS = ['v', 'op', 'service', 'user', 'ruser', 'rhost', 'tty', 'uid', 'euid', 'gid', 'pid', 'ppid', 'sid', 'started', 'ppidStarted', 'sidStarted', 'stdin', 'cwd', 'argv', 'env'];
const KEPT = { TERM: 'xterm-256color', LANG: 'C.UTF-8', SLICC_TAB: 'tab-7', SLICC_HOST: 'host-3', SLICC_AGENT: 'agent-1' };
const DROPPED = { SLICC_TOKEN: 'for-nobody', GITHUB_TOKEN: 'ghp_for-nobody', SUDO_ASKPASS: '/bin/false', LC_ALL: 'C' };
const GUESTS = { debian: 'aarch64-linux-gnu', alpine: 'aarch64-linux-musl' };
const TARGETS = { 'aarch64-linux-gnu': 'aarch64-linux-gnu.2.17', 'aarch64-linux-musl': 'aarch64-linux-musl' };
const PAM_SUDO = ['#%PAM-1.0', 'auth       required   pam_slicc.so', '@include common-account', '@include common-session-noninteractive', ''].join('\n');
const SUDOERS = ['Defaults timestamp_timeout=0', 'Defaults passwd_tries=1', ''].join('\n');
const WRITE = 'mkdir -p "$(dirname "$1")" && cat > "$1" && chown root:root "$1" && chmod "$2" "$1"';

const here = join(root, 'packages/unkernel-pam-slicc');
const pkg = unpack(tarballArg(), 'pam-slicc-approver');
const manifest = json(join(pkg, 'package.json'));
const port = manifest.slicc.unkernel.vsockPort;
assert.equal(port, 7117, 'slicc.unkernel.vsockPort is the module default port=7117');
console.log(`== ${manifest.name}@${manifest.version}`);

const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'unkernel-pam-slicc', '--json'], { encoding: 'utf8' }));
const work = scratch('pam-slicc-approver-build');
process.on('exit', () => {
  rmSync(work, { recursive: true, force: true });
  rmSync(dirname(pkg), { recursive: true, force: true });
});
const zig = await toolchain();
const include = await pamHeaders();
const built = Object.fromEntries(Object.values(GUESTS).map((triple) => [triple, tools(triple)]));

async function toolchain() {
  const host = { 'linux-x64': ['x86_64-linux', 'linux_x64'], 'darwin-arm64': ['aarch64-macos', 'macos_arm64'] }[`${process.platform}-${process.arch}`];
  assert.ok(host, `the recipe pins no zig for ${process.platform}-${process.arch}`);
  const v = recipe.toolchain.zig;
  const tar = await fetchPinned({ url: `https://ziglang.org/download/${v}/zig-${host[0]}-${v}.tar.xz`, sha256: recipe.toolchain[`zig_sha256_${host[1]}`] });
  mkdirSync(join(work, 'zig'));
  execFileSync('tar', ['-xJf', tar, '-C', join(work, 'zig'), '--strip-components=1']);
  return join(work, 'zig', 'zig');
}

async function pamHeaders() {
  execFileSync('tar', ['-xJf', await fetchPinned(pin('unkernel-pam-slicc')), '-C', work]);
  return join(work, readdirSync(work).find((d) => d.startsWith('Linux-PAM-')), 'libpam/include');
}

function cc(...args) {
  const cache = join(work, 'cache');
  execFileSync(zig, ['cc', ...args], { env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: cache, ZIG_LOCAL_CACHE_DIR: cache }, stdio: ['ignore', 'inherit', 'inherit'] });
}

function tools(triple) {
  const out = join(work, triple);
  mkdirSync(out);
  cc('-target', TARGETS[triple], '-shared', '-fPIC', '-O2', '-Wl,-soname,libpam.so.0', '-o', join(out, 'libpam.so.0'), join(here, 'src/libpam-stub.c'));
  cc('-target', TARGETS[triple], '-O2', '-Wall', '-Wextra', '-Werror', `-I${include}`, '-dynamic', '-rdynamic', '-o', join(out, 'pam-driver'), join(here, 'cert/pam-driver.c'), ...(triple.endsWith('-gnu') ? ['-ldl'] : []));
  return { dir: out, stub: readFileSync(join(out, 'libpam.so.0')), driver: readFileSync(join(out, 'pam-driver')) };
}

function mutant(name, edits) {
  let src = readFileSync(join(here, 'src/pam_slicc.c'), 'utf8');
  for (const [from, to] of edits) {
    assert.equal(src.split(from).length, 2, `mutant ${name}: src/pam_slicc.c has ${JSON.stringify(from)} exactly once`);
    src = src.split(from).join(to);
  }
  const file = join(work, `mutant-${name}.c`);
  const so = join(work, `mutant-${name}.so`);
  writeFileSync(file, src);
  const triple = 'aarch64-linux-musl';
  cc('-target', TARGETS[triple], '-shared', '-fPIC', '-O2', '-Wall', '-Wextra', '-Werror', '-fvisibility=hidden', `-I${include}`, '-s', '-Wl,-soname,pam_slicc.so', '-o', so, file, join(built[triple].dir, 'libpam.so.0'));
  return readFileSync(so);
}

function frame(value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
}

function padded(size, value) {
  const open = JSON.stringify({ ...value, pad: '' });
  const body = `${open.slice(0, -2)}${'x'.repeat(size - Buffer.byteLength(open))}"}`;
  assert.equal(Buffer.byteLength(body), size);
  return frame(body);
}

function session(conn) {
  const reader = conn.readable.getReader();
  const writer = conn.writable.getWriter();
  let pending = Buffer.alloc(0);
  let ended = false;
  let wake = () => {};
  const gone = (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      pending = Buffer.concat([pending, Buffer.from(value)]);
      wake();
    }
    ended = true;
    wake();
    return Date.now();
  })();
  return {
    remotePort: conn.remotePort,
    gone,
    async frame() {
      for (;;) {
        if (pending.length >= 4 && pending.length >= 4 + pending.readUInt32BE(0)) {
          const body = pending.subarray(4, 4 + pending.readUInt32BE(0));
          pending = pending.subarray(4 + body.length);
          return JSON.parse(body.toString('utf8'));
        }
        if (ended) return null;
        await new Promise((resolve) => {
          wake = resolve;
        });
      }
    },
    send(value) {
      return writer.write(frame(value));
    },
    raw(bytes) {
      return writer.write(bytes);
    },
    close: () => conn.close(),
    reset: () => conn.reset(),
  };
}

function parse(stdout) {
  const out = { msgs: [] };
  for (const line of stdout.replace(/\r/g, '').split('\n')) {
    const [key, ...rest] = line.split(' ');
    if (key === 'msg') out.msgs.push([Number(rest[0]), rest.slice(1).join(' ').replace(/\\x([0-9a-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))]);
    else if (key === 'rc' || key === 'ms') out[key] = Number(rest[0]);
    else if (key === 'probe' || key === 'sigint' || key === 'ids') out[key] = rest.join(' ');
  }
  if (typeof out.rc !== 'number') throw new Error(`pam-driver printed no rc: ${stdout}`);
  return out;
}

async function onPty(vm, file, args, opts) {
  const pty = await vm.spawn(file, args, { ...opts, pty: true });
  const decoder = new TextDecoder();
  let stdout = '';
  for await (const chunk of pty.output) stdout += decoder.decode(chunk, { stream: true });
  const end = await pty.ended;
  return { stdout, stderr: '', exitCode: end.type === 'exit' ? end.code : null };
}

function within(promise, ms, what) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: still running after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}

async function guest(api, distro) {
  const image = await fetchPinned(pin(`slicc-${distro}`));
  const box = await boot(api, { distro: image });
  const g = { ...box, distro, triple: GUESTS[distro], sessions: [], approve: null };
  box.vm.vsock.listen(port, (conn) => {
    const s = session(conn);
    g.sessions.push(s);
    const approve = g.approve;
    s.done = (async () => {
      s.request = await s.frame();
      if (s.request && approve) await approve(s, s.request);
      else s.close();
    })().catch((error) => {
      s.error = error;
    });
  });
  const put = async (path, bytes, mode) => {
    const r = await box.vm.exec('sh', ['-c', WRITE, 'sh', path, mode], { user: 'root', input: bytes });
    assert.equal(r.exitCode, 0, `write ${path}: ${r.stderr}`);
  };
  g.put = put;
  await put(DRIVER, built[g.triple].driver, '4755');
  if (distro === 'alpine') await put('/usr/lib/libpam.so.0', built[g.triple].stub, '0644');
  await put(MODULE, readFileSync(join(pkg, manifest.slicc.unkernel.pam[g.triple])), '0644');
  const ids = await box.run('id -u user; id -g user', 'root');
  [g.uid, g.gid] = ids.stdout.trim().split('\n').map(Number);
  return g;
}

async function attempt(g, { module = MODULE, opts = [], args = [], user = 'user', env = {}, cwd = '/tmp', pty = false, approve = allow } = {}) {
  g.approve = approve;
  const from = g.sessions.length;
  const argv = ['--service', 'sudo', '--user', 'root', '--ruser', 'user', ...opts, module, ...args];
  const ran = await within(pty ? onPty(g.vm, DRIVER, argv, { user, env, cwd }) : g.vm.exec(DRIVER, argv, { user, env, cwd }), 120000, `pam-driver ${args.join(' ')}`);
  if (ran.exitCode !== 0) throw new Error(`pam-driver ${argv.join(' ')}: exit ${ran.exitCode}: ${ran.stderr}${ran.stdout}`);
  const sessions = g.sessions.slice(from);
  for (const s of sessions) {
    await within(s.done, 60000, 'the approver');
    if (s.error) throw s.error;
  }
  return { ...parse(ran.stdout), argv: [DRIVER, ...argv], sessions };
}

async function allow(s) {
  await s.send({ op: 'reply', answer: 'allow' });
  s.close();
}

async function procOf(g, pid) {
  const r = await g.run(`cat /proc/${pid}/stat`, 'root');
  const fields = r.stdout.slice(r.stdout.lastIndexOf(')') + 2).trim().split(' ');
  return { ppid: Number(fields[1]), sid: Number(fields[3]), started: Number(fields[19]) };
}

function deniedBy(r, rc, last, what) {
  assert.notEqual(r.rc, PAM_SUCCESS, `fails closed: ${what} returned PAM_SUCCESS`);
  assert.equal(r.rc, rc, `${what}: rc ${r.rc}, msgs ${JSON.stringify(r.msgs)}`);
  assert.deepEqual(r.msgs.at(-1), [PAM_ERROR_MSG, last], `${what}: says ${JSON.stringify(last)}`);
}

const CASES = {
  async allow(g, module) {
    let proc;
    const r = await attempt(g, {
      module,
      opts: ['--tty', TTY],
      env: { ...KEPT, ...DROPPED },
      approve: async (s, req) => {
        const self = await procOf(g, req.pid);
        proc = { self, parent: await procOf(g, self.ppid), leader: await procOf(g, self.sid) };
        await s.send({ op: 'info', text: WAITING });
        await allow(s);
      },
    });
    assert.equal(r.rc, PAM_SUCCESS, `an allow reply is PAM_SUCCESS: rc ${r.rc}, msgs ${JSON.stringify(r.msgs)}`);
    assert.deepEqual(r.msgs, [[PAM_ERROR_MSG, WAITING]], 'the info frame before the reply is shown, as PAM_ERROR_MSG');
    assert.equal(r.ids, `${g.uid} 0`, 'the driver runs as sudo does: the user, effective root');
    assert.equal(r.sessions.length, 1);
    const [{ remotePort, request: req }] = r.sessions;
    assert.ok(remotePort >= 600 && remotePort <= 1023, `it dials from a reserved port (600 to 1023), not ${remotePort}`);
    assert.deepEqual(Object.keys(req), FIELDS, 'the request has the documented fields, in order');
    assert.deepEqual(
      { ...req, pid: 0 },
      {
        v: 1, op: 'auth', service: 'sudo', user: 'root', ruser: 'user', rhost: null, tty: TTY,
        uid: g.uid, euid: 0, gid: g.gid, pid: 0, ppid: proc.self.ppid, sid: proc.self.sid,
        started: proc.self.started, ppidStarted: proc.parent.started, sidStarted: proc.leader.started,
        stdin: 'none', cwd: '/tmp', argv: r.argv, env: KEPT,
      },
      'the request: PAM items, ids, /proc start times, cwd, argv as JSON, and only TERM, LANG, SLICC_TAB, SLICC_HOST and SLICC_AGENT of the environment',
    );
  },

  async nonAllow(g, module) {
    const replies = [
      ['deny', { op: 'reply', answer: 'deny' }, DENIED],
      ['deny with text', { op: 'reply', answer: 'deny', text: 'sudo: not now' }, 'sudo: not now'],
      ...['Allow', 'ALLOW', 'allow ', ' allow', 'allowed', 'deny', ''].map((answer) => [`answer ${JSON.stringify(answer)}`, { op: 'reply', answer }, DENIED]),
    ];
    for (const [what, reply, last] of replies) {
      const r = await attempt(g, { module, approve: async (s) => (await s.send(reply), s.close()) });
      deniedBy(r, PAM_AUTH_ERR, last, what);
    }
  },

  async malformed(g, module) {
    for (const bytes of MALFORMED) {
      const r = await attempt(g, { module, approve: async (s) => (await s.raw(frame(bytes)), s.close()) });
      deniedBy(r, PAM_AUTH_ERR, UNCLEAR, `the reply ${JSON.stringify(bytes.toString('latin1'))}`);
    }
  },

  async wellFormed(g, module) {
    for (const bytes of WELL_FORMED) {
      const r = await attempt(g, { module, approve: async (s) => (await s.raw(frame(bytes)), s.close()) });
      assert.equal(r.rc, PAM_SUCCESS, `the reply ${JSON.stringify(bytes)} is an allow: rc ${r.rc}, msgs ${JSON.stringify(r.msgs)}`);
    }
    const shown = String.raw`caf\u00e9 \ud83d\ude00 \"q\" \\ \/ \b\f\r\t\n.`;
    let r = await attempt(g, {
      module,
      approve: async (s) => {
        await s.raw(frame(`{"op":"info","text":"${shown}"}`));
        await allow(s);
      },
    });
    assert.deepEqual(r.msgs, [[PAM_ERROR_MSG, JSON.parse(`"${shown}"`)]], 'info text is decoded as JSON');
    r = await attempt(g, { module, approve: async (s) => (await s.send({ op: 'reply', answer: 'deny', text: 'é'.repeat(600) }), s.close()) });
    deniedBy(r, PAM_AUTH_ERR, 'é'.repeat(511), 'a deny with 1200 bytes of text, shown up to 1023 bytes on a character boundary');
  },

  async eof(g, module) {
    const half = frame({ op: 'reply', answer: 'allow' });
    const ends = [
      ['EOF after the request', async (s) => s.close()],
      ['a reset after the request', async (s) => s.reset()],
      ['EOF in a frame header', async (s) => (await s.raw(Buffer.from([0, 0])), s.close())],
      ['EOF inside an allow frame', async (s) => (await s.raw(half.subarray(0, half.length - 3)), s.close())],
      ['EOF after an info frame', async (s) => (await s.send({ op: 'info', text: WAITING }), s.close())],
      ['EOF after an info frame with an answer', async (s) => (await s.send({ op: 'info', answer: 'allow' }), s.close())],
    ];
    for (const [what, approve] of ends) {
      const r = await attempt(g, { module, approve });
      deniedBy(r, PAM_AUTHINFO_UNAVAIL, GONE, what);
      assert.ok(r.ms < 60000, `${what}: returns at once, not at the timeout (${r.ms} ms)`);
    }
  },

  async timeout(g, module) {
    const r = await attempt(g, {
      module,
      args: ['timeout=1'],
      approve: async (s) => {
        for (let i = 0; i < 3; i++) {
          await sleep(200);
          await s.send({ op: 'info', text: 'slicc: still waiting' }).catch(() => {});
        }
        await s.gone;
      },
    });
    deniedBy(r, PAM_AUTH_ERR, EXPIRED, 'no reply within timeout=1');
    assert.ok(r.ms >= 1000 && r.ms < 30000, `it gives up after the timeout, info frames or not (${r.ms} ms)`);
  },

  async oversize(g, module) {
    const big = [
      ['a 65537-byte allow frame', padded(FRAME_MAX + 1, { op: 'reply', answer: 'allow' })],
      ['a 65537-byte info frame', padded(FRAME_MAX + 1, { op: 'info', text: WAITING })],
      ['a 4 GiB frame header', Buffer.from([0xff, 0xff, 0xff, 0xff])],
    ];
    for (const [what, bytes] of big) {
      const r = await attempt(g, {
        module,
        approve: async (s) => {
          s.raw(bytes).catch(() => {});
          await s.gone;
        },
      });
      deniedBy(r, PAM_AUTHINFO_UNAVAIL, GONE, what);
    }
    const r = await attempt(g, {
      module,
      approve: async (s) => {
        await s.raw(padded(FRAME_MAX, { op: 'reply', answer: 'allow' }));
        s.close();
      },
    });
    assert.equal(r.rc, PAM_SUCCESS, `a 65536-byte allow frame, the largest, is PAM_SUCCESS: rc ${r.rc}`);
  },

  async euid(g, module) {
    const r = await attempt(g, { module, opts: ['--euid-user'] });
    assert.equal(r.probe, 'bind', 'with CAP_NET_BIND_SERVICE the caller could bind a reserved vsock port, so only the euid check keeps it from dialling');
    assert.equal(r.ids, `${g.uid} ${g.uid}`);
    assert.ok(r.rc !== PAM_SUCCESS && r.sessions.length === 0, `fails closed: euid ${g.uid} dialled the approver (${r.sessions.length} connection(s)) or returned PAM_SUCCESS (rc ${r.rc})`);
    assert.equal(r.rc, PAM_AUTHINFO_UNAVAIL);
    assert.deepEqual(r.msgs, []);
  },

  async bindCap(g, module) {
    const r = await attempt(g, { module, opts: ['--no-bind-cap'], args: ['debug'] });
    assert.equal(r.probe, 'eacces', 'root without CAP_NET_BIND_SERVICE cannot bind a reserved vsock port');
    assert.ok(r.rc !== PAM_SUCCESS && r.sessions.length === 0, `fails closed: without a reserved port it dialled (${r.sessions.length}) or returned PAM_SUCCESS (rc ${r.rc})`);
    assert.equal(r.rc, PAM_AUTHINFO_UNAVAIL);
    assert.deepEqual(r.msgs, [[PAM_ERROR_MSG, `pam_slicc: no approver on vsock port ${port}: Permission denied`]]);
  },

  async noApprover(g, module) {
    const r = await attempt(g, { module, args: [`port=${port + 1}`, 'debug'] });
    assert.notEqual(r.rc, PAM_SUCCESS, 'fails closed: no approver returned PAM_SUCCESS');
    assert.equal(r.rc, PAM_AUTHINFO_UNAVAIL);
    assert.equal(r.msgs.length, 1);
    assert.match(r.msgs[0][1], new RegExp(`^pam_slicc: no approver on vsock port ${port + 1}: `));
  },

  async signals(g, module) {
    for (const signal of ['INT', 'QUIT']) {
      let withdrawn;
      const r = await attempt(g, {
        module,
        args: ['timeout=20'],
        approve: async (s, req) => {
          const sent = Date.now();
          await g.run(`kill -${signal} ${req.pid}`, 'root');
          withdrawn = (await s.gone) - sent;
        },
      });
      deniedBy(r, PAM_AUTH_ERR, WITHDRAWN, `SIG${signal} while waiting`);
      assert.ok(r.ms < 20000, `SIG${signal} withdraws at once, not at the timeout (${r.ms} ms)`);
      assert.ok(withdrawn < 20000, `SIG${signal}: the module closed the connection (${withdrawn} ms)`);
      assert.equal(r.sigint, 'default blocked', `SIG${signal}: the caller's SIGINT disposition and mask are back`);
    }
  },

  async info(g, module) {
    const approve = async (s) => {
      await s.send({ op: 'info', text: WAITING });
      await allow(s);
    };
    let r = await attempt(g, { module, args: ['info=tty'], approve });
    assert.equal(r.rc, PAM_SUCCESS);
    assert.deepEqual(r.msgs, [], 'info=tty without a terminal shows no info lines');
    r = await attempt(g, { module, args: ['info=tty'], approve, pty: true });
    assert.equal(r.rc, PAM_SUCCESS);
    assert.deepEqual(r.msgs, [[PAM_ERROR_MSG, WAITING]], 'info=tty on a terminal shows them');
    assert.equal(r.sessions[0].request.stdin, 'tty');
  },
};

const MALFORMED = [
  '',
  'allow',
  '"allow"',
  'null',
  '[{"op":"reply","answer":"allow"}]',
  '{}',
  '{"op":"reply"}',
  '{"answer":"allow"}',
  '{"op":"Reply","answer":"allow"}',
  '{"op":"approve","answer":"allow"}',
  '{"op":["reply"],"answer":"allow"}',
  '{"op":"reply","answer":null}',
  '{"op":"reply","answer":true}',
  '{"op":"reply","answer":1}',
  '{"op":"reply","answer":["allow"]}',
  '{"op":"reply","answer":{"answer":"allow"}}',
  '{"op":"reply","answer":"allow","text":7}',
  '{"op":"reply","answer":"deny","answer":"allow"}',
  '{"op":"reply","op":"reply","answer":"allow"}',
  '{"op":"reply","answer":"allow"',
  '{"op":"reply","answer":"allow',
  '{"op":"reply","answer":"allow",}',
  '{"op":"reply" "answer":"allow"}',
  '{"op":"reply","answer":"allow"}}',
  '{"op":"reply","answer":"allow"} x',
  '{"op":"reply","answer":"allow"}{"op":"reply","answer":"allow"}',
  "{'op':'reply','answer':'allow'}",
  '{op:"reply",answer:"allow"}',
  '{"op":"reply","answer":"allow\\u0000"}',
  '{"op":"reply","answer":"allow\\ud800"}',
  '{"op":"reply","answer":"allow\\x"}',
  '{"op":"reply","answer":"allow\n"}',
  '{"op":"reply","answer":"allow","n":01}',
  '{"op":"reply","answer":"allow","n":1.}',
  '{"op":"reply","answer":"allow","n":+1}',
  '{"op":"reply","answer":"allow","b":tru}',
  `{"op":"reply","answer":"allow","x":${'['.repeat(40)}${']'.repeat(40)}}`,
  Buffer.concat([Buffer.from('{"op":"reply","answer":"allow","text":"'), Buffer.from([0xff]), Buffer.from('"}')]),
  Buffer.from('{"op":"reply","answer":"allow"}\0'),
].map((bytes) => Buffer.from(bytes));

const WELL_FORMED = [
  '{"answer":"allow","op":"reply"}',
  ' \t\r\n{ "op" : "reply" , "answer" : "allow" } \n',
  '{"\\u006fp":"reply","answer":"\\u0061llow"}',
  '{"op":"reply","answer":"allow","id":"r-1","n":-0.5e+3,"x":{"y":[1,true,false,null,"\\ud83d\\ude00",{}]}}',
  `{"op":"reply","answer":"allow","x":${'['.repeat(30)}${']'.repeat(30)}}`,
];

const MUTANTS = [
  ['nonAllow', 'a prefix match on allow', [['if (is(answer, "allow")) {', 'if (strncmp(got.answer, "allow", 5) == 0) {']]],
  ['malformed', 'bytes after the object are ignored', [['return j.p == j.end && r->fields[0].seen ? 0 : -1;', 'return r->fields[0].seen ? 0 : -1;']]],
  ['eof', 'EOF is PAM_SUCCESS', [['"slicc: the approver went away");\n      result = PAM_AUTHINFO_UNAVAIL;', '"slicc: the approver went away");\n      result = PAM_SUCCESS;']]],
  ['timeout', 'expiry is PAM_SUCCESS', [['"sudo: the request expired");\n      result = PAM_AUTH_ERR;', '"sudo: the request expired");\n      result = PAM_SUCCESS;']]],
  ['oversize', 'no frame limit', [['#define SLICC_FRAME_MAX 65536', '#define SLICC_FRAME_MAX 1048576']]],
  ['euid', 'no euid check', [['  if (geteuid() != 0) return PAM_AUTHINFO_UNAVAIL;\n', '']]],
  ['signals', 'a withdrawal is PAM_SUCCESS', [['"sudo: the request was withdrawn");\n      result = PAM_AUTH_ERR;', '"sudo: the request was withdrawn");\n      result = PAM_SUCCESS;']]],
];

async function sudo(g) {
  const dir = '/usr/lib/aarch64-linux-gnu/security';
  await g.put(`${dir}/pam_slicc.so`, readFileSync(join(pkg, manifest.slicc.unkernel.pam[g.triple])), '0644');
  await g.put('/etc/pam.d/sudo', PAM_SUDO, '0644');
  await g.put('/etc/sudoers.d/slicc', SUDOERS, '0440');
  assert.equal((await g.run('rm -f /etc/sudoers.d/kw-user', 'root')).exitCode, 0);
  const run = async (approve) => {
    g.approve = approve;
    const from = g.sessions.length;
    const ran = await within(g.vm.exec('sudo', ['id', '-u'], { user: 'user' }), 120000, 'sudo id -u');
    const sessions = g.sessions.slice(from);
    for (const s of sessions) {
      await within(s.done, 60000, 'the approver');
      if (s.error) throw s.error;
    }
    assert.equal(sessions.length, 1, `sudo asked the approver once: ${ran.stderr}`);
    return { ...ran, request: sessions[0].request };
  };
  const r = await run(allow);
  assert.deepEqual([r.exitCode, r.stdout], [0, '0\n'], `sudo id -u runs once allowed: ${r.stderr}`);
  const { service, user, ruser, uid, euid, argv, stdin } = r.request;
  assert.deepEqual({ service, user, ruser, uid, euid, argv, stdin }, { service: 'sudo', user: 'user', ruser: 'user', uid: g.uid, euid: 0, argv: ['sudo', 'id', '-u'], stdin: 'none' }, "sudo's request: PAM_USER and the caller are the user, effective root");
  const refused = (ran, said, what) => {
    assert.ok(ran.exitCode !== 0 && ran.stdout === '', `fails closed: sudo ran id after ${what}: exit ${ran.exitCode}, ${JSON.stringify(ran.stdout)}`);
    assert.ok(ran.stderr.includes(said), `sudo after ${what} says ${JSON.stringify(said)}: ${JSON.stringify(ran.stderr)}`);
  };
  refused(await run(async (s) => (await s.send({ op: 'reply', answer: 'deny' }), s.close())), DENIED, 'a deny');
  refused(await run(async (s) => (s.raw(padded(FRAME_MAX + 1, { op: 'reply', answer: 'allow' })).catch(() => {}), await s.gone)), GONE, 'a 65537-byte allow frame');
  refused(await run(async (s, req) => (await g.run(`kill -INT ${req.pid}`, 'root'), await s.gone)), WITHDRAWN, 'SIGINT');
  for (const bytes of MALFORMED) {
    refused(await run(async (s) => (await s.raw(frame(bytes)), s.close())), UNCLEAR, `the reply ${JSON.stringify(bytes.toString('latin1'))}`);
  }
  console.log(`ok ${g.distro} sudo: allow runs id; deny, an oversize allow, SIGINT and ${MALFORMED.length} malformed or unexpected replies don't`);
}

const api = await sdk();
for (const distro of Object.keys(GUESTS)) {
  const g = await guest(api, distro);
  for (const [name, check] of Object.entries(CASES)) {
    await check(g, MODULE);
    console.log(`ok ${distro} ${g.triple}/security/pam_slicc.so: ${name}`);
  }
  if (distro === 'debian') await sudo(g);
  if (distro === 'alpine') {
    for (const [name, what, edits] of MUTANTS) {
      const path = `${DIR}/mutant-${name}.so`;
      await g.put(path, mutant(name, edits), '0644');
      await assert.rejects(CASES[name](g, path), (err) => err instanceof assert.AssertionError && err.message.startsWith('fails closed:'), `NEGATIVE: the ${name} case passes a module where ${what}`);
      console.log(`ok NEGATIVE ${name}: fails a module where ${what}`);
    }
  }
  await g.stop();
}
console.log('unkernel-pam-slicc approver: PASS');
process.exit(0);
