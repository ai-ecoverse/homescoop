const SCRIPT = String.raw`
import io, json
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable, sfnt
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder([".notdef"]); fb.setupCharacterMap({}); fb.setupGlyf({".notdef": TTGlyphPen(None).glyph()})
fb.setupHorizontalMetrics({".notdef": (500, 0)}); fb.setupHorizontalHeader()
fb.setupNameTable({"familyName": "P", "styleName": "R"}); fb.setupOS2(); fb.setupPost()
zeros = newTable("ZERO"); zeros.data = bytes(20_000_000)
fb.font["ZERO"] = zeros; fb.font.flavor = "woff"
def opened():
    try:
        return ["opened", len(TTFont(io.BytesIO(woff.getvalue()))["ZERO"].data)]
    except Exception as e:
        return [type(e).__name__, str(e)]
limit = getattr(sfnt, "WOFF_MAX_COMPRESSION_RATIO", None)
sfnt.WOFF_MAX_COMPRESSION_RATIO = None
woff = io.BytesIO(); fb.font.save(woff)
unlimited = opened()
sfnt.WOFF_MAX_COMPRESSION_RATIO = limit
print(json.dumps({"size": len(woff.getvalue()), "unlimited": unlimited, "limited": opened()}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/fonttools_woff_limits.py', SCRIPT);
  const r = await run(['python3', '/tmp/fonttools_woff_limits.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(out.size < 40000, `the WOFF is small: ${JSON.stringify(out)}`);
  assert.deepEqual(out.unlimited, ['opened', 20000000], JSON.stringify(out));
  assert.ok(out.limited[0] === 'TTLibError' && /exceeds maximum compression ratio 100/.test(out.limited[1]), `a WOFF that inflates 1,000 to 1 is refused, got ${JSON.stringify(out.limited)}`);
  console.log(`woff limits: a ${out.size}-byte WOFF that inflates to 20 MB is refused (${out.limited[1]})`);
}
