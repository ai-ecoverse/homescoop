import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, runCases, serialHarness } from '../../../scripts/browser-cert/serial-node.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const args = parseArgs(process.argv.slice(2));
assert.ok(args.tarball, 'usage: update.mjs --tarball <package.tgz> [--kernel <spec>] [--only a,b]');
const meta = JSON.parse(readFileSync(join(here, '../cert/meta.json'), 'utf8'));
const OLD = '5.0.1-16';
const scope = '/node_modules/@ai-ecoverse';

const work = mkdtempSync(join(tmpdir(), 'screen-update-'));
execFileSync('npm', ['pack', '--silent', '--pack-destination', work, `@ai-ecoverse/wasm-screen@${OLD}`], { stdio: ['ignore', 'ignore', 'inherit'] });
const [oldTarball] = readdirSync(work).filter((f) => f.endsWith('.tgz'));
execFileSync('tar', ['xzf', resolve(args.tarball), '-C', work]);
const next = JSON.parse(readFileSync(join(work, 'package/package.json'), 'utf8'));

const update = (user) =>
  async function ({ kernel, run, pty }) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const sh = async (script) => {
      const r = await run(['bash', '--norc', '-c', script], as);
      return r.stdout + r.stderr;
    };
    const until = async (what, script, re) => {
      let out = '';
      for (let i = 0; i < 50; i++) {
        out = await sh(script);
        if (re.test(out)) return out;
        await new Promise((r) => setTimeout(r, 200));
      }
      return assert.fail(`${what}: ${JSON.stringify(out)}`);
    };

    assert.match(await sh('screen -v'), /^Screen version 5\.0\.1 /);
    await sh('screen -dmS away bash --norc -i; sleep 0.5; screen -S away -X stuff \'echo before-$((40+2))\\n\'');
    const here = pty(['screen', '-S', 'here', 'bash', '--norc', '-i'], {
      ...as,
      steps: [
        { expect: 'bash-5\\.3[$#]' },
        { write: 'echo live-$((1+1))\r' },
        { expect: 'live-2' },
        { expect: 'after-42', timeoutMs: 60000 },
        { write: '\x01c' },
        { sleepMs: 1500, write: 'echo window-$WINDOW\r' },
        { expect: 'window-1' },
        { write: '\x01d' },
        { expect: 'detached from \\d+\\.here' },
      ],
      timeoutMs: 10000,
    });
    await until('the attached session starts', 'screen -ls', /\.here\t\(Attached\)/);

    const copy = async (from, to) => {
      for (const e of readdirSync(from)) {
        const p = join(from, e);
        if (statSync(p).isDirectory()) await copy(p, `${to}/${e}`);
        else await kernel.writeFile(`${to}/${e}`, readFileSync(p));
      }
    };
    await copy(join(work, 'package'), `${scope}/.wasm-screen-new`);
    const swap = await run(['bash', '--norc', '-c', `cd ${scope} && chmod 755 .wasm-screen-new/bin/* && mv wasm-screen .wasm-screen-old && mv .wasm-screen-new wasm-screen && rm -rf .wasm-screen-old`], { cwd: '/' });
    assert.equal(swap.status, 0, swap.stderr);
    assert.ok((await sh('screen -v')).startsWith(`Screen version ${next.homescoop.upstream} `), 'the new screen is in place');

    assert.match(await sh('screen -ls'), /^There are screens on:\r\n(?=[^]*\.away\t\(Detached\))(?=[^]*\.here\t\(Attached\))[^]*2 Sockets in /, 'both sessions are still listed');
    assert.equal(await sh('screen -S away -X screen -t two bash --norc -i; sleep 1; screen -S away -Q windows \'%n %t|\''), '0 bash|1 two|', 'the old session opens a new window');
    const away = await pty(['screen', '-r', 'away'], {
      ...as,
      steps: [
        { expect: 'bash-5\\.3[$#]' },
        { write: 'echo window-$WINDOW\r' },
        { expect: 'window-1' },
        { write: '\x010' },
        { expect: 'before-42' },
        { write: '\x01d' },
        { expect: 'detached from \\d+\\.away' },
      ],
      timeoutMs: 10000,
    });
    assert.equal(away.status, 0, `screen -r away: status=${away.status} failed=${JSON.stringify(away.failedStep)} out=${JSON.stringify(away.out.slice(-300))}`);

    await sh('screen -S here -X stuff \'echo after-$((40+2))\\n\'');
    const r = await here;
    assert.equal(r.status, 0, `the attached session goes on: status=${r.status} failed=${JSON.stringify(r.failedStep)} out=${JSON.stringify(r.out.slice(-300))}`);
    await sh('screen -dmS fresh sleep 60');
    await until('old and new sessions side by side', 'screen -ls', /^There are screens on:[^]*3 Sockets in /);
    assert.equal(await sh('for s in away here fresh; do screen -S $s -X quit; echo "rc=$?"; done'), 'rc=0\nrc=0\nrc=0\n');
    await until('every session quits', 'screen -ls', /^No Sockets found in /);
  };

const cases = {
  'sessions of the old version go on after an update in place, as root': update('root'),
  'sessions of the old version go on after an update in place, as cone': update('cone'),
};

const harness = await serialHarness({ root, tarball: join(work, oldTarball), needsInstall: meta.needsInstall, kernelSpec: args.kernel });
try {
  assert.equal(harness.manifest.version, OLD);
  const passed = await runCases(harness, cases, { only: args.only, label: 'screen update' });
  console.log(`screen update: PASS ${passed.length} cases, ${OLD} to ${next.version} on slicc-kernel ${harness.kver} (createNodeKernel, users enforce)`);
} finally {
  harness.cleanup();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
