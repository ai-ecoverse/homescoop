import { Sandbox, createInlineTransport, snapshots } from '@capsule-run/vpod';
import REGISTRY from './snapshots.json';
import ENGINE from './engine.json';

const enc = new TextEncoder();
const dec = new TextDecoder();
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_SESSION = 'default';
const DEFAULT_SNAPSHOT = 'vsnap-base:latest';
const DEFAULT_TIMEOUT = 120;
const MAX_TIMEOUT = 86400;
const GRACE_MS = 60000;
const PROBE_MS = 15000;
const TICK_MS = 1000;
const STOP_WAIT_MS = 15000;
const MAX_TRANSFER = 32 * 1024 * 1024;

const HELP = `vpod ${ENGINE.vpod}: a RISC-V Linux guest (Alpine) in WebAssembly

usage:
  vpod run [-n NAME] [-s SNAPSHOT] [-t SECS] [-i] [--fresh] [--json] COMMAND...
  vpod python [-n NAME] [-t SECS] [--json] [CODE...]
  vpod put [-n NAME] LOCAL GUEST
  vpod get [-n NAME] GUEST LOCAL
  vpod start [-n NAME] [-s SNAPSHOT] [--fresh]
  vpod stop [-n NAME] [--force]
  vpod ls [--json]
  vpod rm NAME... | --all
  vpod snapshots [--json]
  vpod pull SNAPSHOT
  vpod import NAME FILE|URL
  vpod clean [--snapshots] [--sessions]
  vpod info [--json]
  vpod --version

Every command runs in a named session (default "${DEFAULT_SESSION}"). The
session's machine is saved after each command and resumed by the next, so
files, the working directory and exported variables carry over. "vpod start"
keeps a session's machine running in the background, so its background
processes keep running between commands, until "vpod stop" saves it.
"-i" passes vpod's standard input to the command.

The first command downloads the snapshot (${DEFAULT_SNAPSHOT}, about 57 MiB)
and checks its sha256. The guest has no network.`;

class VpodError extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

class Deadline extends Error {}

function errno(e) {
  if (typeof e?.code === 'string') return e.code;
  return /\b(E[A-Z]{2,})\b/.exec(String(e?.message ?? e))?.[1] ?? '';
}

function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Deadline(`no answer within ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unbase64(text) {
  const s = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function mib(n) {
  return `${(n / 1048576).toFixed(1)} MiB`;
}

function shq(word) {
  return `'${String(word).replace(/'/g, `'\\''`)}'`;
}

function guestCommand(words) {
  return words.length === 1 ? words[0] : words.map(shq).join(' ');
}

function checkName(name, what) {
  if (!NAME_RE.test(name ?? '')) {
    throw new VpodError(`invalid ${what} ${JSON.stringify(name ?? '')}: use letters, digits, '.', '_' and '-'`, 2);
  }
  return name;
}

function parseArgs(argv, spec) {
  const flags = {};
  const rest = [];
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      i++;
      break;
    }
    if (spec.stopAtWord && rest.length) break;
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const key = eq > 0 ? a.slice(0, eq) : a;
    const name = spec.alias?.[key] ?? key;
    if (spec.values?.includes(name)) {
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined) throw new VpodError(`${a} needs a value`, 2);
      flags[name] = value;
    } else if (spec.bools?.includes(name) && eq < 0) {
      flags[name] = true;
    } else if (a.startsWith('-') && a !== '-') {
      throw new VpodError(`unknown option ${a}; see vpod --help`, 2);
    } else {
      rest.push(a);
    }
  }
  rest.push(...argv.slice(i));
  return { flags, rest };
}

function timeoutOf(value) {
  if (value === undefined) return DEFAULT_TIMEOUT;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TIMEOUT) throw new VpodError(`-t must be whole seconds from 1 to ${MAX_TIMEOUT}`, 2);
  return n;
}

function makeIo(ctx) {
  let chain = Promise.resolve();
  let closed = false;
  const put = (fd, text) => {
    if (!text) return;
    chain = chain.then(async () => {
      if (closed) return;
      try {
        await ctx.write(fd, text);
      } catch (e) {
        if (errno(e) === 'EPIPE') closed = true;
        else throw e;
      }
    });
  };
  return {
    out: (text) => put(1, text),
    err: (text) => put(2, text),
    flush: () => chain,
  };
}

function dirsOf(ctx) {
  const env = ctx.env;
  const home = env.HOME || '/root';
  const uid = ctx.sync.cred().euid;
  const state = `${env.XDG_STATE_HOME || `${home}/.local/state`}/vpod`;
  const runtime = env.XDG_RUNTIME_DIR?.startsWith('/') ? env.XDG_RUNTIME_DIR.replace(/\/+$/, '') || '/' : null;
  return {
    uid,
    sessions: `${state}/sessions`,
    cache: `${env.XDG_CACHE_HOME || `${home}/.cache`}/vpod/snapshots`,
    local: `${env.XDG_DATA_HOME || `${home}/.local/share`}/vpod/snapshots`,
    runtime,
    run: runtime ? `${runtime === '/' ? '' : runtime}/vpod` : `${state}/run`,
  };
}

async function mkdirp(ctx, dir) {
  await ctx.fs.mkdir(dir, { recursive: true, mode: 0o700 });
}

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

function unsafe(st, uid, type) {
  const mode = Number(st.mode ?? 0);
  if ((mode & S_IFMT) !== type) return type === S_IFDIR ? 'is not a directory' : 'is not a regular file';
  if (st.uid !== undefined && Number(st.uid) !== uid) return `belongs to uid ${st.uid}, not to you (uid ${uid})`;
  if (mode & 0o022) return `can be written by others (mode ${(mode & 0o7777).toString(8).padStart(4, '0')})`;
  return null;
}

async function owned(ctx, d, path, type) {
  let st;
  try {
    st = await ctx.fs.lstat(path);
  } catch (e) {
    if (errno(e) === 'ENOENT') return false;
    throw e;
  }
  const why = unsafe(st, d.uid, type);
  if (why) {
    const where = d.runtime ? `XDG_RUNTIME_DIR (${d.runtime})` : `${d.run}`;
    throw new VpodError(`refusing ${path}: it ${why}. vpod keeps live sessions only in a directory of yours that nobody else can write: fix or remove ${where}`);
  }
  return true;
}

async function runDir(ctx, d, create) {
  if (d.runtime && !(await owned(ctx, d, d.runtime, S_IFDIR))) {
    if (!create) return false;
    await mkdirp(ctx, d.runtime);
    await owned(ctx, d, d.runtime, S_IFDIR);
  }
  if (await owned(ctx, d, d.run, S_IFDIR)) return true;
  if (!create) return false;
  await mkdirp(ctx, d.run);
  return owned(ctx, d, d.run, S_IFDIR);
}

async function readJson(ctx, path) {
  let bytes;
  try {
    bytes = await ctx.fs.readFile(path);
  } catch (e) {
    if (errno(e) === 'ENOENT') return null;
    throw e;
  }
  try {
    return JSON.parse(dec.decode(bytes));
  } catch {
    return null;
  }
}

async function writeAtomic(ctx, path, data) {
  const tmp = `${path}.${ctx.pid}.tmp`;
  await ctx.fs.writeFile(tmp, data, { mode: 0o600 });
  await ctx.fs.rename(tmp, path);
}

async function rmQuiet(ctx, path) {
  try {
    await ctx.fs.rm(path);
  } catch (e) {
    if (errno(e) !== 'ENOENT') throw e;
  }
}

async function bootTime(ctx) {
  const up = Number.parseFloat(dec.decode(await ctx.fs.readFile('/proc/uptime')));
  return Math.round(Date.now() / 1000 - up);
}

async function alive(ctx, rec, boot) {
  if (!rec || !Number.isInteger(rec.pid) || Math.abs(Number(rec.boot) - boot) > 5) return false;
  try {
    const argv0 = dec.decode(await ctx.fs.readFile(`/proc/${rec.pid}/cmdline`)).split('\0')[0];
    return argv0 === 'vpod' || argv0.endsWith('/vpod');
  } catch {
    return false;
  }
}

function sessionFiles(d, name) {
  const base = `${d.sessions}/${name}`;
  return { meta: `${base}.json`, delta: `${base}.delta`, lock: `${base}.lock`, live: `${d.run}/${name}.json` };
}

async function takeLock(ctx, d, name, boot) {
  const { lock } = sessionFiles(d, name);
  await mkdirp(ctx, d.sessions);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const file = await ctx.open(lock, { write: true, create: true, exclusive: true, mode: 0o600 });
      await file.write(0, enc.encode(JSON.stringify({ pid: ctx.pid, boot })));
      await file.close();
      return;
    } catch (e) {
      if (errno(e) !== 'EEXIST') throw e;
    }
    const held = await readJson(ctx, lock);
    if (held === null) {
      const st = await ctx.fs.stat(lock).catch(() => null);
      if (st && Date.now() - Number(st.mtimeMs ?? 0) < 10000) break;
    } else if (await alive(ctx, held, boot)) {
      throw new VpodError(`session '${name}' is busy: vpod (pid ${held.pid}) is using it`);
    }
    await rmQuiet(ctx, lock);
  }
  throw new VpodError(`session '${name}' is busy`);
}

async function dropLock(ctx, d, name) {
  const { lock } = sessionFiles(d, name);
  const held = await readJson(ctx, lock);
  if (held?.pid === ctx.pid) await rmQuiet(ctx, lock);
}

async function liveInfo(ctx, d, name, boot) {
  if (!(await runDir(ctx, d, false))) return null;
  const { live } = sessionFiles(d, name);
  if (!(await owned(ctx, d, live, S_IFREG))) return null;
  const rec = await readJson(ctx, live);
  if (rec && (await alive(ctx, rec, boot))) return rec;
  await rmQuiet(ctx, live);
  return null;
}

function registryEntry(spec) {
  try {
    return snapshots.resolveSnapshot(REGISTRY.snapshots, spec);
  } catch {
    throw new VpodError(`unknown snapshot '${spec}'; "vpod snapshots" lists them`, 2);
  }
}

async function localSnapshot(ctx, d, spec) {
  if (!NAME_RE.test(spec)) return null;
  const meta = await readJson(ctx, `${d.local}/${spec}.json`);
  return meta ? { ...meta, id: spec, path: `${d.local}/${spec}.snap`, local: true } : null;
}

async function describeSnapshot(ctx, d, spec) {
  const local = await localSnapshot(ctx, d, spec);
  if (local) return local;
  const entry = registryEntry(spec);
  return { id: entry.id, sha256: entry.sha256, size: entry.size, url: entry.url, path: `${d.cache}/${entry.id}.snap`, local: false };
}

async function download(ctx, d, snap, io) {
  io.err(`vpod: downloading snapshot ${snap.id} (${mib(snap.size)}) from ${new URL(snap.url).host}\n`);
  await io.flush();
  let res;
  try {
    res = await ctx.fetch(snap.url);
  } catch (e) {
    throw new VpodError(`downloading ${snap.id} failed: ${e?.message ?? e}`);
  }
  if (!res.ok) throw new VpodError(`downloading ${snap.id} failed: HTTP ${res.status} ${res.statusText}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength !== snap.size) {
    throw new VpodError(`snapshot ${snap.id}: got ${bytes.byteLength} bytes, want ${snap.size}; nothing was cached`);
  }
  const got = await sha256(bytes);
  if (got !== snap.sha256) throw new VpodError(`snapshot ${snap.id}: sha256 mismatch (got ${got}, want ${snap.sha256}); nothing was cached`);
  await mkdirp(ctx, d.cache);
  await writeAtomic(ctx, snap.path, bytes);
  return bytes;
}

async function loadSnapshot(ctx, d, spec, io) {
  const snap = await describeSnapshot(ctx, d, spec);
  let bytes = null;
  try {
    bytes = await ctx.fs.readFile(snap.path);
  } catch (e) {
    if (errno(e) !== 'ENOENT') throw e;
  }
  if (bytes && (await sha256(bytes)) !== snap.sha256) {
    if (snap.local) throw new VpodError(`imported snapshot ${snap.id} changed on disk (its sha256 is not ${snap.sha256})`);
    await rmQuiet(ctx, snap.path);
    bytes = null;
  }
  if (!bytes) {
    if (snap.local) throw new VpodError(`imported snapshot ${snap.id} is missing: ${snap.path}`);
    bytes = await download(ctx, d, snap, io);
  }
  return { ...snap, spec, bytes };
}

async function engineTransport(ctx) {
  const pkg = ctx.env.VPOD_PACKAGE;
  if (!pkg) throw new VpodError('VPOD_PACKAGE is not set: run vpod as @ai-ecoverse/js-vpod installs it');
  const glue = await ctx.fs.readFile(`${pkg}/${ENGINE.glue}`);
  let coreModules;
  if (ENGINE.component) {
    coreModules = snapshots.coreModulesOf(await ctx.fs.readFile(`${pkg}/${ENGINE.component}`));
  } else {
    coreModules = {};
    for (const [name, path] of Object.entries(ENGINE.core)) coreModules[name] = await ctx.fs.readFile(`${pkg}/${path}`);
  }
  return createInlineTransport({ componentUrl: `data:text/javascript;base64,${base64(glue)}`, coreModules });
}

async function openSession(ctx, d, name, opts, io) {
  const files = sessionFiles(d, name);
  const meta = opts.fresh ? null : await readJson(ctx, files.meta);
  const resume = Boolean(meta) && (await ctx.fs.exists(files.delta));
  if (resume) {
    if (opts.snapshot) {
      const wanted = await describeSnapshot(ctx, d, opts.snapshot);
      if (wanted.id !== meta.snapshot.id) {
        throw new VpodError(`session '${name}' runs snapshot ${meta.snapshot.id}; use another -n, or --fresh to start it over on ${wanted.id}`);
      }
    }
    if (meta.engine !== ENGINE.interface) {
      throw new VpodError(`session '${name}' was saved by vpod ${meta.vpod}, whose engine this vpod can't resume; start it over with --fresh`);
    }
  }
  const snap = await loadSnapshot(ctx, d, resume ? meta.snapshot.spec : (opts.snapshot ?? DEFAULT_SNAPSHOT), io);
  if (resume && snap.sha256 !== meta.snapshot.sha256) {
    throw new VpodError(`session '${name}' was saved on another ${snap.id} (sha256 ${meta.snapshot.sha256}); start it over with --fresh`);
  }
  const options = { transport: await engineTransport(ctx), snapshot: { bytes: snap.bytes, name: `${snap.id}.snap` }, network: false };
  const sandbox = resume
    ? await Sandbox.resume({ id: name, snapshotId: snap.id, delta: await ctx.fs.readFile(files.delta) }, options)
    : await Sandbox.create(options);
  return { sandbox, snap, resumed: resume };
}

async function saveSession(ctx, d, name, session) {
  const files = sessionFiles(d, name);
  const delta = await session.sandbox.suspend();
  await mkdirp(ctx, d.sessions);
  await writeAtomic(ctx, files.delta, delta);
  const meta = {
    name,
    snapshot: { spec: session.snap.spec, id: session.snap.id, sha256: session.snap.sha256 },
    engine: ENGINE.interface,
    vpod: ENGINE.vpod,
    savedAt: new Date().toISOString(),
    deltaBytes: delta.byteLength,
  };
  await writeAtomic(ctx, files.meta, `${JSON.stringify(meta, null, 2)}\n`);
  return delta.byteLength;
}

async function shellAlive(sandbox) {
  try {
    const r = await within(sandbox.commands.run(':', { timeout: 2 }), PROBE_MS);
    return r.exitCode === 0;
  } catch {
    return false;
  }
}

async function execute(sandbox, req, io, signal) {
  if (req.op === 'python') {
    const r = await sandbox.code.run(req.code, { timeout: req.timeout });
    if (r.text) io.out(`${r.text}\n`);
    if (r.stderr) io.err(`${r.stderr}\n`);
    if (r.error) io.err(`${r.error}\n`);
    return { exitCode: r.error ? 1 : 0 };
  }
  const options = { timeout: req.timeout, signal, onStdout: io.out, onStderr: io.err };
  if (req.stdin !== undefined) options.stdin = req.stdin;
  let result;
  try {
    result = await within(sandbox.commands.run(req.command, options), req.timeout * 1000 + GRACE_MS);
  } catch (e) {
    if (e instanceof Deadline) return { stuck: true, exitCode: 124 };
    if (!signal?.aborted) throw e;
    return (await shellAlive(sandbox)) ? { exitCode: 130 } : { ended: true, exitCode: 130 };
  }
  if (!(await shellAlive(sandbox))) return { ended: true, exitCode: result.exitCode };
  return { exitCode: result.exitCode };
}

async function readStdin(ctx) {
  const chunks = [];
  const reader = ctx.stdin.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function lineReader(readable) {
  const reader = readable.getReader();
  let buf = '';
  const decoder = new TextDecoder();
  return async () => {
    for (;;) {
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        return line;
      }
      const { done, value } = await reader.read();
      if (done) {
        if (!buf) return null;
        const line = buf;
        buf = '';
        return line;
      }
      buf += decoder.decode(value, { stream: true });
    }
  };
}

function lineWriter(writable) {
  const writer = writable.getWriter();
  let chain = Promise.resolve();
  let broken = false;
  return {
    send(obj) {
      chain = chain.then(async () => {
        if (broken) return;
        try {
          await writer.write(enc.encode(`${JSON.stringify(obj)}\n`));
        } catch {
          broken = true;
        }
      });
      return chain;
    },
    async close() {
      await chain;
      try {
        await writer.close();
      } catch {
        broken = true;
      }
    },
  };
}

function onSignals(ctx, handler) {
  return Promise.all(['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => ctx.signals.on(s, () => handler(s))));
}

async function remote(ctx, rec, req, io) {
  let conn;
  try {
    conn = await ctx.net.connect({ host: '127.0.0.1', port: rec.port });
  } catch (e) {
    throw new VpodError(`live session '${req.name}' does not answer (${errno(e) || e?.message}); "vpod stop -n ${req.name} --force" ends it`);
  }
  const out = lineWriter(conn.writable);
  const next = lineReader(conn.readable);
  await out.send({ ...req, token: rec.token });
  await onSignals(ctx, () => out.send({ op: 'interrupt' }));
  try {
    for (;;) {
      const line = await next();
      if (line === null) throw new VpodError(`live session '${req.name}' closed the connection`);
      const msg = JSON.parse(line);
      if (msg.o) io.out(msg.o);
      if (msg.e) io.err(msg.e);
      if (msg.error) throw new VpodError(msg.error, msg.status ?? 1);
      if (msg.done) return msg;
    }
  } finally {
    await out.close();
    await conn.close().catch(() => {});
  }
}

function endedNote(name, resumed, live) {
  if (live) return `vpod: the guest's shell exited, which ends its machine; live session '${name}' is back where it was saved before "vpod start"\n`;
  if (resumed) return `vpod: the guest's shell exited, which ends its machine; session '${name}' is kept as it was before this command (if that happens again, "vpod run -n ${name} --fresh" starts it over)\n`;
  return `vpod: the guest's shell exited, which ends its machine; session '${name}' starts from the snapshot next time\n`;
}

async function local(ctx, d, name, opts, req, io) {
  const boot = await bootTime(ctx);
  await takeLock(ctx, d, name, boot);
  try {
    const session = await openSession(ctx, d, name, opts, io);
    const ac = new AbortController();
    await onSignals(ctx, () => ac.abort());
    const r = await execute(session.sandbox, req, io, ac.signal);
    if (r.stuck) {
      io.err(`vpod: the guest did not answer within ${req.timeout} s plus ${GRACE_MS / 1000} s; session '${name}' is kept as it was before this command\n`);
      return { ...r, exit: true };
    }
    if (r.ended) {
      io.err(endedNote(name, session.resumed, false));
      return { ...r, exit: true };
    }
    if (req.op === 'get' && r.exitCode === 0) r.data = req.collected();
    await saveSession(ctx, d, name, session);
    return r;
  } finally {
    await dropLock(ctx, d, name);
  }
}

async function dispatch(ctx, d, name, opts, req, io) {
  const boot = await bootTime(ctx);
  const rec = await liveInfo(ctx, d, name, boot);
  if (rec) {
    if (opts.fresh) throw new VpodError(`session '${name}' is live; "vpod stop -n ${name}" first`);
    if (opts.snapshot) {
      const wanted = await describeSnapshot(ctx, d, opts.snapshot);
      if (wanted.id !== rec.snapshot) throw new VpodError(`live session '${name}' runs snapshot ${rec.snapshot}`);
    }
    const wire = { ...req, name };
    if (wire.stdin instanceof Uint8Array) wire.stdin = { b64: base64(wire.stdin) };
    delete wire.collected;
    const msg = await remote(ctx, rec, wire, io);
    if (msg.ended) io.err(endedNote(name, true, true));
    if (msg.stuck) io.err(`vpod: the guest did not answer; live session '${name}' ended\n`);
    return { exitCode: msg.exitCode, data: msg.data };
  }
  return local(ctx, d, name, opts, req, io);
}

async function cmdRun(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, {
    values: ['-n', '-s', '-t'],
    bools: ['-i', '--fresh', '--json'],
    alias: { '--name': '-n', '--snapshot': '-s', '--timeout': '-t', '--stdin': '-i' },
    stopAtWord: true,
  });
  if (!rest.length) throw new VpodError('usage: vpod run [-n NAME] [-s SNAPSHOT] [-t SECS] [-i] [--fresh] [--json] COMMAND...', 2);
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  const opts = { snapshot: flags['-s'], fresh: flags['--fresh'] };
  const req = { op: 'run', command: guestCommand(rest), timeout: timeoutOf(flags['-t']) };
  if (flags['-i']) req.stdin = await readStdin(ctx);
  const started = Date.now();
  if (flags['--json']) {
    let stdout = '';
    let stderr = '';
    const quiet = { out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, flush: () => Promise.resolve() };
    const r = await dispatch(ctx, d, name, opts, req, quiet);
    io.out(`${JSON.stringify({ session: name, command: req.command, exitCode: r.exitCode, stdout, stderr, elapsedMs: Date.now() - started })}\n`);
    return r;
  }
  return dispatch(ctx, d, name, opts, req, io);
}

async function cmdPython(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, {
    values: ['-n', '-t'],
    bools: ['--json'],
    alias: { '--name': '-n', '--timeout': '-t' },
    stopAtWord: true,
  });
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  let code = rest.join(' ');
  if (!code && !(await ctx.isatty(0))) code = dec.decode(await readStdin(ctx));
  if (!code) throw new VpodError('usage: vpod python [-n NAME] [-t SECS] [--json] CODE...', 2);
  const req = { op: 'python', code, timeout: timeoutOf(flags['-t']) };
  if (flags['--json']) {
    let stdout = '';
    let stderr = '';
    const quiet = { out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, flush: () => Promise.resolve() };
    const r = await dispatch(ctx, d, name, {}, req, quiet);
    io.out(`${JSON.stringify({ session: name, exitCode: r.exitCode, stdout, stderr })}\n`);
    return r;
  }
  return dispatch(ctx, d, name, {}, req, io);
}

async function cmdPut(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '-t'], alias: { '--name': '-n', '--timeout': '-t' } });
  if (rest.length !== 2) throw new VpodError('usage: vpod put [-n NAME] LOCAL GUEST', 2);
  const [src, dst] = rest;
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  let bytes;
  try {
    bytes = await ctx.fs.readFile(ctx.resolve(src));
  } catch (e) {
    throw new VpodError(`${src}: ${errno(e) || e?.message}`);
  }
  if (bytes.byteLength > MAX_TRANSFER) throw new VpodError(`${src} is larger than ${mib(MAX_TRANSFER)}`);
  const req = {
    op: 'run',
    command: `mkdir -p -- "$(dirname -- ${shq(dst)})" && base64 -d > ${shq(dst)}`,
    timeout: timeoutOf(flags['-t']),
    stdin: enc.encode(base64(bytes)),
  };
  const r = await dispatch(ctx, d, name, {}, req, io);
  if (r.exitCode === 0) io.err(`vpod: ${src} -> ${name}:${dst} (${bytes.byteLength} bytes)\n`);
  return r;
}

async function cmdGet(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '-t'], alias: { '--name': '-n', '--timeout': '-t' } });
  if (rest.length !== 2) throw new VpodError('usage: vpod get [-n NAME] GUEST LOCAL', 2);
  const [src, dst] = rest;
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  let text = '';
  const capture = { out: (t) => { text += t; }, err: io.err, flush: io.flush };
  const req = { op: 'get', command: `base64 < ${shq(src)}`, timeout: timeoutOf(flags['-t']), collected: () => text };
  const r = await dispatch(ctx, d, name, {}, req, capture);
  if (r.exitCode !== 0) return r;
  const bytes = unbase64(r.data ?? text);
  const path = ctx.resolve(dst);
  const parent = path.slice(0, path.lastIndexOf('/')) || '/';
  await ctx.fs.mkdir(parent, { recursive: true });
  await ctx.fs.writeFile(path, bytes);
  io.err(`vpod: ${name}:${src} -> ${dst} (${bytes.byteLength} bytes)\n`);
  return r;
}

async function listSessions(ctx, d) {
  const boot = await bootTime(ctx);
  let names = [];
  try {
    names = (await ctx.fs.readdir(d.sessions)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  } catch (e) {
    if (errno(e) !== 'ENOENT') throw e;
  }
  const out = [];
  for (const name of names.sort()) {
    const files = sessionFiles(d, name);
    const meta = await readJson(ctx, files.meta);
    if (!meta) continue;
    const live = await liveInfo(ctx, d, name, boot);
    const lock = await readJson(ctx, files.lock);
    const busy = !live && (await alive(ctx, lock, boot));
    out.push({ name, snapshot: meta.snapshot.id, savedAt: meta.savedAt, deltaBytes: meta.deltaBytes, live: live ? live.pid : null, busy });
  }
  if (await runDir(ctx, d, false)) {
    for (const f of await ctx.fs.readdir(d.run)) {
      const name = f.endsWith('.json') ? f.slice(0, -5) : null;
      if (!name || !NAME_RE.test(name) || out.some((s) => s.name === name)) continue;
      const live = await liveInfo(ctx, d, name, boot);
      if (live) out.push({ name, snapshot: live.snapshot, savedAt: null, deltaBytes: 0, live: live.pid, busy: false });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function cmdLs(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { bools: ['--json'] });
  const list = await listSessions(ctx, d);
  if (flags['--json']) {
    io.out(`${JSON.stringify(list)}\n`);
    return { exitCode: 0 };
  }
  for (const s of list) {
    const state = s.live ? `live, pid ${s.live}` : s.busy ? 'busy' : 'saved';
    io.out(`${s.name}\t${s.snapshot}\t${mib(s.deltaBytes)}\t${s.savedAt ?? '-'}\t${state}\n`);
  }
  return { exitCode: 0 };
}

async function removeSession(ctx, d, name, boot) {
  const files = sessionFiles(d, name);
  if (await liveInfo(ctx, d, name, boot)) throw new VpodError(`session '${name}' is live; "vpod stop -n ${name}" first`);
  await takeLock(ctx, d, name, boot);
  await rmQuiet(ctx, files.delta);
  await rmQuiet(ctx, files.meta);
  await rmQuiet(ctx, files.lock);
}

async function cmdRm(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { bools: ['--all'] });
  const boot = await bootTime(ctx);
  const names = flags['--all'] ? (await listSessions(ctx, d)).map((s) => s.name) : rest;
  if (!names.length && !flags['--all']) throw new VpodError('usage: vpod rm NAME... | --all', 2);
  for (const name of names) {
    checkName(name, 'session name');
    if (!(await ctx.fs.exists(sessionFiles(d, name).meta))) throw new VpodError(`no session '${name}'`);
  }
  for (const name of names) {
    await removeSession(ctx, d, name, boot);
    io.err(`vpod: removed session '${name}'\n`);
  }
  return { exitCode: 0 };
}

async function cmdSnapshots(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { bools: ['--json'] });
  const rows = [];
  for (const e of REGISTRY.snapshots) {
    const cached = await ctx.fs.exists(`${d.cache}/${e.id}.snap`);
    rows.push({ id: e.id, name: e.name, tag: e.tag, memory: e.memory_label, size: e.size, sha256: e.sha256, cached, imported: false, description: e.description });
  }
  try {
    for (const f of (await ctx.fs.readdir(d.local)).filter((x) => x.endsWith('.json')).sort()) {
      const meta = await readJson(ctx, `${d.local}/${f}`);
      if (meta) rows.push({ id: f.slice(0, -5), size: meta.size, sha256: meta.sha256, cached: true, imported: true, source: meta.source });
    }
  } catch (e) {
    if (errno(e) !== 'ENOENT') throw e;
  }
  if (flags['--json']) {
    io.out(`${JSON.stringify(rows)}\n`);
    return { exitCode: 0 };
  }
  for (const r of rows) {
    const where = r.imported ? 'imported' : r.cached ? 'cached' : '-';
    io.out(`${r.id}\t${r.imported ? '-' : `${r.name}:${r.tag}`}\t${r.memory ?? '-'}\t${mib(r.size)}\t${where}\n`);
  }
  return { exitCode: 0 };
}

async function cmdPull(ctx, d, argv, io) {
  const { rest } = parseArgs(argv, {});
  if (rest.length !== 1) throw new VpodError('usage: vpod pull SNAPSHOT', 2);
  const snap = await loadSnapshot(ctx, d, rest[0], io);
  io.err(`vpod: ${snap.id} is cached (${mib(snap.bytes.byteLength)}, sha256 ${snap.sha256})\n`);
  return { exitCode: 0 };
}

async function cmdImport(ctx, d, argv, io) {
  const { rest } = parseArgs(argv, {});
  if (rest.length !== 2) throw new VpodError('usage: vpod import NAME FILE|URL', 2);
  const [name, src] = rest;
  checkName(name, 'snapshot name');
  let bytes;
  if (/^https?:\/\//.test(src)) {
    const res = await ctx.fetch(src);
    if (!res.ok) throw new VpodError(`downloading ${src} failed: HTTP ${res.status} ${res.statusText}`);
    bytes = new Uint8Array(await res.arrayBuffer());
  } else {
    try {
      bytes = await ctx.fs.readFile(ctx.resolve(src));
    } catch (e) {
      throw new VpodError(`${src}: ${errno(e) || e?.message}`);
    }
  }
  const digest = await sha256(bytes);
  await mkdirp(ctx, d.local);
  await writeAtomic(ctx, `${d.local}/${name}.snap`, bytes);
  await writeAtomic(ctx, `${d.local}/${name}.json`, `${JSON.stringify({ sha256: digest, size: bytes.byteLength, source: src }, null, 2)}\n`);
  io.err(`vpod: imported ${name} (${mib(bytes.byteLength)}, sha256 ${digest}); boot it with: vpod run -s ${name} --fresh -n ${name} uname -a\n`);
  return { exitCode: 0 };
}

async function cmdClean(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { bools: ['--snapshots', '--sessions'] });
  if (!flags['--snapshots'] && !flags['--sessions']) throw new VpodError('usage: vpod clean [--snapshots] [--sessions]', 2);
  if (flags['--sessions']) {
    const boot = await bootTime(ctx);
    const list = await listSessions(ctx, d);
    const held = list.filter((s) => s.live || s.busy).map((s) => s.name);
    if (held.length) throw new VpodError(`sessions in use: ${held.join(', ')}; nothing was removed`);
    for (const s of list) await removeSession(ctx, d, s.name, boot);
    io.err(`vpod: removed ${list.length} session(s)\n`);
  }
  if (flags['--snapshots']) {
    let freed = 0;
    for (const e of REGISTRY.snapshots) {
      const path = `${d.cache}/${e.id}.snap`;
      if (await ctx.fs.exists(path)) {
        freed += Number((await ctx.fs.stat(path)).size ?? 0);
        await rmQuiet(ctx, path);
      }
    }
    io.err(`vpod: removed downloaded snapshots (${mib(freed)}); they download again when needed\n`);
  }
  return { exitCode: 0 };
}

async function cmdInfo(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { bools: ['--json'] });
  const list = await listSessions(ctx, d);
  const info = {
    vpod: ENGINE.vpod,
    package: ENGINE.package,
    engine: ENGINE.tier,
    engineInterface: ENGINE.interface,
    kernel: ctx.kernel?.version ?? null,
    network: 'none',
    defaultSnapshot: registryEntry(DEFAULT_SNAPSHOT).id,
    sessions: list.length,
    live: list.filter((s) => s.live).length,
    dirs: { sessions: d.sessions, snapshots: d.cache, imported: d.local, runtime: d.run },
  };
  if (flags['--json']) io.out(`${JSON.stringify(info)}\n`);
  else {
    for (const [k, v] of Object.entries(info)) io.out(`${k}: ${typeof v === 'object' && v ? JSON.stringify(v) : v}\n`);
  }
  return { exitCode: 0 };
}

async function cmdStart(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { values: ['-n', '-s'], bools: ['--fresh'], alias: { '--name': '-n', '--snapshot': '-s' } });
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  const boot = await bootTime(ctx);
  const rec = await liveInfo(ctx, d, name, boot);
  if (rec) throw new VpodError(`session '${name}' is already live (pid ${rec.pid})`);
  const args = [ctx.argv[0] || 'vpod', '__serve', '-n', name];
  if (flags['-s']) args.push('-s', flags['-s']);
  if (flags['--fresh']) args.push('--fresh');
  const child = await ctx.spawn({ argv: args, session: true, stdin: 'null', stdout: 'pipe', stderr: 'pipe' });
  const text = async (stream) => {
    const chunks = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(dec.decode(value, { stream: true }));
    }
    return chunks.join('');
  };
  const [out, err] = await Promise.all([text(child.stdout), text(child.stderr)]);
  if (out.startsWith('ready')) {
    io.err(err);
    io.err(`vpod: session '${name}' is live (pid ${child.pid}); "vpod stop -n ${name}" saves it\n`);
    return { exitCode: 0 };
  }
  io.err(err);
  const st = await child.wait();
  return { exitCode: st.status || 1 };
}

async function cmdStop(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { values: ['-n'], bools: ['--force'], alias: { '--name': '-n' } });
  const name = checkName(flags['-n'] ?? DEFAULT_SESSION, 'session name');
  const boot = await bootTime(ctx);
  const rec = await liveInfo(ctx, d, name, boot);
  if (!rec) throw new VpodError(`session '${name}' is not live`);
  if (flags['--force']) {
    await ctx.kill(rec.pid, 'SIGKILL').catch(() => {});
    await rmQuiet(ctx, sessionFiles(d, name).live);
    io.err(`vpod: killed live session '${name}' (pid ${rec.pid}); it is back where it was saved before "vpod start"\n`);
  } else {
    const msg = await remote(ctx, rec, { op: 'stop', name }, io);
    io.err(`vpod: saved session '${name}' (${mib(msg.deltaBytes ?? 0)}) and stopped it\n`);
  }
  const until = Date.now() + STOP_WAIT_MS;
  while (Date.now() < until && (await ctx.fs.exists(`/proc/${rec.pid}`))) await pause(50);
  return { exitCode: 0 };
}

async function serve(ctx, d, argv) {
  const { flags } = parseArgs(argv, { values: ['-n', '-s'], bools: ['--fresh'] });
  const name = checkName(flags['-n'], 'session name');
  const files = sessionFiles(d, name);
  const errors = makeIo(ctx);
  const boot = await bootTime(ctx);
  let session;
  let listener;
  try {
    await runDir(ctx, d, true);
    await takeLock(ctx, d, name, boot);
    session = await openSession(ctx, d, name, { snapshot: flags['-s'], fresh: flags['--fresh'] }, errors);
    if (!(await shellAlive(session.sandbox))) throw new VpodError(`session '${name}' did not come up`);
    listener = await ctx.net.listen({ host: '127.0.0.1', port: 0 });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await writeAtomic(ctx, files.live, `${JSON.stringify({ pid: ctx.pid, port: listener.port, token, boot, snapshot: session.snap.id })}\n`);
    session.token = token;
  } catch (e) {
    await dropLock(ctx, d, name).catch(() => {});
    errors.err(`vpod: ${e?.message ?? e}\n`);
    await errors.flush();
    return e?.status ?? 1;
  }
  await ctx.write(1, 'ready\n');
  await errors.flush();
  for (const fd of [0, 1, 2]) await ctx.close(fd).catch(() => {});

  let queue = Promise.resolve();
  const exclusive = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  let finished = false;
  const finish = async (save) => {
    if (finished) return 0;
    finished = true;
    let bytes = 0;
    if (save) bytes = await saveSession(ctx, d, name, session);
    await rmQuiet(ctx, files.live);
    await dropLock(ctx, d, name);
    await listener.close().catch(() => {});
    return bytes;
  };
  const stopNow = () => exclusive(() => finish(true)).then(() => ctx.exit(0));
  await onSignals(ctx, () => stopNow());

  const handle = async (conn) => {
    const next = lineReader(conn.readable);
    const out = lineWriter(conn.writable);
    try {
      const line = await next();
      const req = line === null ? null : JSON.parse(line);
      if (!req || req.token !== session.token) {
        await out.send({ error: 'refused' });
        return;
      }
      if (req.op === 'stop') {
        const bytes = await exclusive(() => finish(true));
        await out.send({ done: true, deltaBytes: bytes });
        await out.close();
        await conn.close().catch(() => {});
        ctx.exit(0);
      }
      if (!['run', 'python', 'get'].includes(req.op)) {
        await out.send({ error: `unknown request ${req.op}` });
        return;
      }
      const ac = new AbortController();
      const watch = (async () => {
        for (;;) {
          const more = await next().catch(() => null);
          if (more === null || JSON.parse(more).op === 'interrupt') {
            ac.abort();
            return;
          }
        }
      })();
      watch.catch(() => {});
      if (req.stdin?.b64 !== undefined) req.stdin = unbase64(req.stdin.b64);
      let collected = '';
      const io = {
        out: (t) => (req.op === 'get' ? (collected += t) : out.send({ o: t })),
        err: (t) => out.send({ e: t }),
        flush: () => Promise.resolve(),
      };
      const r = await exclusive(() => (finished ? { closed: true } : execute(session.sandbox, req, io, ac.signal)));
      if (r.closed) {
        await out.send({ error: `live session '${name}' is stopping` });
        return;
      }
      await out.send({ done: true, exitCode: r.exitCode, ended: r.ended, stuck: r.stuck, data: req.op === 'get' ? collected : undefined });
      if (r.ended || r.stuck) {
        await out.close();
        await exclusive(() => finish(false));
        ctx.exit(r.exitCode);
      }
    } catch (e) {
      await out.send({ error: String(e?.message ?? e) });
    } finally {
      await out.close();
      await conn.close().catch(() => {});
    }
  };

  const tick = async () => {
    while (!finished) {
      const t0 = Date.now();
      const r = await exclusive(async () => {
        if (finished) return true;
        try {
          const t = await within(session.sandbox.commands.run('sleep 1', { timeout: 10 }), PROBE_MS);
          return t.exitCode === 0;
        } catch {
          return false;
        }
      });
      if (!r) {
        await exclusive(() => finish(false));
        ctx.exit(1);
      }
      await pause(Math.max(0, TICK_MS - (Date.now() - t0)));
    }
  };
  tick().catch(() => {});

  for (;;) {
    let conn;
    try {
      conn = await listener.accept();
    } catch {
      break;
    }
    handle(conn).catch(() => {});
  }
  await queue;
  return 0;
}

const COMMANDS = {
  run: cmdRun,
  python: cmdPython,
  put: cmdPut,
  get: cmdGet,
  ls: cmdLs,
  rm: cmdRm,
  snapshots: cmdSnapshots,
  pull: cmdPull,
  import: cmdImport,
  clean: cmdClean,
  info: cmdInfo,
  start: cmdStart,
  stop: cmdStop,
};

export default async function main(ctx) {
  const io = makeIo(ctx);
  const [sub, ...argv] = ctx.argv.slice(1);
  let status = 0;
  let hard = false;
  try {
    if (sub === undefined || sub === 'help' || sub === '--help' || sub === '-h') {
      io.out(`${HELP}\n`);
      status = sub === undefined ? 2 : 0;
    } else if (sub === '--version' || sub === '-V' || sub === 'version') {
      io.out(`vpod ${ENGINE.vpod} (@capsule-run/vpod ${ENGINE.vpod}, ${ENGINE.tier} engine; @ai-ecoverse/js-vpod ${ENGINE.package})\n`);
    } else if (sub === '__serve') {
      status = await serve(ctx, dirsOf(ctx), argv);
    } else if (Object.hasOwn(COMMANDS, sub)) {
      if (argv[0] === '--help' || argv[0] === '-h') {
        io.out(`${HELP}\n`);
      } else {
        const r = await COMMANDS[sub](ctx, dirsOf(ctx), argv, io);
        status = r.exitCode ?? 0;
        hard = Boolean(r.exit);
      }
    } else {
      throw new VpodError(`unknown command '${sub}'; see vpod --help`, 2);
    }
  } catch (e) {
    if (e?.constructor?.name === 'JsExit') throw e;
    io.err(`vpod: ${e instanceof VpodError ? e.message : (e?.stack ?? e)}\n`);
    status = e instanceof VpodError ? e.status : 1;
  }
  await io.flush();
  if (hard) ctx.exit(status);
  return status;
}
