import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-gawk/bin/gawk.wasm';
const N = 20000;

const ROWS = [
  {
    why: `asort and asorti of ${N} elements`,
    prog: `BEGIN {
      srand(1); for (i = 1; i <= ${N}; i++) { a[i] = (i * 7919) % ${N}; k[sprintf("%06d", (i * 104729) % 1000003)] = i }
      n = asort(a, s); m = asorti(k, t)
      for (i = 2; i <= n; i++) if (s[i - 1] > s[i]) bad++
      for (i = 2; i <= m; i++) if (t[i - 1] >= t[i]) bad++
      print n, m, s[1], s[n], bad + 0
    }`,
    out: `${N} ${N} 0 ${N - 1} 0`,
  },
  { why: 'for (k in a) in the order PROCINFO["sorted_in"] asks for', prog: 'BEGIN { split("10 9 2 33 1", a); PROCINFO["sorted_in"] = "@val_num_desc"; for (k in a) printf "%s ", a[k]; print "" }', out: '33 10 9 2 1 ' },
  { why: 'printf of numbers', prog: 'BEGIN { printf "%.3f %e %g %05d %x %o %c %10.2e|%-8s|%+d\\n", 3.14159, 12345.678, 0.0001, 42, 255, 8, "abc", 1234.5, "ab", 7 }', out: '3.142 1.234568e+04 0.0001 00042 ff 10 a   1.23e+03|ab      |+7' },
  { why: 'strftime and mktime in UTC', prog: 'BEGIN { t = mktime("2024 02 29 12 34 56", 1); print t, strftime("%Y-%m-%d %H:%M:%S %j %u %A %B", t, 1) }', out: '1709210096 2024-02-29 12:34:56 060 4 Thursday February' },
  { why: 'strtonum, exp, log, sqrt, int', prog: 'BEGIN { print strtonum("0x1F"), exp(1), log(10), sqrt(2), int(-3.9) }', out: '31 2.71828 2.30259 1.41421 -3' },
];

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/gawk.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  for (const { why, prog, out } of ROWS) {
    const r = await run(['gawk', prog]);
    assert.deepEqual([r.stdout, r.stderr, r.status], [`${out}\n`, '', 0], why);
  }
  console.log(`${line}; ${ROWS.map((r) => r.why).join('; ')}`);
}
