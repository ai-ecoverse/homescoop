import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cases, features, fixtures, limit, matches, sha256 } from './goldens.mjs';

const [binary, mode] = process.argv.slice(2);
let bad = 0;
const all = [...cases, ...features];
for (const c of all) {
  const r = spawnSync(binary, c.args, { input: c.input(), encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) {
    console.error(`native-goldens: ${c.name}: rc ${r.status} ${r.stderr}`);
    bad++;
    continue;
  }
  if (mode === '--write' && (c.golden || c.digest)) {
    if (c.golden) writeFileSync(new URL(c.golden, fixtures), r.stdout);
    if (c.digest) writeFileSync(new URL(c.digest, fixtures), `${JSON.stringify({ sha256: sha256(r.stdout), bytes: Buffer.byteLength(r.stdout) })}\n`);
  } else if (!matches(c, r.stdout)) {
    console.error(`native-goldens: ${c.name}: native output differs from the committed golden`);
    bad++;
  }
}
for (const [size, want] of [[limit.largest, { status: 0, stdout: limit.stdout, stderr: '' }], [limit.largest + 1, { status: 1, stdout: '', stderr: limit.stderr }]]) {
  const { status, stdout, stderr } = spawnSync(binary, [], { input: `${limit.before}${'a'.repeat(size)}${limit.after}`, encoding: 'utf8' });
  if (status !== want.status || stdout !== want.stdout || stderr !== want.stderr) {
    console.error(`native-goldens: a script of ${size} bytes: rc ${status} ${JSON.stringify({ stdout, stderr })}`);
    bad++;
  }
}
const total = all.length + 2;
if (bad) {
  console.error(`native-goldens: FAIL ${bad} of ${total} cases`);
  process.exit(1);
}
console.log(`native-goldens: PASS ${total} cases${mode === '--write' ? ' (written)' : ''}`);
