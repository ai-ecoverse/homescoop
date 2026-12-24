import { readFileSync } from 'node:fs';

const PINNED = /^ {4}- "@ai-ecoverse\/wasm-libjpeg-turbo@(\d+\.\d+\.\d+)-\d+"$/m.exec(readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8'))[1];
const CWD = '/home/qpjpeg';
const W = 48;
const H = 32;
const COLOURS = [[200, 40, 40], [40, 160, 60], [40, 60, 200], [230, 200, 60]];
const GRAYS = [[40], [110], [170], [230]];
const area = (x, y) => (y < 16 ? Number(x >= 16) : 2 + Number(x >= 32));
const inside = (x, y) => area(x - 2, y - 2) === area(x + 2, y + 2) && area(x - 2, y + 2) === area(x + 2, y - 2) && area(x - 2, y - 2) === area(x - 2, y + 2);
const JPEGS = {
  baseline: [COLOURS, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAgADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxSiiivzc/tU9DooornP8AJ8KKKKAPDKKKK/0TP1MKKKKAP1Iooor/AB0P30//2Q=='],
  progressive: [COLOURS, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAgADADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAYI/8QAGAEAAwEBAAAAAAAAAAAAAAAAAAYIAwf/2gAMAwEAAhADEAAAAYkLfaqIZyeAQoolqANSCOn7/8QAFBABAAAAAAAAAAAAAAAAAAAAQP/aAAgBAQABBQJH/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAwEBPwFf/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAgEBPwFf/8QAFBABAAAAAAAAAAAAAAAAAAAAQP/aAAgBAQAGPwJH/8QAFBABAAAAAAAAAAAAAAAAAAAAQP/aAAgBAQABPyFH/9oADAMBAAIAAwAAABD0EH773//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQMBAT8QX//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQIBAT8QX//EABQQAQAAAAAAAAAAAAAAAAAAAED/2gAIAQEAAT8QR//Z'],
  'with restart markers': [COLOURS, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAgADADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAG/9oADAMBAAIRAxEAPwDxSvzc/tUKAPQ65z/J8KACgAoA/9DxSvzc/tUKAPQ65z/J8KACgAoA/9H5kr+wz4cKACgAoA/Uiv8AHQ/fQoA//9L5kr+wz4cKACgAoA/Uiv8AHQ/fQoA//9k='],
  gray: [GRAYS, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAAgADABAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APhSivruiiivkSivruiiivqCiiivqCivl+iiivqCiv/Z'],
};

function pdf(jpeg, colourSpace) {
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im1 Do Q`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /${colourSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg.toString('latin1')}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

export default async function jpeg(ctx) {
  const { run, write, assert } = ctx;
  const wasm = (await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/qpdf.wasm`)).toString('latin1');
  const found = [...wasm.matchAll(/libjpeg-turbo version (\d+(?:\.\d+)+) /g)].map((m) => m[1]);
  assert.deepEqual(found, [PINNED], 'bin/qpdf.wasm links the pinned libjpeg-turbo');
  const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(notices.includes(`\n## libjpeg-turbo ${PINNED} (@ai-ecoverse/wasm-libjpeg-turbo)\n`), `THIRD-PARTY-NOTICES.md names libjpeg-turbo ${PINNED}`);

  assert.deepEqual(ctx.installed[0].homescoop.patches, ['jpeg-error-message.patch'], "qpdf is built with our patch for libjpeg's errors");

  for (const [what, [areas, base64]] of Object.entries(JPEGS)) {
    const source = Buffer.from(base64, 'base64');
    await write(`${CWD}/in.pdf`, pdf(source, areas === GRAYS ? 'DeviceGray' : 'DeviceRGB'));
    const check = await run(['qpdf', '--check', 'in.pdf'], { cwd: CWD });
    assert.equal(check.status, 0, `${what}: qpdf --check: ${check.stdout}${check.stderr}`);
    const stream = async (level) => {
      const r = await run(['bash', '-c', `qpdf --show-object=5 --${level} in.pdf > out`], { cwd: CWD });
      assert.equal(r.status, 0, `${what}: ${level}: ${r.stderr}`);
      return Buffer.from(await ctx.readBytes(`${CWD}/out`));
    };
    assert.ok((await stream('raw-stream-data')).equals(source), `${what}: the JPEG itself is untouched`);
    const pixels = await stream('filtered-stream-data --decode-level=all');
    const channels = areas[0].length;
    assert.equal(pixels.length, W * H * channels, `${what}: decoded size`);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!inside(x, y)) continue;
        const at = (y * W + x) * channels;
        const got = [...pixels.subarray(at, at + channels)];
        assert.ok(got.every((v, i) => Math.abs(v - areas[area(x, y)][i]) <= 6), `${what}: pixel ${x},${y} is ${got}, want ${areas[area(x, y)]}`);
      }
    }
  }
  const upstream = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  await write(`${CWD}/bad-jpeg.pdf`, upstream('bad-jpeg.pdf'));
  const bad = await run(['bash', '-c', 'qpdf --check bad-jpeg.pdf 2>&1'], { cwd: CWD });
  assert.equal(bad.stdout, upstream('bad-jpeg-check.out').toString(), "upstream's bad-jpeg.pdf: qpdf --check prints what upstream expects");
  assert.equal(bad.status, 3, "upstream's bad-jpeg.pdf: exit code");

  console.log(`jpeg: qpdf links libjpeg-turbo ${PINNED} and decodes JPEG images (${Object.keys(JPEGS).join(', ')}) to the right pixels`);
}
