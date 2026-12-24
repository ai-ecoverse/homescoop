import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CHECK = join(dirname(fileURLToPath(import.meta.url)), '../../../../scripts/stack-first.mjs');
const PREVIOUS = '@ai-ecoverse/wasm-tls-engine@4.3.0-4';

let work;
before(() => {
  work = mkdtempSync(join(tmpdir(), 'tls-engine-memory-'));
});
after(() => rmSync(work, { recursive: true, force: true }));

function check(tgz, name) {
  const into = join(work, name);
  mkdirSync(into, { recursive: true });
  const r = spawnSync('tar', ['-xzf', tgz, '-C', into], { encoding: 'utf8' });
  assert.equal(r.status, 0, `tar -xzf ${tgz}: ${r.stderr}`);
  const c = spawnSync(process.execPath, [CHECK, join(into, 'package/dist/slicc-tls-engine.wasm')], { encoding: 'utf8' });
  return { status: c.status, text: c.stdout + c.stderr };
}

test("the engine's stack comes first in its memory, so an overflow traps", () => {
  const { status, text } = check(resolve(process.env.TLS_ENGINE_TGZ || '.homescoop-out/package.tgz'), 'now');
  assert.equal(status, 0, text);
  assert.match(text, /stack-first: PASS/);
});

test(`NEGATIVE: in ${PREVIOUS} the data comes first`, () => {
  const into = join(work, 'npm');
  mkdirSync(into);
  const p = spawnSync('npm', ['pack', PREVIOUS, '--silent', '--pack-destination', into], { encoding: 'utf8' });
  assert.equal(p.status, 0, `npm pack ${PREVIOUS}: ${p.stderr}`);
  const { status, text } = check(join(into, readdirSync(into).find((f) => f.endsWith('.tgz'))), 'before');
  assert.notEqual(status, 0, text);
  assert.match(text, /stack-first: FAIL .* want the stack first/);
});
