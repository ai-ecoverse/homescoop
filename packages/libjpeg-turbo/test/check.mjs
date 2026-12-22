import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const W = 77;
const H = 53;
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (_, u) => (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)));

function source(x, y, c) {
  const texture = ((x * 7) ^ (y * 13)) & 15;
  if (c === 0) return 20 + Math.trunc((x * 200) / (W - 1)) + texture;
  if (c === 1) return 20 + Math.trunc((y * 200) / (H - 1)) + texture;
  return 220 - Math.trunc(((x + y) * 200) / (W + H - 2)) + texture;
}

function parse(jpg, assert, what) {
  assert.equal(jpg.readUInt16BE(0), 0xffd8, `${what}: starts with SOI`);
  assert.equal(jpg.readUInt16BE(jpg.length - 2), 0xffd9, `${what}: ends with EOI`);
  const out = { quant: [], dc: [], ac: [], scans: [], app0: '' };
  let p = 2;
  while (jpg.readUInt16BE(p) !== 0xffd9) {
    const marker = jpg.readUInt16BE(p);
    const body = jpg.subarray(p + 4, p + 2 + jpg.readUInt16BE(p + 2));
    p += 4 + body.length;
    if (marker === 0xffe0) out.app0 = body.toString('latin1', 0, 5);
    else if (marker === 0xffdb) for (let i = 0; i < body.length; i += 65) out.quant[body[i]] = body.subarray(i + 1, i + 65);
    else if (marker === 0xffc4) tables(body, out);
    else if (marker === 0xffc0 || marker === 0xffc2) {
      const comps = Array.from({ length: body[5] }, (_, i) => ({ id: body[6 + 3 * i], sampling: body[7 + 3 * i], quant: body[8 + 3 * i] }));
      out.sof = { marker, precision: body[0], h: body.readUInt16BE(1), w: body.readUInt16BE(3), comps };
    } else {
      assert.equal(marker, 0xffda, `${what}: marker ${marker.toString(16)} is one the encoder writes`);
      const comps = Array.from({ length: body[0] }, (_, i) => ({ id: body[1 + 2 * i], tables: body[2 + 2 * i] }));
      const [ss, se, a] = body.subarray(1 + 2 * body[0]);
      const start = p;
      while (jpg[p] !== 0xff || jpg[p + 1] === 0) p++;
      out.scans.push({ comps, ss, se, al: a & 15, data: jpg.subarray(start, p) });
    }
  }
  return out;
}

function tables(body, out) {
  for (let i = 0; i < body.length; ) {
    const codes = new Map();
    let at = i + 17;
    for (let len = 1, code = 0; len <= 16; len++, code <<= 1) for (let n = body[i + len]; n > 0; n--) codes.set((1 << len) | code++, body[at++]);
    out[body[i] >> 4 ? 'ac' : 'dc'][body[i] & 15] = codes;
    i = at;
  }
}

function decode({ quant, dc, ac, sof, scans: [scan] }) {
  const data = scan.data;
  let at = 0;
  let left = 8;
  const bit = () => {
    if (!left) {
      at += data[at] === 0xff ? 2 : 1;
      left = 8;
    }
    return (data[at] >> --left) & 1;
  };
  const symbol = (codes) => {
    let code = 1;
    while (!codes.has(code)) {
      code = (code << 1) | bit();
      if (code >= 1 << 17) throw new Error('no such Huffman code');
    }
    return codes.get(code);
  };
  const value = (bits) => {
    let v = 0;
    for (let i = 0; i < bits; i++) v = (v << 1) | bit();
    return bits && v < 1 << (bits - 1) ? v - (1 << bits) + 1 : v;
  };
  const planes = sof.comps.map(() => new Float64Array(sof.w * sof.h));
  const last = sof.comps.map(() => 0);
  for (let by = 0; by < sof.h; by += 8)
    for (let bx = 0; bx < sof.w; bx += 8)
      sof.comps.forEach((comp, c) => {
        const { tables: t } = scan.comps[c];
        const coef = new Float64Array(64);
        last[c] += value(symbol(dc[t >> 4]));
        coef[0] = last[c] * quant[comp.quant][0];
        for (let k = 1; k < 64; k++) {
          const rs = symbol(ac[t & 15]);
          if (!rs) break;
          k += rs >> 4;
          if (rs & 15) coef[ZIGZAG[k]] = value(rs & 15) * quant[comp.quant][k];
        }
        for (let y = 0; y < 8 && by + y < sof.h; y++)
          for (let x = 0; x < 8 && bx + x < sof.w; x++) {
            let s = 128;
            for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) s += COS[y][v] * COS[x][u] * coef[v * 8 + u];
            planes[c][(by + y) * sof.w + bx + x] = s;
          }
      });
  const rgb = new Float64Array(sof.w * sof.h * 3);
  for (let i = 0; i < sof.w * sof.h; i++) {
    const [y, cb, cr] = [planes[0][i], planes[1][i] - 128, planes[2][i] - 128];
    rgb.set([y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb], i * 3);
  }
  return rgb;
}

function compare(n, a, b) {
  let max = 0;
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a(i) - b(i));
    max = Math.max(max, d);
    mean += d / n;
  }
  return { max, mean };
}

async function users({ assert, dir }) {
  const pin = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@ai-ecoverse/slicc-kernel'];
  const nm = join(dir, 'nm');
  mkdirSync(nm);
  execFileSync('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', process.env.HOMESCOOP_CERT_KERNEL ?? `@ai-ecoverse/slicc-kernel@${pin}`], { stdio: 'inherit' });
  const kernelDir = join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  const { createNodeKernel } = await import(pathToFileURL(join(kernelDir, 'dist/node.js')).href);
  const kernel = await createNodeKernel({ users: process.env.HOMESCOOP_JPEG_USERS ?? 'enforce', emscripten: 'kernel' });
  try {
    const probe = '/node_modules/jpeg-probe';
    await kernel.writeFile(`${probe}/package.json`, JSON.stringify({ name: 'jpeg-probe', version: '0.0.0', slicc: { abi: 'emscripten', commands: { 'jpeg-probe': { glue: 'probe.js', wasm: 'probe.wasm' } } } }));
    for (const f of ['probe.js', 'probe.wasm']) await kernel.writeFile(`${probe}/${f}`, readFileSync(join(dir, f)));
    await kernel.users.add({ name: 'jpeg' });
    const run = (user, ...argv) => kernel.run(['jpeg-probe', ...argv], { user, cwd: '/' });
    const show = (r) => `rc ${r.status}\n${r.stdout}${r.stderr}`;
    for (const [user, home] of [['root', '/root'], ['jpeg', '/home/jpeg']]) {
      const r = await run(user, home);
      assert.equal(r.status, 0, `users: every probe row passes as ${user}: ${show(r)}`);
      assert.match(r.stdout, /^probe ok$/m, `users: every probe row passes as ${user}`);
      for (const f of ['baseline.jpg', 'subsampled.jpg', 'progressive.jpg', 'baseline.rgb', 'baseline.rgb12']) {
        assert.ok(readFileSync(join(dir, f)).equals(Buffer.from(await kernel.readFile(`${home}/${f}`))), `users: ${user}'s ${f} is the host run's, byte for byte`);
      }
    }
    const shared = '/srv/shared.jpg';
    await kernel.writeFile(shared, readFileSync(join(dir, 'baseline.jpg')));
    const pixels = new RegExp(`^0 ${W}x${H} max [0-4]$`, 'm');
    for (const [mode, user, ok] of [[0o644, 'jpeg', true], [0o600, 'root', true], [0o600, 'jpeg', false]]) {
      await kernel.chmod(shared, mode);
      const r = await run(user, 'decode', shared);
      if (ok) assert.match(`${r.status} ${r.stdout}`, pixels, `users: ${user} decodes root's ${mode.toString(8)} JPEG: ${show(r)}`);
      else assert.ok(r.status === 1 && /Permission denied/.test(r.stdout), `users: the non-root user is refused root's ${mode.toString(8)} JPEG: ${show(r)}`);
    }
    const refused = await run('jpeg', 'encode', '/srv/jpeg.jpg');
    assert.ok(refused.status === 1 && /Permission denied/.test(refused.stdout), `users: the non-root user cannot encode into root's directory: ${show(refused)}`);
    const { version } = JSON.parse(readFileSync(join(kernelDir, 'package.json'), 'utf8'));
    console.log(`   users: root and a non-root user pass every row on slicc-kernel ${version}, and root's 0600 file and directory refuse the non-root user`);
  } finally {
    kernel.terminate();
  }
}

export default async function ({ assert, dir, stdout, version, pkg }) {
  assert.match(stdout, new RegExp(`^header ${version.replaceAll('.', '\\.')}$`, 'm'), "jconfig.h's LIBJPEG_TURBO_VERSION_NUMBER is the recipe version");
  const archive = readFileSync(join(pkg, 'lib/libjpeg.a'));
  assert.deepEqual([...new Set(archive.toString('latin1').match(/libjpeg-turbo version [\w.]+/g))], [`libjpeg-turbo version ${version}`], 'lib/libjpeg.a names the recipe version');
  assert.ok(archive.equals(readFileSync(join(pkg, 'lib/libturbojpeg.a'))), 'lib/libturbojpeg.a is lib/libjpeg.a');

  const read = (f) => readFileSync(join(dir, f));
  const base = parse(read('baseline.jpg'), assert, 'baseline.jpg');
  const shape = ({ sof }) => [sof.marker, sof.precision, sof.w, sof.h, ...sof.comps.map((c) => c.sampling)];
  assert.equal(base.app0, 'JFIF\0', 'baseline.jpg: a JFIF header');
  assert.deepEqual(shape(base), [0xffc0, 8, W, H, 0x11, 0x11, 0x11], 'baseline.jpg: SOF0, 8 bits, 77x53, 4:4:4');
  assert.equal(base.scans.length, 1, 'baseline.jpg: one scan');
  const half = parse(read('subsampled.jpg'), assert, 'subsampled.jpg');
  assert.deepEqual([...shape(half), half.scans.length], [0xffc0, 8, W, H, 0x22, 0x11, 0x11, 1], 'subsampled.jpg: SOF0, 8 bits, 77x53, 4:2:0, one scan');
  const prog = parse(read('progressive.jpg'), assert, 'progressive.jpg');
  assert.deepEqual(shape(prog), [0xffc2, 8, W, H, 0x22, 0x11, 0x11], 'progressive.jpg: SOF2, 8 bits, 77x53, 4:2:0');
  const missing = prog.sof.comps.map(() => new Array(64).fill(16));
  for (const s of prog.scans) for (const c of s.comps) missing[prog.sof.comps.findIndex((x) => x.id === c.id)].fill(s.al, s.ss, s.se + 1);
  assert.ok(prog.scans.length > 2 && missing.flat().every((al) => al === 0), `progressive.jpg: its ${prog.scans.length} scans hold every bit of every coefficient`);

  const exact = decode(base);
  const n = W * H * 3;
  const at = (i) => exact[i];
  const rgb = read('baseline.rgb');
  const rgb12 = read('baseline.rgb12');
  const src = compare(n, at, (i) => source(Math.floor(i / 3) % W, Math.floor(i / 3 / W), i % 3));
  const eight = compare(n, at, (i) => rgb[i]);
  const twelve = compare(n, at, (i) => rgb12.readUInt16LE(2 * i) / 16);
  const show = (d) => `max ${d.max.toFixed(3)} mean ${d.mean.toFixed(3)}`;
  console.log(`   independent decoder: source ${show(src)}; 8-bit output ${show(eight)}; 12-bit output ${show(twelve)}`);
  assert.ok(src.max <= 4 && src.mean <= 1, `independent decoder: baseline.jpg holds the source pixels within 4, 1 on average (${show(src)})`);
  assert.ok(eight.max <= 2 && eight.mean <= 0.5, `independent decoder: the 8-bit output is within 2 of the exact pixels, 0.5 on average (${show(eight)})`);
  assert.ok(twelve.max <= 0.25 && twelve.mean <= 0.05, `independent decoder: the 12-bit output is within 0.25 of the exact pixels, 0.05 on average (${show(twelve)})`);

  await users({ assert, dir });
}
