import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const XXH3_SECRET = Buffer.from(
  'b8fe6c3923a44bbe7c01812cf721ad1cded46de9839097db7240a4a4b7b3671fcb79e64eccc0e578825ad07dccff7221b8084674f743248ee03590e6813a264c' +
    '3c2852bb91c300cb88d0658b1b532ea371644897a20df94e3819ef46a9deacd8a8fa763fe39c343ff9dcbbc7c70b4f1d8a51e04bcdb45931c89f7ec9d9787364' +
    'eac5ac8334d3ebc3c581a0fffa1363eb170ddd51b7f0da49d316552629d4689e2b16be587d47a1fc8ff8b8d17ad031ce45cb3a8f95160428afd7fbcabb4b407e',
  'hex',
);
const BLAKE3_IV = Buffer.from('67e6096a85ae67bb72f36e3c3af54fa57f520e518c68059babd9831f19cde05b', 'hex');
const BLAKE3_SCHEDULE = Buffer.from([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8,
  3, 4, 10, 12, 13, 2, 7, 14, 6, 5, 9, 0, 11, 15, 8, 1, 10, 7, 12, 9, 14, 3, 13, 15, 4, 0, 11, 2, 5, 8, 1, 6,
  12, 13, 9, 11, 15, 10, 14, 8, 7, 2, 5, 3, 0, 1, 6, 4, 9, 14, 11, 5, 8, 12, 15, 1, 13, 3, 0, 10, 2, 6, 4, 7,
  11, 15, 5, 0, 1, 9, 8, 6, 14, 10, 2, 12, 3, 4, 7, 13,
]);
const MARKERS = [
  ['regex', "regerror's 'llvm_regexec() failed to match'", Buffer.from('llvm_regexec() failed to match')],
  ['xxHash', "XXH3's 192-byte default secret", XXH3_SECRET],
];
const NOTICES = [
  ['regex', 'Henry Spencer'],
  ['BLAKE3', 'BLAKE3'],
  ['xxHash', 'Yann Collet'],
];

const count = (hay, needle) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) n++;
  return n;
};

const { values } = parseArgs({ options: { tarball: { type: 'string' } } });
const dir = mkdtempSync(join(tmpdir(), 'homescoop-notices-'));
let failed = [];
try {
  execFileSync('tar', ['-xzf', values.tarball, '-C', dir, 'package/bin/zig.wasm', 'package/THIRD-PARTY-NOTICES.md', 'package/package.json']);
  const wasm = readFileSync(join(dir, 'package/bin/zig.wasm'));
  const notices = readFileSync(join(dir, 'package/THIRD-PARTY-NOTICES.md'), 'utf8');
  const files = JSON.parse(readFileSync(join(dir, 'package/package.json'), 'utf8')).files ?? [];
  for (const [what, marker, bytes] of MARKERS) {
    const n = count(wasm, bytes);
    console.log(`notices: ${what}: ${marker} ${n ? `matched (${n}x)` : 'not found'}`);
    if (!n) failed.push(`zig.wasm has no ${what} marker (${marker})`);
  }
  console.log(`notices: BLAKE3: IV table ${count(wasm, BLAKE3_IV)}x, message schedule ${count(wasm, BLAKE3_SCHEDULE)}x (logged only: Zig's own std.crypto.blake3 has both, so they don't show LLVM's copy; its notice goes with LLVM Support's)`);
  for (const [what, mark] of NOTICES) {
    const ok = notices.includes(mark);
    console.log(`notices: THIRD-PARTY-NOTICES.md ${what} notice (${mark}): ${ok ? 'present' : 'missing'}`);
    if (!ok) failed.push(`THIRD-PARTY-NOTICES.md has no ${what} notice`);
  }
  if (!files.includes('THIRD-PARTY-NOTICES.md')) failed.push('package.json files does not list THIRD-PARTY-NOTICES.md');
} catch (err) {
  failed = [`${err.message}`];
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed.length) {
  console.error(`notices: FAIL ${failed.join('; ')}`);
  process.exit(1);
}
console.log('notices: PASS zig.wasm carries LLVM Support code (regex, xxHash markers matched), and THIRD-PARTY-NOTICES.md has the regex, BLAKE3 and xxHash notices');
