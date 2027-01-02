import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { jit } from './jit.mjs';

const COMPRESSION = { raw: 0, lz4: 1, deflate: 2 };
const CONNECT = 1;
const DATA = 2;
const CONTINUE = 3;
const CLOSE = 4;
const CREDITS = 32;
const SLICE = 8192;
const VOLUNTARY = 2;
const BLOCKED = 0x48;
const BATCH = 250000;

const UNUSED = ['host_fetch_ram_chunk', 'host_sync_disk_read', 'host_sync_disk_write', 'host_sync_disk_flush', 'host_extra_disk_read', 'host_extra_disk_write', 'host_extra_disk_flush'];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// A Node driver for kido-wasm's raw ABI (@ai-ecoverse/wasm-kido), as
// slicc-darwin's worker drives it: disk chunks from a kido-darwin assets
// directory through host_fetch_disk_chunk, a cold boot from its
// manifest.json, the serial console, and the guest's TCP as Wisp v1 streams
// handed to `connect(host, port, stream)` (return false to refuse one).
// `ready()` waits for the prompt, `setup()` runs the manifest's guest.setup,
// `shell(command)` runs one command at the prompt for its output and status.
export async function kido({ wasm, assets, connect = null, snapshot = null, compile = false }) {
  const manifest = JSON.parse(readFileSync(join(assets, 'manifest.json'), 'utf8'));
  const disk = JSON.parse(readFileSync(join(assets, manifest.disk?.manifestPath ?? 'disk.manifest.json'), 'utf8'));
  let exports = null;
  const memory = () => new Uint8Array(exports.memory.buffer);
  const chunk = (index, at, room) => {
    let data;
    try {
      data = readFileSync(join(assets, disk.chunkPathTemplate.replace('{idx}', String(index >>> 0))));
    } catch {
      return -1;
    }
    if (data.byteLength > room >>> 0) return -2;
    memory().set(data, at >>> 0);
    return data.byteLength;
  };
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { host_fetch_disk_chunk: chunk, ...Object.fromEntries(UNUSED.map((name) => [name, () => -1])) },
  });
  exports = instance.exports;
  const lastError = () => {
    const at = exports.vm_last_error_ptr() >>> 0;
    const size = exports.vm_last_error_len() >>> 0;
    return at && size ? decoder.decode(memory().slice(at, at + size)) : 'unknown wasm error';
  };
  const held = (list, use) => {
    const placed = list.map((bytes) => {
      const at = exports.wasm_alloc(Math.max(1, bytes.byteLength)) >>> 0;
      if (!at) throw new Error(`kido: wasm_alloc failed for ${bytes.byteLength} bytes`);
      memory().set(bytes, at);
      return [at, bytes.byteLength];
    });
    try {
      return use(...placed);
    } finally {
      for (const [at, size] of placed) exports.wasm_dealloc(at, Math.max(1, size));
    }
  };
  const statsAt = exports.wasm_alloc(64) >>> 0;
  const stats = () => {
    exports.vm_stats(statsAt);
    const view = new BigUint64Array(exports.memory.buffer, statsAt, 8);
    return { pc: Number(view[0]), insns: Number(view[1]), exitReason: Number(view[2]), halted: view[3] !== 0n, fetchedChunks: Number(view[4]) };
  };

  const bitmap = new Uint8Array(Math.ceil(disk.totalChunks / 8));
  for (const index of disk.presentChunks) bitmap[index >>> 3] |= 1 << (index & 7);
  const compression = COMPRESSION[disk.compression];
  if (compression === undefined) throw new Error(`kido: compression ${disk.compression}`);
  if (held([bitmap], ([at, size]) => exports.vm_configure_disk(BigInt(disk.totalBytes), disk.chunkSize, compression, at, size)) !== 0)
    throw new Error(`kido: vm_configure_disk: ${lastError()}`);

  const cold = manifest.coldBoot;
  if (snapshot) {
    if (held([snapshot], ([at, size]) => exports.vm_restore_snapshot(at, size)) !== 0) throw new Error(`kido: vm_restore_snapshot: ${lastError()}`);
  } else {
    const kernel = readFileSync(join(assets, cold.kernelPath));
    const initrd = readFileSync(join(assets, cold.initrdPath));
    if (cold.initrdGzip && gunzipSync(initrd).byteLength !== cold.initrdUncompressedBytes) throw new Error('kido: initrd size');
    const seed = new Uint8Array(32);
    const rc = held([kernel, initrd, encoder.encode(cold.bootArgs), seed], (k, i, b, r) =>
      exports.vm_cold_boot(cold.ramMib, Math.floor(Date.now() / 1000), k[0], k[1], i[0], i[1], cold.initrdGzip ? 1 : 0, b[0], b[1], r[0], r[1])
    );
    if (rc !== 0) throw new Error(`kido: vm_cold_boot: ${lastError()}`);
  }

  const compiler = compile ? jit(exports) : null;
  compiler?.start();

  const frame = (type, id, payload = new Uint8Array()) => {
    const bytes = new Uint8Array(5 + payload.byteLength);
    bytes[0] = type;
    new DataView(bytes.buffer).setUint32(1, id >>> 0, true);
    bytes.set(payload, 5);
    return bytes;
  };
  const push = (bytes) => {
    held([bytes], ([at, size]) => exports.vm_net_push_wisp(at, size));
    exports.vm_net_poll(performance.now());
  };
  const credit = (id) => {
    const payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, CREDITS, true);
    return frame(CONTINUE, id, payload);
  };
  const streams = new Map();
  if (connect) {
    exports.vm_net_set_connected(1);
    push(credit(0));
  }
  const drainNet = () => {
    for (let round = 0; round < 64; round++) {
      const size = exports.vm_net_drain_wisp() >>> 0;
      if (!size) return;
      const bytes = memory().slice(exports.vm_net_wisp_ptr() >>> 0, (exports.vm_net_wisp_ptr() >>> 0) + size);
      if (bytes.byteLength < 5) continue;
      const view = new DataView(bytes.buffer);
      const id = view.getUint32(1, true);
      const payload = bytes.subarray(5);
      if (bytes[0] === CONNECT) {
        const port = view.getUint16(6, true);
        const host = decoder.decode(payload.subarray(3)).replace(/\.$/, '').toLowerCase();
        const stream = { id, host, port, out: [], done: false, ondata: null, onclose: null };
        stream.write = (data) => stream.out.push(new Uint8Array(data));
        stream.end = () => {
          stream.done = true;
        };
        if (!connect(host, port, stream)) {
          push(frame(CLOSE, id, Uint8Array.of(BLOCKED)));
          continue;
        }
        streams.set(id, stream);
        push(credit(id));
      } else if (bytes[0] === DATA) {
        const stream = streams.get(id);
        if (!stream) continue;
        stream.ondata?.(payload.slice());
        push(credit(id));
      } else if (bytes[0] === CLOSE) {
        streams.get(id)?.onclose?.();
        streams.delete(id);
      }
    }
  };
  const flush = () => {
    for (const stream of streams.values()) {
      while (stream.out.length) {
        const next = stream.out[0];
        const room = exports.vm_net_stream_rx_room(stream.id) | 0;
        if (room < 0) {
          streams.delete(stream.id);
          stream.onclose?.();
          break;
        }
        const size = Math.min(SLICE, next.byteLength);
        if (room < size) break;
        push(frame(DATA, stream.id, next.subarray(0, size)));
        if (size === next.byteLength) stream.out.shift();
        else stream.out[0] = next.subarray(size);
      }
      if (stream.done && !stream.out.length && streams.has(stream.id)) {
        push(frame(CLOSE, stream.id, Uint8Array.of(VOLUNTARY)));
        streams.delete(stream.id);
      }
    }
  };

  let text = '';
  const step = () => {
    if (connect) exports.vm_net_poll(performance.now());
    compiler?.poll();
    exports.vm_step_batch(BATCH);
    if (connect) {
      exports.vm_net_poll(performance.now());
      drainNet();
      flush();
    }
    const size = exports.vm_drain_console() >>> 0;
    if (size) {
      const at = exports.vm_console_ptr() >>> 0;
      text += decoder.decode(memory().slice(at, at + size));
    }
  };
  const until = async (test, { insns = 8e9, label = String(test) } = {}) => {
    const limit = stats().insns + insns;
    for (let n = 0; ; n++) {
      step();
      const found = test(text);
      if (found) return found;
      const now = stats();
      if (now.halted) throw new Error(`kido: halted waiting for ${label}\n${text.slice(-2000)}`);
      if (now.insns > limit) throw new Error(`kido: ${insns} instructions without ${label}\n${text.slice(-2000)}`);
      if (n % 64 === 63) await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const type = async (line) => {
    for (const byte of encoder.encode(line)) {
      held([Uint8Array.of(byte)], ([at, size]) => exports.vm_push_console_input(at, size));
      for (let i = 0; i < 4; i++) step();
    }
  };
  let marker = 0;
  const shell = async (command, options = {}) => {
    const n = ++marker;
    const begin = `KIDO${n}''BEGIN`;
    const end = `KIDO${n}''END`;
    const start = text.length;
    await type(`echo ${begin}; ${command}; echo ${end}$?\r`);
    const re = new RegExp(`KIDO${n}BEGIN\\r*\\n([\\s\\S]*?)\\r*\\n?KIDO${n}END(\\d+)`);
    const [, output, code] = await until((all) => re.exec(all.slice(start)), { label: `\`${command}\``, ...options });
    return { output: output.replace(/\r+\n/g, '\n'), code: Number(code) };
  };
  const plain = (t) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]|\u0000/g, '');
  const prompt = cold.prompt ?? '# ';
  const ready = (options = {}) =>
    until((t) => t.includes('Singleuser boot') && plain(t).trimEnd().endsWith(prompt.trim()), { label: `the ${JSON.stringify(prompt)} prompt`, ...options });
  const setup = async () => {
    for (const command of manifest.guest?.setup ?? []) {
      const r = await shell(`${command} >/dev/null 2>&1`);
      if (r.code !== 0) throw new Error(`kido: guest.setup \`${command}\` exited ${r.code}`);
    }
  };
  const save = (compression = 'lz4') => {
    if ((exports.vm_save_snapshot(COMPRESSION[compression]) | 0) !== 0) throw new Error(`kido: vm_save_snapshot: ${lastError()}`);
    const at = exports.vm_snapshot_ptr() >>> 0;
    const bytes = memory().slice(at, at + (exports.vm_snapshot_len() >>> 0));
    exports.vm_snapshot_clear();
    return bytes;
  };
  return { manifest, disk, stats, compiled: () => compiler?.compiled() ?? 0, until, type, shell, ready, setup, save, console: () => text, step };
}
