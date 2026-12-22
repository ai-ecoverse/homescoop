import { phpOk } from './lib/php.mjs';

const ENCODINGS = [
  { name: 'ISO-8859-1', text: 'Füße à côté', hex: '46fcdf6520e02063f474e9', encodes: true },
  { name: 'Shift_JIS', text: '日本語テスト', hex: '93fa967b8cea836583588367', invalid: 'fd40', replaced: 'ab?@', cut: '93', encodes: true },
  { name: 'KOI8-R', text: 'Привет, мир', hex: 'f0d2c9d7c5d42c20cdc9d2', encodes: true },
  { name: 'Big5', text: '漢字測試', hex: 'ba7ea672b4fab8d5', invalid: 'a420', replaced: 'ab?', cut: 'a4', encodes: false },
  { name: 'EUC-KR', text: '한국어 시험 문장', hex: 'c7d1b1b9beee20bdc3c7e820b9aec0e5', invalid: 'c720', replaced: 'ab?', cut: 'c7', encodes: false },
];

const HEAD = `<?php
set_error_handler(function ($no, $msg) { $GLOBALS["msg"] = $msg; return true; });
$e = json_decode($argv[1], true); $name = $e["name"]; $out = [];
if (isset($e["locale"])) setlocale(LC_ALL, $e["locale"]);
$out["locale"] = setlocale(LC_CTYPE, 0);
function said(callable $f) { $GLOBALS["msg"] = ""; $r = $f(); return [$r, $GLOBALS["msg"]]; }
`;

const CONVERT = `${HEAD}
$text = $e["text"]; $bytes = hex2bin($e["hex"]);
$out["mb to"] = bin2hex(mb_convert_encoding($text, $name, "UTF-8"));
$out["mb from"] = mb_convert_encoding($bytes, "UTF-8", $name);
$out["iconv from"] = iconv($name, "UTF-8", $bytes);
[$r, $m] = said(fn() => iconv("UTF-8", $name, $text));
$out["iconv to"] = $r === false ? $m : bin2hex($r);
$n = intdiv(1 << 20, strlen($bytes)) + 1;
$longText = str_repeat($text, $n); $long = str_repeat($bytes, $n);
$out["long from"] = [iconv($name, "UTF-8", $long) === $longText, mb_convert_encoding($long, "UTF-8", $name) === $longText];
$out["long to"] = [$e["encodes"] ? iconv("UTF-8", $name, $longText) === $long : null, mb_convert_encoding($longText, $name, "UTF-8") === $long];
$file = tempnam("/tmp", "enc"); file_put_contents($file, "x" . $long);
$out["stream filter"] = file_get_contents("php://filter/read=convert.iconv.$name%2FUTF-8/resource=$file") === "x" . $longText;
unlink($file);
$chars = mb_str_split($text); $wrong = [];
for ($i = 1; $i <= 300; $i++) {
  $s = ""; for ($j = 0; $j < $i; $j++) $s .= $chars[$j % count($chars)];
  $b = mb_convert_encoding($s, $name, "UTF-8");
  if (iconv($name, "UTF-8", $b) !== $s || ($e["encodes"] && iconv("UTF-8", $name, $s) !== $b)) $wrong[] = $i;
}
$out["lengths"] = $wrong;
$xml = "<?xml version=\\"1.0\\" encoding=\\"$name\\"?>\\n<r a=\\"$bytes\\">$bytes</r>\\n";
$d = new DOMDocument();
$out["xml"] = [$d->loadXML($xml), $d->documentElement->textContent, $d->documentElement->getAttribute("a"), (string) simplexml_load_string($xml)];
$r = XMLReader::XML($xml); $r->read(); $out["xml"][] = $r->readString();
$out["xml saved"] = $e["encodes"] ? $d->saveXML() === $xml : null;
$big = new DOMDocument();
$out["xml long"] = $big->loadXML("<?xml version=\\"1.0\\" encoding=\\"$name\\"?><r>$long</r>") && $big->documentElement->textContent === $longText;
echo json_encode($out, JSON_UNESCAPED_UNICODE);
`;

const INVALID = `${HEAD}
$ok = $name === "UTF-8" ? "ok" : iconv($name, "UTF-8", "ok");
foreach (["invalid", "cut"] as $k) {
  $bad = hex2bin($e[$k]);
  $to = $name === "UTF-8" ? "UTF-16LE" : "UTF-8";
  $out[$k] = [
    said(fn() => iconv($name, $to, "ab" . $bad)),
    said(fn() => iconv($name, $to, str_repeat("ab", 100000) . $bad)),
    mb_check_encoding("ab" . $bad, $name), mb_convert_encoding("ab" . $bad, "UTF-8", $name),
    (new DOMDocument())->loadXML("<?xml version=\\"1.0\\" encoding=\\"$name\\"?><r>ab$bad</r>"),
  ];
}
$out["after"] = $ok;
echo json_encode($out);
`;

const ILLEGAL = [false, 'iconv(): Detected an illegal character in input string'];
const INCOMPLETE = [false, 'iconv(): Detected an incomplete multibyte character in input string'];

export default async function (ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const users = [
    ['root', { dir: '/tmp/php-enc' }],
    ['cone', { user: 'cone', cwd: '/home/cone', dir: '/tmp/php-enc-cone' }],
  ];
  const locales = [
    ['', 'C.UTF-8', {}],
    [' after setlocale(LC_ALL, "C")', 'C', { locale: 'C' }],
  ];
  for (const [who, opts] of users) {
    for (const [when, locale, set] of locales) {
      const run = async (code, e) => JSON.parse(await phpOk(ctx, code, { ...opts, args: [JSON.stringify({ ...e, ...set })] }));
      for (const e of ENCODINGS) {
        assert.deepEqual(await run(CONVERT, e), {
          locale,
          'mb to': e.hex,
          'mb from': e.text,
          'iconv from': e.text,
          'iconv to': e.encodes ? e.hex : `iconv(): Wrong encoding, conversion from "UTF-8" to "${e.name}" is not allowed`,
          'long from': [true, true],
          'long to': [e.encodes ? true : null, true],
          'stream filter': true,
          lengths: [],
          xml: [true, e.text, e.text, e.text, e.text],
          'xml saved': e.encodes ? true : null,
          'xml long': true,
        }, `legacy encodings: ${e.name} as ${who}${when}`);
      }
      for (const e of [{ name: 'UTF-8', invalid: 'f5', replaced: 'ab?', cut: 'e697' }, ...ENCODINGS.filter((x) => x.invalid)]) {
        const got = await run(INVALID, e);
        const refused = (message, replaced) => [message, message, false, replaced, false];
        assert.deepEqual(got, {
          locale,
          invalid: refused(ILLEGAL, e.replaced),
          cut: refused(INCOMPLETE, 'ab?'),
          after: 'ok',
        }, `legacy encodings: invalid ${e.name} as ${who}${when}`);
      }
    }
  }
}
