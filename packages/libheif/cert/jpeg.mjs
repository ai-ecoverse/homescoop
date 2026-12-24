import { readFileSync } from 'node:fs';
import { fixture } from './lib/fixtures.mjs';

const PINNED = /^ {4}- "@ai-ecoverse\/wasm-libjpeg-turbo@(\d+\.\d+\.\d+)-\d+"$/m.exec(readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8'))[1];
const CWD = '/home/heifjpeg';
const CASES = [
  { input: 'rainbow-451x461.heic', width: 451, height: 461, most: 1 },
  { input: 'gradient-61x47.avif', width: 61, height: 47, most: 3 },
  { input: 'rot90-17x9.heic', width: 9, height: 17, most: 15 },
];

async function difference([jpeg, png]) {
  const pixels = async (base64, type) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none' });
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
  };
  const [a, b] = [await pixels(jpeg, 'image/jpeg'), await pixels(png, 'image/png')];
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
  return { jpeg: [a.width, a.height], png: [b.width, b.height], mean: sum / a.data.length };
}

export default async function jpeg(ctx) {
  const { page, write, assert } = ctx;
  const wasm = (await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/heif-dec.wasm`)).toString('latin1');
  const found = [...wasm.matchAll(/libjpeg-turbo version (\d+(?:\.\d+)+) /g)].map((m) => m[1]);
  assert.deepEqual(found, [PINNED], 'bin/heif-dec.wasm links the pinned libjpeg-turbo');
  const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(notices.includes(`\n## libjpeg-turbo ${PINNED} (@ai-ecoverse/wasm-libjpeg-turbo)\n`), `THIRD-PARTY-NOTICES.md names libjpeg-turbo ${PINNED}`);

  for (const { input, width, height, most } of CASES) {
    await write(`${CWD}/${input}`, await fixture(input));
    const base64 = [];
    for (const out of ['out.jpg', 'out.png']) {
      const r = await ctx.run(['heif-convert', '-q', '95', input, out], { cwd: CWD });
      assert.equal(r.status, 0, `${input} to ${out}: ${r.stderr}`);
      base64.push((await ctx.readBytes(`${CWD}/${out}`)).toString('base64'));
    }
    const got = await page.evaluate(difference, base64);
    assert.deepEqual([got.jpeg, got.png], [[width, height], [width, height]], `${input}: the size`);
    assert.ok(got.mean < most, `${input}: the browser shows the JPEG and the PNG alike; they differ by ${got.mean} of 255 on average`);
    console.log(`jpeg: ${input}: ${got.mean.toFixed(2)} of 255 between JPEG and PNG`);
  }
  console.log(`jpeg: heif-dec links libjpeg-turbo ${PINNED}, and the browser reads its JPEG files`);
}
