// The built package/ (the host-<pkg>-prN tarball unpacked over it in CI):
// both Mach-Os pass check-macho.mjs, and check-macho.mjs refuses what
// KidoDarwin can't load. Run: node --test 'test/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, problems } from '../check-macho.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..', 'package');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const agent = readFileSync(join(pkgDir, pkg.slicc.darwin.agent));
const gss = readFileSync(join(pkgDir, pkg.slicc.darwin.frameworks.GSS.file));

function commands(buf) {
  const out = [];
  let at = 32;
  for (let i = 0; i < buf.readUInt32LE(16); i++) {
    out.push({ at, cmd: buf.readUInt32LE(at), size: buf.readUInt32LE(at + 4) });
    at += buf.readUInt32LE(at + 4);
  }
  return out;
}

test('the agent and the GSS stub pass check-macho', () => {
  assert.deepEqual(problems(agent).problems, []);
  assert.deepEqual(problems(gss).problems, []);
  assert.equal(inspect(agent).filetype, 'execute');
  assert.equal(inspect(gss).filetype, 'dylib');
  assert.equal(inspect(gss).id, pkg.slicc.darwin.frameworks.GSS.path);
});

test('NEGATIVE: segments that are not page-sized, as zig ld writes them, are refused', () => {
  const bad = Buffer.from(agent);
  const text = commands(bad).find((c) => c.cmd === 0x19 && bad.toString('latin1', c.at + 8, c.at + 14) === '__TEXT');
  bad.writeBigUInt64LE(0x1fc0n, text.at + 32);
  assert.match(problems(bad).problems.join('\n'), /segment __TEXT is not 16 KiB aligned/);
});

test('NEGATIVE: arm64e, another minos and no signature are refused', () => {
  const e = Buffer.from(agent);
  e.writeUInt32LE(2, 8);
  assert.throws(() => problems(e), /arm64e/);
  const minos = Buffer.from(agent);
  const build = commands(minos).find((c) => c.cmd === 0x32);
  minos.writeUInt32LE(14 << 16, build.at + 12);
  assert.match(problems(minos).problems.join('\n'), /minos 14\.0/);
  const unsigned = Buffer.from(agent);
  const sig = commands(unsigned).find((c) => c.cmd === 0x1d);
  unsigned.writeUInt32LE(0x2b, sig.at);
  assert.match(problems(unsigned).problems.join('\n'), /no code signature/);
});
