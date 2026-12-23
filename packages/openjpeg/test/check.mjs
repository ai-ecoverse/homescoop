import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

function markers(cs, assert, what) {
  assert.equal(cs.readUInt16BE(0), 0xff4f, `${what}: starts with SOC`);
  assert.equal(cs.readUInt16BE(2), 0xff51, `${what}: SIZ follows SOC`);
  const main = [];
  let p = 2;
  while (cs.readUInt16BE(p) !== 0xff90) {
    const m = cs.readUInt16BE(p);
    const len = cs.readUInt16BE(p + 2);
    main.push({ m, body: cs.subarray(p + 4, p + 2 + len) });
    p += 2 + len;
  }
  const tiles = [];
  while (cs.readUInt16BE(p) === 0xff90) {
    const psot = cs.readUInt32BE(p + 6);
    tiles.push({ isot: cs.readUInt16BE(p + 4), psot });
    assert.ok(psot > 14, `${what}: tile-part ${tiles.length - 1} has a length`);
    p += psot;
  }
  assert.equal(p, cs.length - 2, `${what}: the tile-parts' Psot lengths cover the codestream`);
  assert.equal(cs.readUInt16BE(p), 0xffd9, `${what}: ends with EOC`);
  const get = (m) => main.find((x) => x.m === m)?.body;
  const siz = get(0xff51);
  const cod = get(0xff52);
  assert.ok(siz && cod, `${what}: SIZ and COD in the main header`);
  const comps = siz.readUInt16BE(34);
  return {
    tiles,
    siz: {
      x: siz.readUInt32BE(2),
      y: siz.readUInt32BE(6),
      x0: siz.readUInt32BE(10),
      y0: siz.readUInt32BE(14),
      tx: siz.readUInt32BE(18),
      ty: siz.readUInt32BE(22),
      comps: Array.from({ length: comps }, (_, i) => [...siz.subarray(36 + 3 * i, 39 + 3 * i)]),
    },
    cod: { layers: cod.readUInt16BE(2), mct: cod[4], levels: cod[5], transform: cod[9] },
    com: main.filter((x) => x.m === 0xff64).map((x) => ({ rcom: x.body.readUInt16BE(0), text: x.body.toString('latin1', 2) })),
  };
}

function boxes(buf, assert, what) {
  const out = [];
  let p = 0;
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    assert.ok(len >= 8 && p + len <= buf.length, `${what}: box ${type} fits`);
    out.push({ type, body: buf.subarray(p + 8, p + len) });
    p += len;
  }
  return out;
}

export default async function ({ assert, dir, stdout, version, pkg, pkgConfig }) {
  const sub = `openjpeg-${version.split('.').slice(0, 2).join('.')}`;
  const cflags = pkgConfig('--cflags', 'libopenjp2').split(/\s+/).filter(Boolean);
  assert.deepEqual(cflags.map((f) => (f.startsWith('-I') ? `-I${relative(pkg, resolve(f.slice(2)))}` : f)), [`-Iinclude/${sub}`], `pkg-config --cflags libopenjp2 names include/${sub}, upstream's header directory`);
  assert.equal(relative(pkg, resolve(pkgConfig('--variable=includedir', 'libopenjp2'))), `include/${sub}`, `libopenjp2.pc's includedir is include/${sub}, as upstream's`);
  assert.deepEqual(readdirSync(join(pkg, 'include'), { recursive: true }).sort(), [sub, `${sub}/openjpeg.h`, `${sub}/opj_config.h`], `include/ holds upstream's two installed headers, ${sub}/openjpeg.h and ${sub}/opj_config.h, and nothing else`);
  const v = version.replaceAll('.', '\\.');
  assert.match(stdout, new RegExp(`^openjpeg ${v}$`, 'm'), 'opj_version() is the recipe version');
  assert.match(stdout, new RegExp(`^header ${v}$`, 'm'), "opj_config.h's OPJ_VERSION_* is the recipe version");

  const j2k = markers(readFileSync(join(dir, 'probe.j2k')), assert, 'probe.j2k');
  assert.deepEqual([j2k.siz.x, j2k.siz.y, j2k.siz.x0, j2k.siz.y0, j2k.siz.tx, j2k.siz.ty], [64, 48, 0, 0, 32, 32], 'probe.j2k SIZ: 64x48, 32x32 tiles');
  assert.deepEqual(j2k.siz.comps, [[7, 1, 1], [7, 1, 1], [7, 1, 1]], 'probe.j2k SIZ: three unsigned 8-bit components, no subsampling');
  assert.deepEqual(j2k.tiles.map((t) => t.isot), [0, 1, 2, 3], 'probe.j2k: one tile-part for each of the 2x2 tiles');
  assert.deepEqual(j2k.cod, { layers: 1, mct: 1, levels: 3, transform: 1 }, 'probe.j2k COD: one layer, RCT, three decompositions, 5-3 reversible');
  assert.deepEqual(j2k.com, [{ rcom: 1, text: 'homescoop openjpeg probe' }], 'probe.j2k COM: the probe comment');

  const jp2 = boxes(readFileSync(join(dir, 'probe.jp2')), assert, 'probe.jp2');
  assert.deepEqual(jp2.map((b) => b.type), ['jP  ', 'ftyp', 'jp2h', 'jp2c'], 'probe.jp2 top-level boxes');
  assert.deepEqual([...jp2[0].body], [0x0d, 0x0a, 0x87, 0x0a], 'probe.jp2 signature box');
  assert.equal(jp2[1].body.toString('latin1', 0, 4), 'jp2 ', 'probe.jp2 ftyp brand');
  const head = boxes(jp2[2].body, assert, 'probe.jp2 jp2h');
  const ihdr = head.find((b) => b.type === 'ihdr')?.body;
  const colr = head.find((b) => b.type === 'colr')?.body;
  assert.ok(ihdr && colr, 'probe.jp2 jp2h has ihdr and colr');
  assert.deepEqual([ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr.readUInt16BE(8), ihdr[10], ihdr[11]], [48, 64, 3, 7, 7], 'probe.jp2 ihdr: 48 rows, 64 columns, three 8-bit components, wavelet');
  assert.deepEqual([colr[0], colr.readUInt32BE(3)], [1, 16], 'probe.jp2 colr: enumerated sRGB');
  const cs = markers(jp2[3].body, assert, 'probe.jp2 jp2c');
  assert.deepEqual([cs.siz.x, cs.siz.y, cs.siz.tx, cs.siz.ty, cs.tiles.length], [64, 48, 64, 48, 1], 'probe.jp2 codestream: one 64x48 tile');
  assert.deepEqual(cs.cod, { layers: 2, mct: 1, levels: 3, transform: 0 }, 'probe.jp2 COD: two layers, ICT, three decompositions, 9-7 irreversible');
  assert.deepEqual(cs.com, [{ rcom: 1, text: `Created by OpenJPEG version ${version}` }], "probe.jp2 COM: the encoder's default comment names the recipe version");

  const { patches } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).homescoop;
  assert.deepEqual(patches, ['CVE-2026-107080.patch', 'CVE-2026-6192.patch', 'TEMP-1153269-522F63.patch'], 'the library is built with the fixes that no OpenJPEG release has');
}
