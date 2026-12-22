import { php } from './lib/php.mjs';

const HEAD = `<?php
if (isset($argv[1])) setlocale(LC_ALL, $argv[1]);
set_error_handler(function ($no, $msg) { $GLOBALS["msg"] = $msg; return true; });
function euckr(string $s) { $GLOBALS["msg"] = ""; $r = iconv("EUC-KR", "UTF-8", $s); return [$r === false ? false : bin2hex($r), $GLOBALS["msg"]]; }
`;

const ONE = `${HEAD}
echo json_encode(euckr("\\xc8\\x41"));
`;

const SWEEP = `${HEAD}
$converted = 0; $refused = 0; $wrong = [];
foreach ([0x80, 0xa1, 0xb0, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xfd, 0xfe, 0xff] as $lead) for ($trail = 0; $trail < 256; $trail++) {
  $s = chr($lead) . chr($trail);
  [$r, $m] = euckr($s);
  $long = euckr(str_repeat("ab", 30) . $s)[0];
  if ($r === false) { $refused++; $ok = $long === false && preg_match("/^iconv\\\\(\\\\): Detected an (illegal character|incomplete multibyte character) in input string$/", $m); }
  else { $converted++; $ok = $m === "" && $long === str_repeat("6162", 30) . $r && mb_check_encoding(hex2bin($r), "UTF-8") && mb_strlen(hex2bin($r), "UTF-8") <= 2; }
  if (mb_check_encoding($s, "EUC-KR") && bin2hex(mb_convert_encoding($s, "UTF-8", "EUC-KR")) !== $r) $ok = false;
  if (!$ok) $wrong[] = bin2hex($s);
}
echo json_encode(["converts some" => $converted > 0, "refuses some" => $refused > 0, "wrong" => $wrong]);
`;

export default async function (ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const users = [
    ['root', { dir: '/tmp/php-euckr' }],
    ['cone', { user: 'cone', cwd: '/home/cone', dir: '/tmp/php-euckr-cone' }],
  ];
  for (const [who, opts] of users) {
    for (const [when, args] of [['', []], [' after setlocale(LC_ALL, "C")', ['C']]]) {
      const one = await php(ctx, ONE, { ...opts, args });
      assert.deepEqual([one.status, one.stdout], [0, '[false,"iconv(): Detected an illegal character in input string"]'], `EUC-KR c8 41, which is no character, is refused as ${who}${when}: rc ${one.status} ${one.stderr}`);
      const all = await php(ctx, SWEEP, { ...opts, args });
      assert.equal(all.status, 0, all.stderr);
      assert.deepEqual(JSON.parse(all.stdout), { 'converts some': true, 'refuses some': true, wrong: [] }, `EUC-KR two-byte sequences as ${who}${when}`);
    }
  }
}
