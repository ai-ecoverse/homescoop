import { readFileSync } from 'node:fs';

const ICONV = [
  'EUC-KR to UTF-8: 0 in=20 out=27 left=229 kept=1 ed959ceab88020ed858cec8aa4ed8ab82041424320e38080ed9e9d',
  'CP949 to UTF-8: 0 in=6 out=9 left=247 kept=1 eab082ed9ea3eb98a0',
  'EUC-KR to UTF-16LE: 0 in=4 out=4 left=252 kept=1 5cd500ae',
  'UTF-8 to EUC-KR: open EINVAL',
  'lead byte c8 then 41: EILSEQ in=0 out=0 left=256 kept=1',
  'lead byte c6 then 53: EILSEQ in=0 out=0 left=256 kept=1',
  'lead byte 80: EILSEQ in=0 out=0 left=256 kept=1',
  'lead byte ff: EILSEQ in=0 out=0 left=256 kept=1',
  'valid, then invalid: EILSEQ in=3 out=4 left=252 kept=1 41ed959c',
  'half a character: EINVAL in=1 out=1 left=255 kept=1 41',
  'room for 0: E2BIG in=0 out=0 left=0 kept=1',
  'room for 1: E2BIG in=1 out=1 left=0 kept=1 41',
  'room for 2: E2BIG in=1 out=1 left=1 kept=1 41',
  'room for 3: E2BIG in=1 out=1 left=2 kept=1 41',
  'room for 4: E2BIG in=3 out=4 left=0 kept=1 41ed959c',
  'room for 5: E2BIG in=3 out=4 left=1 kept=1 41ed959c',
  'room for 6: E2BIG in=3 out=4 left=2 kept=1 41ed959c',
  'room for 7: 0 in=5 out=7 left=0 kept=1 41ed959ceab880',
  'Shift_JIS to UTF-8: 0 in=4 out=6 left=250 kept=1 e697a5e69cac',
  'UTF-8 to Shift_JIS: 0 in=6 out=4 left=252 kept=1 93fa967b',
  'EUC-JP to UTF-8: 0 in=4 out=6 left=250 kept=1 e697a5e69cac',
  'GB18030 to UTF-8: 0 in=4 out=6 left=250 kept=1 e4bda0e5a5bd',
  'Big5 to UTF-8: 0 in=4 out=6 left=250 kept=1 e4bda0e5a5bd',
  'Latin-1 to UTF-8: 0 in=4 out=5 left=251 kept=1 636166c3a9',
  'UTF-8 to Latin-1: 0 in=5 out=4 left=252 kept=1 636166e9',
  'UTF-16 to UTF-8: 0 in=8 out=7 left=249 kept=1 ed959cf09f9880',
  'GB18030 81308130: 0 in=4 out=2 left=254 kept=1 c280',
  'GB18030 8130a539: 0 in=4 out=2 left=254 kept=1 c896',
  'GB18030 90308130: 0 in=4 out=4 left=252 kept=1 f0908080',
  'GB18030 e3329a35: 0 in=4 out=4 left=252 kept=1 f48fbfbf',
  'GB18030 e3329a36: EILSEQ in=0 out=0 left=256 kept=1',
  'GBK 80: 0 in=1 out=3 left=253 kept=1 e282ac',
  'CP932 to UTF-8: 0 in=2 out=3 left=253 kept=1 e697a5',
  'EUC-KR byte pairs 80..ff x 00..ff: converted=17048 EILSEQ=15720 other=0 partial=0 hash=1fa8564a',
  'SHIFT_JIS byte pairs 80..ff x 00..ff: converted=14943 EILSEQ=9761 other=4095 partial=8064 hash=79e25d79',
  'GBK byte pairs 80..ff x 00..ff: converted=24068 EILSEQ=8573 other=126 partial=128 hash=dc3478c0',
  'BIG5 byte pairs 80..ff x 00..ff: converted=18508 EILSEQ=14260 other=0 partial=0 hash=6c2b453f',
  'EUC-JP byte pairs 80..ff x 00..ff: converted=6942 EILSEQ=25826 other=0 partial=0 hash=1daec3dd',
  'r48text done',
];

const ENCODE = 'UTF-8 encode against wcrtomb: compared=1116164 accepted=1112064 different=0';
const DECODE = 'UTF-8 decode against mbrtowc: compared=2492672 accepted=1851264 different=0';

const PARTS = [
  { argv: ['iconv'], want: ICONV },
  { argv: ['iconv', 'C.UTF-8'], want: ['setlocale: C.UTF-8', ...ICONV] },
  {
    argv: ['utf8'],
    want: ['setlocale: C.UTF-8', `C locale, ${ENCODE}`, `C locale, ${DECODE}`, 'setlocale: C', 'setlocale: C.UTF-8', `C.UTF-8 locale, ${ENCODE}`, `C.UTF-8 locale, ${DECODE}`, 'r48text done'],
  },
  {
    argv: ['qsort'],
    want: ['qsort small: sorts=800 wrong=0', 'qsort bytes:    bcefhiknooqrtuwx', 'qsort 11405773, the smallest last: wrong=0', 'qsort 11405774, the smallest last: wrong=0', 'r48text done'],
  },
  {
    argv: ['regex'],
    want: [
      'regex (a+)(b*) on xaabby: 1-5 1-3 3-5',
      'regex \\(a\\)\\1 on xaab: 1-3 1-2 -1--1',
      'regex ^[[:alpha:]]{2,3}$ on abc: 0-3 -1--1 -1--1',
      'regex ^[[:alpha:]]{2,3}$ on abcd: no match',
      'regex H(E|x)L on shell: 1-4 2-3 -1--1',
      "regcomp (a: Missing ')'",
      'regcomp \\(a\\1\\): Invalid back reference',
      'regcomp a{256}: Invalid contents of {}',
      'regcomp (a{255}){40}: ok',
      'regcomp 20000 literals: ok',
      'regcomp 1100000 literals: Out of memory',
      'r48text done',
    ],
  },
];

export default async function ({ assert, run, variant, kernelVersion, wasm }) {
  const baseline = process.env.R48_BASELINE === '1';
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  const lines = async (argv) => {
    const r = await run(['r48text', ...argv], { cwd: '/tmp' });
    assert.equal(r.status, 0, `r48text ${argv.join(' ')}: ${r.status}`);
    return r.stdout.trimEnd().split('\n').map((l) => l.trimEnd());
  };
  if (baseline) {
    assert.equal(marker, 'wasix-sysroot 2025.9.30-47');
    const differ = [];
    for (const { argv, want } of PARTS) {
      const got = await lines(argv);
      assert.equal(got.length, want.length, `r48text ${argv.join(' ')}: ${got.length} rows`);
      want.forEach((w, i) => {
        if (got[i] !== w) differ.push(`${argv.join(' ')}: ${w.split(':')[0]}`);
      });
    }
    for (const row of ['iconv: EUC-KR to UTF-8', 'iconv: Latin-1 to UTF-8', 'iconv: lead byte c8 then 41', 'iconv C.UTF-8: lead byte c8 then 41', 'utf8: C locale, UTF-8 encode against wcrtomb', 'utf8: C locale, UTF-8 decode against mbrtowc'])
      assert.ok(differ.includes(row), `-47 was expected to differ in ${row}: ${differ.join(', ')}`);
    for (const row of ['iconv C.UTF-8: EUC-KR to UTF-8', 'iconv C.UTF-8: Latin-1 to UTF-8', 'iconv: room for 3', 'utf8: C.UTF-8 locale, UTF-8 encode against wcrtomb', 'utf8: C.UTF-8 locale, UTF-8 decode against mbrtowc'])
      assert.ok(!differ.includes(row), `-47 was expected to pass ${row}`);
    assert.deepEqual(differ.filter((d) => /^(qsort|regex)/.test(d)), ['regex: regcomp \\(a\\1\\)'], '-47 was expected to differ in one regex row and no qsort row');
    console.log(`r48text baseline (${variant}, slicc-kernel ${kernelVersion}): ${marker} differs in ${differ.length} rows: ${differ.join(', ')}`);
    return;
  }
  assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
  assert.ok(Number(marker.split('-').pop()) >= 48, marker);
  for (const { argv, want } of PARTS) assert.deepEqual(await lines(argv), want, `r48text ${argv.join(' ')}`);
  console.log(`r48text (${variant}, slicc-kernel ${kernelVersion}): EUC-KR converts to UTF-8 and UTF-16LE, in the C and the C.UTF-8 locale; all 32768 byte pairs of EUC-KR, Shift_JIS, GBK, Big5 and EUC-JP give what musl 7813e911 gives; a short output buffer gives E2BIG and the bytes around it are unchanged; iconv's UTF-8 encode and decode equal wcrtomb and mbrtowc on every code point and on 1376512 other byte sequences; qsort sorts 800 small arrays and two of 11.4 million elements; regcomp and regexec rows match`);
}
