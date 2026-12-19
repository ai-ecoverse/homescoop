import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

export const USER = 'cone';
export const HOME = `/home/${USER}`;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const output = (r) => `${r.stdout}${r.stderr}`;

export async function asUser(ctx) {
  await ctx.addUser({ name: USER });
  return (argv, options = {}) => ctx.run(argv, { cwd: HOME, user: USER, ...options, env: { HOME, ...(options.env ?? {}) } });
}

export async function v86Processes(run) {
  const r = await run(['ps', '-eo', 'pid,args']);
  if (r.status !== 0) throw new Error(`ps failed: ${output(r)}`);
  return r.stdout
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => /^\d+\s+v86(\s|$)/.test(l));
}

export async function stopAll(ctx, run) {
  try {
    const r = await run(['v86', 'ls', '--json']);
    for (const vm of JSON.parse(r.stdout)) await run(['v86', 'stop', '-n', vm.name, '--force']);
  } catch {}
  try {
    for (const line of await v86Processes(ctx.run)) await ctx.run(['kill', '-KILL', line.split(/\s+/)[0]]);
  } catch {}
}

export function spec(body) {
  return async (ctx) => {
    const run = await asUser(ctx);
    try {
      await body(ctx, run);
    } finally {
      await stopAll(ctx, run);
    }
  };
}

export const BUILDROOT = {
  url: 'https://i.copy.sh/buildroot-bzimage68.bin',
  size: 10068480,
  sha256: '507a759c70ab7a490a233be454d0b5b88bc667956a410b531cb4edc091e2eb1c',
};

export async function buildroot() {
  const cached = join(tmpdir(), `js-v86-cert-${BUILDROOT.sha256}.bin`);
  if (existsSync(cached)) {
    const bytes = readFileSync(cached);
    if (sha256(bytes) === BUILDROOT.sha256) return bytes;
  }
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 3000 * attempt));
    try {
      const res = await fetch(BUILDROOT.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length !== BUILDROOT.size || sha256(bytes) !== BUILDROOT.sha256) throw new Error(`got ${bytes.length} bytes, sha256 ${sha256(bytes)}`);
      mkdirSync(tmpdir(), { recursive: true });
      writeFileSync(cached, bytes);
      return bytes;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`could not download ${BUILDROOT.url}: ${last?.message}`);
}

export function png(bytes) {
  const b = Buffer.from(bytes);
  if (b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');
  let o = 8;
  let header;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o);
    const type = b.subarray(o + 4, o + 8).toString('latin1');
    const data = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9] };
    if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  if (header.depth !== 8 || ![2, 6].includes(header.color)) throw new Error(`PNG colour type ${header.color}/${header.depth}`);
  const bpp = header.color === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = header.width * bpp;
  const px = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const up = y ? px[(y - 1) * stride + x] : 0;
      const c = y && x >= bpp ? px[(y - 1) * stride + x - bpp] : 0;
      const p = a + up - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - up);
      const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      px[y * stride + x] = (line[x] + [0, a, up, (a + up) >> 1, paeth][f]) & 255;
    }
  }
  return { ...header, pixel: (x, y) => [...px.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)], px, bpp };
}
