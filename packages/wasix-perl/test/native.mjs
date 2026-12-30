import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import abstractSocket from '../cert/abstract-socket.mjs';
import lateSignals from '../cert/late-signals.mjs';
import processGroup from '../cert/process-group.mjs';
import shutdown from '../cert/shutdown.mjs';

const home = mkdtempSync(join(tmpdir(), 'perl-native-'));
const run = async ([command, ...args], { env = {} } = {}) => {
  const r = spawnSync(command, args, { cwd: home, env: { PATH: process.env.PATH, HOME: home, ...env }, encoding: 'utf8' });
  return { status: r.status ?? 128, stdout: r.stdout, stderr: r.stderr };
};
try {
  console.log((await run(['perl', '-e', 'print "native perl $^V on $^O"'])).stdout);
  for (const spec of [processGroup, shutdown, ...(process.platform === 'linux' ? [abstractSocket] : []), lateSignals]) await spec({ assert, run, native: true });
} finally {
  rmSync(home, { recursive: true, force: true });
}
