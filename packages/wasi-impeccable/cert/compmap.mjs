import { deflateSync } from 'node:zlib';

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(bytes) {
  let x = 0xffffffff;
  for (const b of bytes) x = TABLE[(x ^ b) & 0xff] ^ (x >>> 8);
  return (x ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
}

function comp(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const px = [];
    for (let x = 0; x < width; x++) {
      const banner = x >= 40 && x < 160 && y >= 20 && y < 60;
      const caption = x >= 40 && x < 120 && y >= 80 && y < 90;
      px.push(...(banner ? [200, 60, 40, 255] : caption ? [30, 30, 30, 255] : [245, 240, 230, 255]));
    }
    rows.push(Buffer.concat([Buffer.from([0]), Buffer.from(px)]));
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export default async function ({ run, write, read, assert }) {
  const H = '/home/impcomp';
  const site = `${H}/site`;
  const regions = {
    regions: [
      { id: 'banner', kind: 'plate', box: { x: 0.1, y: 0.08, w: 0.8, h: 0.5 }, note: 'the red banner' },
      { id: 'caption', kind: 'text', box: { x: 0.15, y: 0.62, w: 0.5, h: 0.15 }, note: 'the caption under it' },
    ],
  };
  await write(`${site.slice(1)}/comp.png`, comp(200, 120));
  await write(`${site.slice(1)}/regions.json`, `${JSON.stringify(regions)}\n`);
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const imp = (args) => run(['impeccable', 'comp-spec', '--comp', 'comp.png', '--regions', 'regions.json', '--inspect-map', ...args], { cwd: site, env: { HOME: H } });
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const clean = (label, r) => assert.ok(!/panicked|no pids|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const TAIL = '2 regions, 0 errors, 0 partial masks to inspect. Zero errors does not certify crop accuracy. Reference only; no build state or approvals changed.\n';
  const FILES = ['comp.png', 'fonts', 'index.html', 'overlay.png', 'reference-1.png', 'region-1.png', 'region-2.png', 'report.json'];
  const report = async (dir) => {
    const body = JSON.parse(await read(`${site}/${dir}/report.json`));
    assert.equal(body.tool, 'comp-spec inspect-map', JSON.stringify(body).slice(0, 800));
    assert.equal(body.referenceOnly, true);
    assert.equal(body.stateChanged, false);
    assert.equal(body.comp, 'comp.png');
    assert.deepEqual(body.compSize, { width: 200, height: 120 });
    assert.equal(body.inputRegionCount, 2);
    assert.deepEqual(body.issues, []);
    assert.deepEqual(body.regions.map((r) => [r.id, r.kind, r.note, r.px]), [
      ['banner', 'plate', 'the red banner', { x: 20, y: 10, w: 160, h: 60 }],
      ['caption', 'text', 'the caption under it', { x: 30, y: 74, w: 100, h: 18 }],
    ], JSON.stringify(body.regions).slice(0, 1500));
    assert.match(await read(`${site}/${dir}/index.html`), /<html/i);
    assert.deepEqual(await ls(`${site}/${dir}`), FILES);
    return body;
  };

  const plain = await imp([]);
  clean('comp-spec --inspect-map', plain);
  assert.equal(plain.status, 0, show('comp-spec --inspect-map', plain));
  assert.equal(plain.stderr, '', show('comp-spec --inspect-map', plain));
  const m = /^MAP (\.impeccable\/build\/map-inspections\/\d+-\d+)\/index\.html\nOVERLAY \1\/overlay\.png\n/.exec(plain.stdout);
  assert.ok(m, show('comp-spec --inspect-map', plain));
  assert.equal(plain.stdout, `MAP ${m[1]}/index.html\nOVERLAY ${m[1]}/overlay.png\n${TAIL}`, show('comp-spec --inspect-map', plain));
  await report(m[1]);
  assert.deepEqual(await ls(`${site}/.impeccable/build/map-inspections`), [m[1].split('/').pop()]);

  const named = await imp(['--out-dir', 'insp']);
  clean('comp-spec --inspect-map --out-dir insp', named);
  assert.equal(named.status, 0, show('comp-spec --inspect-map --out-dir insp', named));
  assert.equal(named.stderr, '', show('comp-spec --inspect-map --out-dir insp', named));
  assert.equal(named.stdout, `MAP insp/index.html\nOVERLAY insp/overlay.png\n${TAIL}`, show('comp-spec --inspect-map --out-dir insp', named));
  await report('insp');

  const json = await imp(['--out-dir', 'insp2', '--json']);
  clean('comp-spec --inspect-map --out-dir insp2 --json', json);
  assert.equal(json.status, 0, show('comp-spec --inspect-map --out-dir insp2 --json', json));
  assert.equal(json.stderr, '', show('comp-spec --inspect-map --out-dir insp2 --json', json));
  const printed = JSON.parse(json.stdout);
  assert.equal(printed.outputDir, 'insp2', json.stdout.slice(0, 800));
  const saved = await report('insp2');
  assert.deepEqual({ ...printed, outputDir: undefined }, { ...saved, outputDir: undefined });

  assert.deepEqual(await ls(site), ['.impeccable', 'comp.png', 'insp', 'insp2', 'regions.json']);
  assert.deepEqual(await ls(`${site}/.impeccable`), ['build']);
  assert.deepEqual(await ls(`${site}/.impeccable/build`), ['map-inspections']);
  assert.deepEqual(await ls(H), ['site']);
}
