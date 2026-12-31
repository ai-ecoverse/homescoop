import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pipes from '../cert/pipes.mjs';
import processGroup from '../cert/process-group.mjs';
import redirects from '../cert/redirects.mjs';
import shutdown from '../cert/shutdown.mjs';

const home = mkdtempSync(join(tmpdir(), 'ruby-native-'));
const run = async ([command, ...args]) => {
  const r = spawnSync(command, args, { cwd: home, env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  return { status: r.status ?? 128, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error) };
};
try {
  console.log(`native ${(await run(['ruby', '-v'])).stdout.trim()}`);
  for (const spec of [processGroup, shutdown, pipes, redirects]) await spec({ assert, run });
} finally {
  rmSync(home, { recursive: true, force: true });
}
