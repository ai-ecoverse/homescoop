import { V86 } from 'v86';
import ENGINE from './engine.json';

const enc = new TextEncoder();
const dec = new TextDecoder();
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_VM = 'vm0';
const READY_MS = 120000;
const STOP_WAIT_MS = 15000;
const SERIAL_KEEP = 1 << 20;
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const BOOT = { a: 0x321, c: 0x312, d: 0x123 };
const DEVICES = ['-cdrom', '-hda', '-hdb', '-fda', '-kernel', '-initrd', '-state', '-bios', '-vgabios'];

const HELP = `v86 ${ENGINE.v86}: x86 virtual machines (32-bit) in WebAssembly

usage:
  v86 start [-n NAME] [-m MiB] [-cdrom ISO] [-hda IMG] [-hdb IMG] [-fda IMG]
            [-boot a|c|d] [-kernel BZIMAGE [-initrd FILE] [-append CMDLINE]]
            [-state FILE] [-net ne2k|virtio[,relay=fetch]] [-vga MiB] [-acpi]
            [-bios FILE] [-vgabios FILE]
  v86 ls [--json]
  v86 text [-n NAME] [--wait REGEX] [-t SECS]
  v86 type [-n NAME] [--delay MS] TEXT
  v86 key [-n NAME] KEY...
  v86 mouse [-n NAME] move DX DY | click [left|middle|right] [--double] | --to X,Y
  v86 screenshot [-n NAME] FILE.png
  v86 serial [-n NAME] [--send TEXT] [--tail LINES] [--wait REGEX] [-t SECS]
            (with --send, it shows what the guest wrote after the send)
  v86 state [-n NAME] save FILE | load FILE
  v86 stop [-n NAME] [--force]
  v86 --version

Each VM runs in a background process; ps shows it, and "v86 stop" (or
kill) powers it off. Every command takes -n NAME (default "${DEFAULT_VM}").
TEXT for type and serial --send understands \\n, \\r, \\t, \\e, \\xHH and \\\\.
KEY is a name or a chord: enter, tab, esc, backspace, space, delete, insert,
home, end, pgup, pgdn, up, down, left, right, f1..f12, a letter or digit,
with ctrl-, alt-, shift- or super- in front (ctrl-c, ctrl-alt-del, alt-tab).
The BIOS is SeaBIOS (bundled). relay=fetch gives the guest plain HTTP on
port 80 through the kernel's fetch: VM 192.168.86.100, router and DNS
192.168.86.1.`;

class V86Error extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

function errno(e) {
  if (typeof e?.code === 'string') return e.code;
  return /\b(E[A-Z]{2,})\b/.exec(String(e?.message ?? e))?.[1] ?? '';
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buffer(u8) {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

function checkName(name) {
  if (!NAME_RE.test(name ?? '')) throw new V86Error(`invalid VM name ${JSON.stringify(name ?? '')}: use letters, digits, '.', '_' and '-'`, 2);
  return name;
}

function unescape(text) {
  return String(text).replace(/\\(x[0-9a-fA-F]{2}|[nrte\\])/g, (_, c) =>
    c[0] === 'x' ? String.fromCharCode(Number.parseInt(c.slice(1), 16)) : { n: '\n', r: '\r', t: '\t', e: '\x1b', '\\': '\\' }[c],
  );
}

function parseArgs(argv, spec) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    }
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const key = eq > 0 ? a.slice(0, eq) : a;
    const name = spec.alias?.[key] ?? key;
    if (spec.values?.includes(name)) {
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined) throw new V86Error(`${a} needs a value`, 2);
      flags[name] = value;
    } else if (spec.bools?.includes(name) && eq < 0) {
      flags[name] = true;
    } else if (a.startsWith('-') && a !== '-' && !/^-\d/.test(a)) {
      throw new V86Error(`unknown option ${a}; see v86 --help`, 2);
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

function intArg(value, what, min, max, fallback) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new V86Error(`${what} must be a whole number from ${min} to ${max}`, 2);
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
  return { out: (t) => put(1, t), err: (t) => put(2, t), flush: () => chain };
}

function dirsOf(ctx) {
  const env = ctx.env;
  const home = env.HOME || '/root';
  const runtime = env.XDG_RUNTIME_DIR?.startsWith('/') ? env.XDG_RUNTIME_DIR.replace(/\/+$/, '') || '/' : null;
  return {
    uid: ctx.sync.cred().euid,
    runtime,
    run: runtime ? `${runtime === '/' ? '' : runtime}/v86` : `${env.XDG_STATE_HOME || `${home}/.local/state`}/v86/run`,
  };
}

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
    const where = d.runtime ? `XDG_RUNTIME_DIR (${d.runtime})` : d.run;
    throw new V86Error(`refusing ${path}: it ${why}. v86 keeps its VMs' records only in a directory of yours that nobody else can write: fix or remove ${where}`);
  }
  return true;
}

async function runDir(ctx, d, create) {
  if (d.runtime && !(await owned(ctx, d, d.runtime, S_IFDIR))) {
    if (!create) return false;
    await ctx.fs.mkdir(d.runtime, { recursive: true, mode: 0o700 });
    await owned(ctx, d, d.runtime, S_IFDIR);
  }
  if (await owned(ctx, d, d.run, S_IFDIR)) return true;
  if (!create) return false;
  await ctx.fs.mkdir(d.run, { recursive: true, mode: 0o700 });
  return owned(ctx, d, d.run, S_IFDIR);
}

async function readJson(ctx, path) {
  try {
    return JSON.parse(dec.decode(await ctx.fs.readFile(path)));
  } catch (e) {
    if (errno(e) === 'ENOENT' || e instanceof SyntaxError) return null;
    throw e;
  }
}

async function writeOut(ctx, path, bytes) {
  const parent = path.slice(0, path.lastIndexOf('/')) || '/';
  await ctx.fs.mkdir(parent, { recursive: true });
  await ctx.fs.writeFile(path, bytes);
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
    return argv0 === 'v86' || argv0.endsWith('/v86');
  } catch {
    return false;
  }
}

async function vmRecord(ctx, d, name, boot) {
  if (!(await runDir(ctx, d, false))) return null;
  const path = `${d.run}/${name}.json`;
  if (!(await owned(ctx, d, path, S_IFREG))) return null;
  const rec = await readJson(ctx, path);
  if (rec && (await alive(ctx, rec, boot))) return rec;
  if (!rec) {
    const st = await ctx.fs.lstat(path).catch(() => null);
    if (st && Date.now() - Number(st.mtimeMs ?? 0) < 10000) return null;
  }
  await rmQuiet(ctx, path);
  return null;
}

async function listVms(ctx, d) {
  if (!(await runDir(ctx, d, false))) return [];
  const boot = await bootTime(ctx);
  const out = [];
  for (const f of (await ctx.fs.readdir(d.run)).sort()) {
    const name = f.endsWith('.json') ? f.slice(0, -5) : null;
    if (!name || !NAME_RE.test(name)) continue;
    const rec = await vmRecord(ctx, d, name, boot);
    if (rec) out.push({ name, pid: rec.pid, started: rec.started, memoryMiB: rec.memoryMiB, devices: rec.devices, net: rec.net });
  }
  return out;
}

function lineReader(readable) {
  const reader = readable.getReader();
  const decoder = new TextDecoder();
  let buf = '';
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
        const line = buf || null;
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
      await writer.close().catch(() => {});
    },
  };
}

async function call(ctx, d, name, req) {
  const rec = await vmRecord(ctx, d, name, await bootTime(ctx));
  if (!rec) throw new V86Error(`no VM '${name}' is running; "v86 ls" lists them`);
  let conn;
  try {
    conn = await ctx.net.connect({ host: '127.0.0.1', port: rec.port });
  } catch (e) {
    throw new V86Error(`VM '${name}' does not answer (${errno(e) || e?.message}); "v86 stop -n ${name} --force" ends it`);
  }
  const out = lineWriter(conn.writable);
  const next = lineReader(conn.readable);
  try {
    await out.send({ ...req, token: rec.token });
    const line = await next();
    if (line === null) throw new V86Error(`VM '${name}' closed the connection`);
    const msg = JSON.parse(line);
    if (msg.error) throw new V86Error(msg.error, msg.status ?? 1);
    return { ...msg, pid: rec.pid };
  } finally {
    await out.close();
    await conn.close().catch(() => {});
  }
}

const SCAN = {
  esc: 0x01, escape: 0x01, backspace: 0x0e, tab: 0x0f, enter: 0x1c, return: 0x1c, space: 0x39, capslock: 0x3a,
  ctrl: 0x1d, control: 0x1d, shift: 0x2a, alt: 0x38,
  minus: 0x0c, equal: 0x0d, '[': 0x1a, ']': 0x1b, ';': 0x27, "'": 0x28, '`': 0x29, '\\': 0x2b, ',': 0x33, '.': 0x34, '/': 0x35, '=': 0x0d,
  f1: 0x3b, f2: 0x3c, f3: 0x3d, f4: 0x3e, f5: 0x3f, f6: 0x40, f7: 0x41, f8: 0x42, f9: 0x43, f10: 0x44, f11: 0x57, f12: 0x58,
};
const SCAN_E0 = {
  up: 0x48, down: 0x50, left: 0x4b, right: 0x4d, home: 0x47, end: 0x4f, pgup: 0x49, pageup: 0x49, pgdn: 0x51, pagedown: 0x51,
  insert: 0x52, ins: 0x52, delete: 0x53, del: 0x53, super: 0x5b, win: 0x5b, meta: 0x5b,
};
'1234567890'.split('').forEach((c, i) => {
  SCAN[c] = 0x02 + i;
});
'qwertyuiop'.split('').forEach((c, i) => {
  SCAN[c] = 0x10 + i;
});
'asdfghjkl'.split('').forEach((c, i) => {
  SCAN[c] = 0x1e + i;
});
'zxcvbnm'.split('').forEach((c, i) => {
  SCAN[c] = 0x2c + i;
});

function keyCodes(name) {
  const k = name.toLowerCase();
  if (k in SCAN) return { down: [SCAN[k]], up: [SCAN[k] | 0x80] };
  if (k in SCAN_E0) return { down: [0xe0, SCAN_E0[k]], up: [0xe0, SCAN_E0[k] | 0x80] };
  throw new V86Error(`unknown key '${name}'; see v86 --help`, 2);
}

function chordCodes(chord) {
  const parts = chord === '-' ? ['minus'] : chord.replace(/--$/, '-minus').split('-');
  const keys = parts.map(keyCodes);
  return [...keys.flatMap((k) => k.down), ...keys.reverse().flatMap((k) => k.up)];
}

function pngOf(canvasBlob) {
  return canvasBlob.arrayBuffer().then((b) => new Uint8Array(b));
}

async function screenshot(emulator) {
  if (typeof OffscreenCanvas !== 'function') throw new V86Error('screenshot needs OffscreenCanvas, which this runtime lacks: use v86 text');
  const vga = emulator.v86.cpu.devices.vga;
  if (vga.graphical_mode) {
    vga.screen_fill_buffer();
    const id = vga.image_data;
    const w = vga.screen_width;
    const h = vga.screen_height;
    if (!id || !w || !h) throw new V86Error('the screen has no picture yet');
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(id.data), id.width, id.height), 0, 0);
    return { png: await pngOf(await canvas.convertToBlob({ type: 'image/png' })), width: w, height: h, mode: 'graphics' };
  }
  const rows = emulator.screen_adapter.get_text_screen();
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const canvas = new OffscreenCanvas(cols * 9, rows.length * 16);
  const g = canvas.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#aaa';
  g.font = '14px monospace';
  g.textBaseline = 'top';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] !== ' ') g.fillText(row[x], x * 9, y * 16 + 1);
  });
  return { png: await pngOf(await canvas.convertToBlob({ type: 'image/png' })), width: canvas.width, height: canvas.height, mode: 'text' };
}

function screenText(emulator) {
  const rows = emulator.screen_adapter.get_text_screen().map((r) => r.replace(/\s+$/, ''));
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  return rows.join('\n');
}

async function waitFor(get, pattern, seconds) {
  let re;
  try {
    re = new RegExp(pattern, 'm');
  } catch (e) {
    throw new V86Error(`--wait: ${e.message}`, 2);
  }
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const text = get();
    if (re.test(text)) return { text, matched: true };
    if (Date.now() >= until) return { text, matched: false };
    await pause(100);
  }
}

function httpsFetch(ctx) {
  return (input, init) => {
    const url = new URL(String(input));
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) url.protocol = 'https:';
    return ctx.fetch(url.href, init);
  };
}

async function loadEngine(ctx, imports) {
  const pkg = ctx.env.V86_PACKAGE;
  try {
    return (await WebAssembly.instantiate(await ctx.fs.readFile(`${pkg}/${ENGINE.wasm}`), imports)).instance.exports;
  } catch {
    return (await WebAssembly.instantiate(await ctx.fs.readFile(`${pkg}/${ENGINE.fallback}`), imports)).instance.exports;
  }
}

async function imageOf(ctx, path, what) {
  try {
    return { buffer: buffer(await ctx.fs.readFile(path)) };
  } catch (e) {
    throw new V86Error(`${what} ${path}: ${errno(e) || e?.message}`);
  }
}

function parseStart(ctx, argv) {
  const { flags, rest } = parseArgs(argv, {
    values: ['-n', '-m', '-boot', '-append', '-net', '-vga', '-fs9p', ...DEVICES],
    bools: ['-acpi'],
    alias: { '--name': '-n' },
  });
  if (rest.length) throw new V86Error(`unexpected ${rest[0]}; see v86 --help`, 2);
  if (flags['-fs9p'] !== undefined) throw new V86Error('-fs9p is not available: v86 loads a 9p filesystem over XMLHttpRequest, which slicc-kernel programs do not have', 2);
  const opts = { name: checkName(flags['-n'] ?? DEFAULT_VM), memoryMiB: intArg(flags['-m'], '-m', 8, 512, 128), vgaMiB: intArg(flags['-vga'], '-vga', 1, 64, 8), acpi: Boolean(flags['-acpi']) };
  for (const dev of DEVICES) if (flags[dev] !== undefined) opts[dev.slice(1)] = ctx.resolve(flags[dev]);
  if (!opts.cdrom && !opts.hda && !opts.fda && !opts.kernel && !opts.state) throw new V86Error('nothing to boot: give -cdrom, -hda, -fda, -kernel or -state', 2);
  if ((opts.initrd || flags['-append'] !== undefined) && !opts.kernel) throw new V86Error('-initrd and -append need -kernel', 2);
  if (flags['-append'] !== undefined) opts.append = flags['-append'];
  if (flags['-boot'] !== undefined) {
    if (!(flags['-boot'] in BOOT)) throw new V86Error('-boot must be a (floppy), c (disk) or d (CD)', 2);
    opts.boot = flags['-boot'];
  }
  if (flags['-net'] !== undefined) {
    const m = /^(ne2k|virtio)(?:,relay=(fetch))?$/.exec(flags['-net']);
    if (!m) throw new V86Error('-net must be ne2k or virtio, optionally with ,relay=fetch', 2);
    opts.net = { type: m[1], relay: m[2] ?? null };
  }
  return opts;
}

async function cmdStart(ctx, d, argv, io) {
  const opts = parseStart(ctx, argv);
  const boot = await bootTime(ctx);
  await runDir(ctx, d, true);
  const rec = await vmRecord(ctx, d, opts.name, boot);
  if (rec) throw new V86Error(`VM '${opts.name}' is already running (pid ${rec.pid})`);
  const child = await ctx.spawn({ argv: [ctx.argv[0] || 'v86', '__serve', JSON.stringify(opts)], session: true, stdin: 'null', stdout: 'pipe', stderr: 'pipe' });
  const text = async (stream) => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let s = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return s;
      s += decoder.decode(value, { stream: true });
    }
  };
  const [out, err] = await Promise.all([text(child.stdout), text(child.stderr)]);
  io.err(err);
  if (out.startsWith('ready')) {
    io.out(`v86: started VM '${opts.name}' (pid ${child.pid})\n`);
    return 0;
  }
  const st = await child.wait();
  return st.status || 1;
}

async function cmdLs(ctx, d, argv, io) {
  const { flags } = parseArgs(argv, { bools: ['--json'] });
  const list = await listVms(ctx, d);
  if (flags['--json']) io.out(`${JSON.stringify(list)}\n`);
  else for (const vm of list) io.out(`${vm.name}\tpid ${vm.pid}\t${vm.memoryMiB} MiB\t${vm.devices.join(' ')}${vm.net ? `\t${vm.net}` : ''}\t${vm.started}\n`);
  return 0;
}

const nameSpec = { values: ['-n'], alias: { '--name': '-n' } };

async function cmdText(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '--wait', '-t'], alias: { '--name': '-n', '--timeout': '-t' } });
  if (rest.length) throw new V86Error('usage: v86 text [-n NAME] [--wait REGEX] [-t SECS]', 2);
  const r = await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), { op: 'text', wait: flags['--wait'], timeout: intArg(flags['-t'], '-t', 1, 3600, 60) });
  if (r.text) io.out(`${r.text}\n`);
  if (r.graphical) io.err('v86: the screen is in graphics mode; v86 screenshot shows it\n');
  if (r.matched === false) {
    io.err(`v86: --wait ${flags['--wait']} did not match within ${intArg(flags['-t'], '-t', 1, 3600, 60)} s\n`);
    return 1;
  }
  return 0;
}

async function cmdType(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '--delay'], alias: { '--name': '-n' } });
  if (rest.length !== 1) throw new V86Error('usage: v86 type [-n NAME] [--delay MS] TEXT (quote it)', 2);
  await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), { op: 'type', text: unescape(rest[0]), delay: intArg(flags['--delay'], '--delay', 0, 1000, 0) });
  return 0;
}

async function cmdKey(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, nameSpec);
  if (!rest.length) throw new V86Error('usage: v86 key [-n NAME] KEY...', 2);
  const codes = rest.map(chordCodes);
  await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), { op: 'key', codes });
  return 0;
}

async function cmdMouse(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '--to'], bools: ['--double'], alias: { '--name': '-n' } });
  const name = checkName(flags['-n'] ?? DEFAULT_VM);
  let req;
  if (flags['--to'] !== undefined) {
    const m = /^(\d+),(\d+)$/.exec(flags['--to']);
    if (!m || rest.length) throw new V86Error('usage: v86 mouse --to X,Y', 2);
    req = { op: 'mouse', moves: [[-4000, 4000], [Number(m[1]), -Number(m[2])]] };
  } else if (rest[0] === 'move' && rest.length === 3) {
    const [dx, dy] = rest.slice(1).map((v) => intArg(v, 'move', -10000, 10000, 0));
    req = { op: 'mouse', moves: [[dx, -dy]] };
  } else if (rest[0] === 'click' && rest.length <= 2) {
    const button = rest[1] ?? 'left';
    const at = ['left', 'middle', 'right'].indexOf(button);
    if (at < 0) throw new V86Error('click takes left, middle or right', 2);
    req = { op: 'mouse', button: at, clicks: flags['--double'] ? 2 : 1 };
  } else {
    throw new V86Error('usage: v86 mouse [-n NAME] move DX DY | click [left|middle|right] [--double] | --to X,Y', 2);
  }
  await call(ctx, d, name, req);
  return 0;
}

async function cmdScreenshot(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, nameSpec);
  if (rest.length !== 1) throw new V86Error('usage: v86 screenshot [-n NAME] FILE.png', 2);
  const r = await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), { op: 'screenshot', path: ctx.resolve(rest[0]) });
  io.err(`v86: ${rest[0]}: ${r.width}x${r.height} PNG (${r.mode} mode), ${r.bytes} bytes\n`);
  return 0;
}

async function cmdSerial(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n', '--send', '--tail', '--wait', '-t'], alias: { '--name': '-n', '--timeout': '-t' } });
  if (rest.length) throw new V86Error('usage: v86 serial [-n NAME] [--send TEXT] [--tail LINES] [--wait REGEX] [-t SECS]', 2);
  const timeout = intArg(flags['-t'], '-t', 1, 3600, 60);
  const r = await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), {
    op: 'serial',
    send: flags['--send'] === undefined ? undefined : unescape(flags['--send']),
    tail: flags['--send'] !== undefined && flags['--tail'] === undefined ? (flags['--wait'] === undefined ? 0 : 100000) : intArg(flags['--tail'], '--tail', 0, 100000, 25),
    wait: flags['--wait'],
    timeout,
  });
  if (r.text) io.out(r.text.endsWith('\n') ? r.text : `${r.text}\n`);
  if (r.matched === false) {
    io.err(`v86: --wait ${flags['--wait']} did not match within ${timeout} s\n`);
    return 1;
  }
  return 0;
}

async function cmdState(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, nameSpec);
  if (rest.length !== 2 || !['save', 'load'].includes(rest[0])) throw new V86Error('usage: v86 state [-n NAME] save FILE | load FILE', 2);
  const r = await call(ctx, d, checkName(flags['-n'] ?? DEFAULT_VM), { op: `state-${rest[0]}`, path: ctx.resolve(rest[1]) });
  io.err(`v86: ${rest[0] === 'save' ? 'saved' : 'loaded'} ${rest[1]} (${r.bytes} bytes)\n`);
  return 0;
}

async function cmdStop(ctx, d, argv, io) {
  const { flags, rest } = parseArgs(argv, { values: ['-n'], bools: ['--force'], alias: { '--name': '-n' } });
  if (rest.length) throw new V86Error('usage: v86 stop [-n NAME] [--force]', 2);
  const name = checkName(flags['-n'] ?? DEFAULT_VM);
  const rec = await vmRecord(ctx, d, name, await bootTime(ctx));
  if (!rec) throw new V86Error(`no VM '${name}' is running`);
  if (flags['--force']) {
    await ctx.kill(rec.pid, 'SIGKILL').catch(() => {});
    await rmQuiet(ctx, `${d.run}/${name}.json`);
  } else {
    await call(ctx, d, name, { op: 'stop' });
  }
  const until = Date.now() + STOP_WAIT_MS;
  while (Date.now() < until && (await ctx.fs.exists(`/proc/${rec.pid}`))) await pause(50);
  io.err(`v86: stopped VM '${name}'\n`);
  return 0;
}

async function cmdServe() {
  throw new V86Error('v86 serve is not available yet: streaming the screen needs a view in seven. v86 screenshot and v86 text show the screen', 2);
}

async function writeRecord(ctx, path, rec) {
  const file = await ctx.open(path, { write: true, create: true, exclusive: true, mode: 0o600 });
  try {
    await file.write(0, enc.encode(`${JSON.stringify(rec)}\n`));
  } finally {
    await file.close();
  }
}

async function serve(ctx, d, spec) {
  const errors = makeIo(ctx);
  let opts;
  let emulator;
  let listener;
  const record = () => `${d.run}/${opts.name}.json`;
  try {
    opts = JSON.parse(spec);
    checkName(opts.name);
    await runDir(ctx, d, true);
    const pkg = ctx.env.V86_PACKAGE;
    if (!pkg) throw new V86Error('V86_PACKAGE is not set: run v86 as @ai-ecoverse/js-v86 installs it');
    const config = {
      wasm_fn: (imports) => loadEngine(ctx, imports),
      bios: await imageOf(ctx, opts.bios ?? `${pkg}/${ENGINE.bios}`, 'BIOS'),
      vga_bios: await imageOf(ctx, opts.vgabios ?? `${pkg}/${ENGINE.vgabios}`, 'VGA BIOS'),
      memory_size: opts.memoryMiB * 1024 * 1024,
      vga_memory_size: opts.vgaMiB * 1024 * 1024,
      autostart: true,
      disable_mouse: true,
      disable_speaker: true,
      acpi: opts.acpi,
    };
    if (opts.cdrom) config.cdrom = await imageOf(ctx, opts.cdrom, '-cdrom');
    if (opts.hda) config.hda = await imageOf(ctx, opts.hda, '-hda');
    if (opts.hdb) config.hdb = await imageOf(ctx, opts.hdb, '-hdb');
    if (opts.fda) config.fda = await imageOf(ctx, opts.fda, '-fda');
    if (opts.kernel) config.bzimage = await imageOf(ctx, opts.kernel, '-kernel');
    if (opts.initrd) config.initrd = await imageOf(ctx, opts.initrd, '-initrd');
    if (opts.append !== undefined) config.cmdline = opts.append;
    if (opts.state) config.initial_state = await imageOf(ctx, opts.state, '-state');
    if (opts.boot) config.boot_order = BOOT[opts.boot];
    if (opts.net) config.net_device = { type: opts.net.type, ...(opts.net.relay ? { relay_url: opts.net.relay } : {}) };
    emulator = new V86(config);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new V86Error(`the VM did not start within ${READY_MS / 1000} s`)), READY_MS);
      emulator.add_listener('emulator-ready', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (emulator.network_adapter && opts.net?.relay === 'fetch') emulator.network_adapter.fetch = httpsFetch(ctx);
    listener = await ctx.net.listen({ host: '127.0.0.1', port: 0 });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const devices = DEVICES.filter((k) => opts[k.slice(1)] && !['-bios', '-vgabios'].includes(k)).map((k) => `${k.slice(1)}=${opts[k.slice(1)]}`);
    const rec = {
      pid: ctx.pid,
      port: listener.port,
      token,
      boot: await bootTime(ctx),
      started: new Date().toISOString(),
      memoryMiB: opts.memoryMiB,
      devices,
      net: opts.net ? `${opts.net.type}${opts.net.relay ? `,relay=${opts.net.relay}` : ''}` : null,
    };
    try {
      await writeRecord(ctx, record(), rec);
    } catch (e) {
      if (errno(e) === 'EEXIST') throw new V86Error(`VM '${opts.name}' is already running`);
      throw e;
    }
    opts.token = token;
  } catch (e) {
    try {
      emulator?.destroy();
    } catch {}
    errors.err(`v86: ${e instanceof V86Error ? e.message : (e?.stack ?? e)}\n`);
    await errors.flush();
    return e?.status ?? 1;
  }
  await ctx.write(1, 'ready\n');
  await errors.flush();
  for (const fd of [0, 1, 2]) await ctx.close(fd).catch(() => {});

  let serial = new Uint8Array(4096);
  let used = 0;
  let dropped = 0;
  emulator.add_listener('serial0-output-byte', (byte) => {
    if (used === serial.length) {
      if (used >= SERIAL_KEEP) {
        serial.copyWithin(0, used / 2);
        dropped += used / 2;
        used /= 2;
      } else {
        const grown = new Uint8Array(serial.length * 2);
        grown.set(serial);
        serial = grown;
      }
    }
    serial[used++] = byte;
  });
  const serialBytes = () => dropped + used;
  const serialText = (from = 0) => new TextDecoder('latin1').decode(serial.subarray(Math.max(0, from - dropped), used)).replace(/\r\n?/g, '\n');
  let finished = false;
  const finish = async () => {
    if (finished) return;
    finished = true;
    await rmQuiet(ctx, record());
    await listener.close().catch(() => {});
    try {
      await emulator.stop();
      await emulator.destroy();
    } catch {}
  };
  await Promise.all(['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => ctx.signals.on(s, () => finish().then(() => ctx.exit(0)))));

  const ops = {
    async text(req) {
      const graphical = Boolean(emulator.v86.cpu.devices.vga.graphical_mode);
      if (req.wait === undefined) return { text: graphical ? '' : screenText(emulator), graphical };
      const r = await waitFor(() => screenText(emulator), req.wait, req.timeout);
      return { ...r, graphical };
    },
    async type(req) {
      await emulator.keyboard_send_text(req.text, req.delay || undefined);
      return {};
    },
    async key(req) {
      for (const codes of req.codes) {
        await emulator.keyboard_send_scancodes(codes, 10);
        await pause(20);
      }
      return {};
    },
    async mouse(req) {
      if (req.moves) for (const [dx, dy] of req.moves) emulator.bus.send('mouse-delta', [dx, dy]);
      for (let i = 0; i < (req.clicks ?? 0); i++) {
        const down = [false, false, false];
        down[req.button] = true;
        emulator.bus.send('mouse-click', down);
        await pause(30);
        emulator.bus.send('mouse-click', [false, false, false]);
        await pause(60);
      }
      return {};
    },
    async screenshot(req) {
      const r = await screenshot(emulator);
      await writeOut(ctx, req.path, r.png);
      return { width: r.width, height: r.height, mode: r.mode, bytes: r.png.byteLength };
    },
    async serial(req) {
      const from = req.send === undefined ? 0 : serialBytes();
      if (req.send !== undefined) emulator.serial0_send(req.send);
      const tail = (text) => {
        if (!req.tail) return '';
        const lines = text.split('\n');
        if (lines[lines.length - 1] === '') lines.pop();
        return lines.slice(-req.tail).join('\n');
      };
      if (req.wait === undefined) return { text: tail(serialText(from)) };
      const r = await waitFor(() => serialText(from), req.wait, req.timeout);
      return { text: tail(r.text), matched: r.matched };
    },
    async 'state-save'(req) {
      const state = new Uint8Array(await emulator.save_state());
      await writeOut(ctx, req.path, state);
      return { bytes: state.byteLength };
    },
    async 'state-load'(req) {
      const state = await imageOf(ctx, req.path, 'state');
      await emulator.restore_state(state.buffer);
      return { bytes: state.buffer.byteLength };
    },
  };

  let queue = Promise.resolve();
  const exclusive = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  const handle = async (conn) => {
    const next = lineReader(conn.readable);
    const out = lineWriter(conn.writable);
    let stop = false;
    try {
      const line = await next();
      const req = line === null ? null : JSON.parse(line);
      if (!req || req.token !== opts.token) await out.send({ error: 'refused' });
      else if (req.op === 'stop') {
        await exclusive(finish);
        await out.send({ done: true });
        stop = true;
      } else if (!Object.hasOwn(ops, req.op)) await out.send({ error: `unknown request ${req.op}` });
      else await out.send({ done: true, ...(await exclusive(() => ops[req.op](req))) });
    } catch (e) {
      await out.send({ error: e instanceof V86Error ? e.message : String(e?.message ?? e), status: e?.status });
    } finally {
      await out.close();
      await conn.close().catch(() => {});
    }
    if (stop) ctx.exit(0);
  };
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
  start: cmdStart,
  ls: cmdLs,
  text: cmdText,
  type: cmdType,
  key: cmdKey,
  mouse: cmdMouse,
  screenshot: cmdScreenshot,
  serial: cmdSerial,
  state: cmdState,
  stop: cmdStop,
  serve: cmdServe,
};

export default async function main(ctx) {
  const io = makeIo(ctx);
  const [sub, ...argv] = ctx.argv.slice(1);
  let status = 0;
  try {
    if (sub === undefined || sub === 'help' || sub === '--help' || sub === '-h') {
      io.out(`${HELP}\n`);
      status = sub === undefined ? 2 : 0;
    } else if (sub === '--version' || sub === '-V' || sub === 'version') {
      io.out(`v86 ${ENGINE.v86} (${ENGINE.commit}; @ai-ecoverse/js-v86 ${ENGINE.package}), SeaBIOS ${ENGINE.seabios}\n`);
    } else if (sub === '__serve') {
      status = await serve(ctx, dirsOf(ctx), argv[0]);
    } else if (Object.hasOwn(COMMANDS, sub)) {
      if (argv[0] === '--help' || argv[0] === '-h') io.out(`${HELP}\n`);
      else status = await COMMANDS[sub](ctx, dirsOf(ctx), argv, io);
    } else {
      throw new V86Error(`unknown command '${sub}'; see v86 --help`, 2);
    }
  } catch (e) {
    if (e?.constructor?.name === 'JsExit') throw e;
    io.err(`v86: ${e instanceof V86Error ? e.message : (e?.stack ?? e)}\n`);
    status = e instanceof V86Error ? e.status : 1;
  }
  await io.flush();
  return status;
}
