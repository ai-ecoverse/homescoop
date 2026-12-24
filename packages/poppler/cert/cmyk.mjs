import { deflateSync } from 'node:zlib';
import { pngPixels } from './inputs.mjs';
import { pdf } from './lib/pdf.mjs';

const HOME = '/home/ppcmyk';
const NATIVE = [
  { x: 20, y: 25, what: 'cyan', rgb: [0, 172, 239] },
  { x: 60, y: 25, what: 'magenta', rgb: [236, 0, 139] },
  { x: 100, y: 25, what: 'red, given as RGB', rgb: [236, 27, 36] },
  { x: 140, y: 25, what: 'a spot colour', rgb: [245, 134, 18] },
  { x: 180, y: 25, what: 'grey', rgb: [144, 142, 143] },
  { x: 12, y: 75, what: 'white in a CMYK image', rgb: [255, 255, 255] },
  { x: 37, y: 75, what: 'cyan in a CMYK image', rgb: [0, 172, 239] },
  { x: 62, y: 75, what: 'magenta in a CMYK image', rgb: [236, 0, 139] },
  { x: 87, y: 75, what: 'yellow in a CMYK image', rgb: [255, 241, 0] },
  { x: 112, y: 75, what: 'red in an RGB image', rgb: [236, 27, 36] },
  { x: 137, y: 75, what: 'green in an RGB image', rgb: [0, 166, 79] },
  { x: 162, y: 75, what: 'blue in an RGB image', rgb: [46, 49, 145] },
  { x: 187, y: 75, what: 'yellow in an RGB image', rgb: [255, 241, 0] },
];
const IMAGE = [[0, 0, 0, 0], [255, 0, 0, 0], [0, 255, 0, 0], [0, 0, 255, 0]];
const page = (resources, contents, more) => pdf([
  { dict: '/Type /Catalog /Pages 2 0 R' },
  { dict: '/Type /Pages /Kids [3 0 R] /Count 1' },
  { dict: `/Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << ${resources} >> /Contents 4 0 R` },
  { dict: '', stream: Buffer.from(contents) },
  ...more,
]);
const image = (width, height, space, filter, stream, more = '') => ({ dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${space} /BitsPerComponent 8 /Filter /${filter}${more}`, stream });

const DOCUMENT = page(
  '/ColorSpace << /CS1 [/Separation /Orange /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.5 1 0] /N 1 >>] >> /XObject << /Im1 5 0 R /Im2 6 0 R >>',
  '1 0 0 0 k 0 50 40 50 re f 0 1 0 0 k 40 50 40 50 re f 1 0 0 rg 80 50 40 50 re f /CS1 cs 1 scn 120 50 40 50 re f 0.5 g 160 50 40 50 re f q 100 0 0 50 0 0 cm /Im1 Do Q q 100 0 0 50 100 0 cm /Im2 Do Q',
  [
    image(4, 1, 'DeviceCMYK', 'FlateDecode', deflateSync(Buffer.from(IMAGE.flat()))),
    image(4, 1, 'DeviceRGB', 'FlateDecode', deflateSync(Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]))),
  ],
);

export default async function (ctx) {
  const { run, assert } = ctx;
  const go = async (argv, stdin) => {
    const r = await run(argv, { cwd: HOME, stdin });
    assert.deepEqual([r.status, r.stderr], [0, ''], argv.join(' '));
    return r.stdout;
  };
  const bytes = async (file) => Buffer.from(await go(['base64', '-w0', file]), 'base64');
  const put = (file, data) => go(['bash', '-c', `base64 -d > ${file}`], data.toString('base64'));
  const made = await run(['mkdir', '-p', HOME], { cwd: '/home' });
  assert.equal(made.status, 0, made.stderr);
  await put('in.pdf', DOCUMENT);
  const check = async (file, tolerance, flags) => {
    const png = pngPixels(await bytes(file));
    assert.deepEqual([png.w, png.h], [200, 100], `${flags}: the size`);
    for (const { x, y, what, rgb } of NATIVE) {
      const got = png.at(x, y);
      assert.ok(got.every((v, i) => Math.abs(v - rgb[i]) <= tolerance), `${flags}: ${what} is as native poppler draws it: ${got}, native ${rgb}`);
    }
  };

  await go(['pdftoppm', '-r', '72', '-overprint', '-png', 'in.pdf', 'over']);
  await check('over-1.png', 0, '-overprint');
  for (const flags of [['-jpegcmyk'], ['-jpegcmyk', '-overprint']]) {
    await go(['pdftoppm', '-r', '72', ...flags, 'in.pdf', 'cmyk']);
    const jpeg = await bytes('cmyk-1.jpg');
    await put('back.pdf', page('/XObject << /Im1 5 0 R >>', 'q 200 0 0 100 0 0 cm /Im1 Do Q', [image(200, 100, 'DeviceCMYK', 'DCTDecode', jpeg, ' /Decode [1 0 1 0 1 0 1 0]')]));
    await go(['pdftoppm', '-r', '72', '-overprint', '-png', 'back.pdf', 'back']);
    await check('back-1.png', 4, flags.join(' '));
  }
  console.log(`cmyk: pdftoppm -overprint, -jpegcmyk and both draw ${NATIVE.length} fills and image pixels in native poppler's colours`);
}
