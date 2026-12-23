const SCRIPT = String.raw`
import io, json
from PIL import Image, ImageMath
MIN = -(2**31)
buf = io.BytesIO()
Image.new("I", (1, 1), MIN).save(buf, "TIFF")
crafted = Image.open(io.BytesIO(buf.getvalue()))
crafted.load()
def px(im):
    return [im.mode, im.getpixel((0, 0))]
def i(v):
    return Image.new("I", (1, 1), v)
def div(m, n):
    return px(ImageMath.lambda_eval(lambda a: a["m"] / a["n"], m=m, n=n))
def mod(m, n):
    return px(ImageMath.lambda_eval(lambda a: a["m"] % a["n"], m=m, n=n))
out = {
    "opened": px(crafted),
    "plain": [div(i(7), i(-1)), mod(i(7), i(-1)), div(i(-7), i(2)), mod(i(-7), i(4)), div(i(7), i(0)), mod(i(7), i(0))],
    "mod": mod(crafted, i(-1)),
}
print(json.dumps(out), flush=True)
print(json.dumps({"div": div(crafted, i(-1))}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/pil_math.py', SCRIPT);
  const r = await run(['python3', '/tmp/pil_math.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `ImageMath must not end python on INT32_MIN / -1 (CVE-2026-137940): rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  const [first, last] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(first.opened, ['I', -2147483648], r.stdout);
  assert.deepEqual(first.plain, [['I', -7], ['I', 0], ['I', -3], ['I', -3], ['I', 0], ['I', 0]], r.stdout);
  assert.deepEqual(first.mod, ['I', 0], r.stdout);
  assert.deepEqual(last.div, ['I', -2147483648], r.stdout);
  console.log('ImageMath (CVE-2026-137940): INT32_MIN from a TIFF divided by -1 gives INT32_MIN, modulo -1 gives 0; other divisions and division by zero as before');
}
