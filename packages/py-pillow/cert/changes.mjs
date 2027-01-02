const SCRIPT = String.raw`
import io, json, warnings
from PIL import Image, ImageDraw, ImageFilter, ImageFont
out = {}
def row(name, f):
    try:
        out[name] = f()
    except Exception as e:
        out[name] = type(e).__name__ + ": " + str(e)
def quantize():
    im = Image.new("RGB", (64, 64))
    im.putdata([(x * 4, y * 4, (x + y) * 2) for y in range(64) for x in range(64)])
    default = im.quantize(16).convert("RGB").tobytes()
    return [default == im.quantize(16, method=m).convert("RGB").tobytes() for m in (Image.Quantize.FASTOCTREE, Image.Quantize.MEDIANCUT)]
def text():
    im = Image.new("RGB", (40, 40))
    ImageDraw.Draw(im, "RGBA").text((0, 0), "M", font=ImageFont.load_default(size=40), fill=(255, 255, 255, 128))
    return im.getextrema()[0][1]
def bmp():
    b = io.BytesIO()
    Image.new("RGBA", (2, 2), (1, 2, 3, 4)).save(b, "BMP")
    im = Image.open(b)
    return [im.mode, list(im.getpixel((0, 0)))]
def blur():
    im = Image.new("I;16", (9, 9))
    im.putpixel((4, 4), 60000)
    return 0 < im.filter(ImageFilter.GaussianBlur(1)).getpixel((4, 4)) < 60000
def putpixel():
    with warnings.catch_warnings(record=True) as seen:
        warnings.simplefilter("always")
        Image.new("P", (2, 2)).putpixel((0, 0), [1, 2, 3])
    return [w.category.__name__ for w in seen]
row("quantize", quantize)
row("text", text)
row("bmp", bmp)
row("crop", lambda: [Image.new("L", (20, 20)).crop((0, 0, x + 0.5, 5)).size[0] for x in (4, 5)])
row("blur", blur)
row("putpixel", putpixel)
print(json.dumps(out))
`;

const WANT = {
  quantize: [true, false],
  text: 128,
  bmp: ['RGBA', [1, 2, 3, 4]],
  crop: [5, 6],
  blur: true,
  putpixel: ['DeprecationWarning'],
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/pil_changes.py', SCRIPT);
  const r = await run(['python3', '/tmp/pil_changes.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const bad = Object.keys(WANT).filter((k) => JSON.stringify(out[k]) !== JSON.stringify(WANT[k]));
  assert.ok(bad.length === 0, `not as the README's "What changes in Pillow 13.1" says: ${bad.map((k) => `${k} ${JSON.stringify(out[k])}`).join(', ')}`);
  console.log("Pillow 13.1's changes: quantize() uses FASTOCTREE, half-transparent text is blended, BMP keeps alpha, crop() rounds .5 up, I;16 images can be blurred, putpixel() with a list warns");
}
