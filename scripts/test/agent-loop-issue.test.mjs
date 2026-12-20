import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdictIn } from '../gate.mjs';
import { GATE, MARKER, TITLE, failedRounds, main, readRounds, report } from '../agent-loop-issue.mjs';
import { job, text } from './ladder-workflow.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const fixtures = join(root, 'scripts', 'test', 'fixtures', 'agent-loop');
const PASSED = join(fixtures, 'passed-rounds.jsonl');
const FAILED = join(fixtures, 'failed-rounds.jsonl');
const MISSING = join(fixtures, 'no-such-rounds.jsonl');
const RUN = (n) => `https://github.com/o/r/actions/runs/${n}`;
const ENV = { GH_TOKEN: 't0ken', GITHUB_REPOSITORY: 'o/r' };

function fakeGitHub(seed = []) {
  const issues = seed.map((i) => ({ ...i }));
  const comments = [];
  const calls = [];
  const reply = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
  const fetchImpl = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const u = new URL(url);
    calls.push(`${method} ${u.pathname}${u.search}`);
    if (u.origin !== 'https://api.github.com' || !u.pathname.startsWith('/repos/o/r/')) return reply(404, { message: 'Not Found' });
    if (headers.authorization !== `Bearer ${ENV.GH_TOKEN}`) return reply(401, { message: 'Bad credentials' });
    const path = u.pathname.slice('/repos/o/r'.length);
    if (method === 'GET' && path === '/issues') {
      const per = Number(u.searchParams.get('per_page') || 30);
      const page = Number(u.searchParams.get('page') || 1);
      const state = u.searchParams.get('state') || 'open';
      const listed = issues.filter((i) => i.state === state).sort((a, b) => b.number - a.number);
      return reply(200, listed.slice((page - 1) * per, page * per));
    }
    if (method === 'POST' && path === '/issues') {
      const number = Math.max(0, ...issues.map((i) => i.number)) + 1;
      issues.push({ number, state: 'open', ...JSON.parse(body) });
      return reply(201, { number });
    }
    const m = /^\/issues\/(\d+)\/comments$/.exec(path);
    if (method === 'POST' && m && issues.some((i) => i.number === Number(m[1]))) {
      comments.push({ issue: Number(m[1]), ...JSON.parse(body) });
      return reply(201, { id: comments.length });
    }
    return reply(404, { message: 'Not Found' });
  };
  return { issues, comments, calls, fetchImpl, writes: () => calls.filter((c) => !c.startsWith('GET ')) };
}

async function runMain(gh, args, env = ENV) {
  const lines = [];
  const code = await main(args, { env, fetchImpl: gh.fetchImpl, out: (l) => lines.push(l) });
  return { code, lines, verdict: verdictIn(GATE, lines.join('\n')) };
}

test('the fixtures: a trapped or non-zero round fails, a retried round that passed does not', () => {
  const passed = readRounds(PASSED);
  assert.equal(passed.length, 8);
  assert.deepEqual(failedRounds(passed), []);
  assert.deepEqual(failedRounds(readRounds(FAILED)).map((r) => r.round), [3, 5, 6]);
  assert.equal(readRounds(MISSING), null);
});

test('no trapped or failed round files nothing and calls no API', async () => {
  const gh = fakeGitHub([{ number: 7, state: 'open', title: TITLE, body: MARKER }]);
  const r = await runMain(gh, ['--rounds', PASSED, '--run', RUN(1)]);
  assert.equal(r.code, 0);
  assert.equal(r.verdict, 'PASS');
  assert.match(r.lines.at(-1), /^agent-loop-issue: PASS 8 rounds, none trapped or failed; nothing filed$/);
  assert.deepEqual(gh.calls, []);
  assert.deepEqual(gh.comments, []);
});

test('NEGATIVE: a scheduled run with no rounds.jsonl files one issue; a second one comments on it instead of filing again', async () => {
  const gh = fakeGitHub([{ number: 40, state: 'open', title: 'unrelated', body: 'no marker' }]);
  const args = ['--kernel', '@ai-ecoverse/slicc-kernel@1.205.4', '--pnpm', '@ai-ecoverse/wasi-pnpm@12.9.1-16'];
  const first = await runMain(gh, ['--rounds', MISSING, '--run', RUN(201), ...args]);
  assert.equal(first.code, 0, first.lines.join('\n'));
  assert.equal(first.verdict, 'PASS');
  assert.equal(first.lines.at(-1), 'agent-loop-issue: PASS opened #41: no round ran');
  assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues']);
  const filed = gh.issues.find((i) => i.number === 41);
  assert.equal(filed.title, TITLE);
  assert.ok(filed.body.startsWith(`${MARKER}\n`));
  assert.ok(filed.body.includes(`Run: ${RUN(201)}`));
  assert.match(filed.body, /^Rounds: none ran$/m);
  assert.match(filed.body, /^Packages: `@ai-ecoverse\/wasi-pnpm@12\.9\.1-16` on `@ai-ecoverse\/slicc-kernel@1\.205\.4`$/m);
  assert.match(filed.body, /failed before any round finished/);
  assert.doesNotMatch(filed.body, /^\| round \|/m);

  const second = await runMain(gh, ['--rounds', MISSING, '--run', RUN(202), '--kernel', '', '--pnpm', '']);
  assert.equal(second.code, 0, second.lines.join('\n'));
  assert.equal(second.lines.at(-1), 'agent-loop-issue: PASS commented on #41: no round ran');
  assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues', 'POST /repos/o/r/issues/41/comments']);
  assert.equal(gh.issues.filter((i) => i.title === TITLE).length, 1);
  assert.equal(gh.comments.length, 1);
  assert.ok(gh.comments[0].body.startsWith('Seen again.\n'));
  assert.ok(gh.comments[0].body.includes(`Run: ${RUN(202)}`));
  assert.match(gh.comments[0].body, /^Rounds: none ran$/m);
  assert.doesNotMatch(gh.comments[0].body, /^Packages:/m);
});

test('NEGATIVE: an empty rounds.jsonl is no round too, and runs with no rounds, passed rounds and failed rounds share one issue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-loop-issue-'));
  try {
    const empty = join(dir, 'rounds.jsonl');
    writeFileSync(empty, '\n');
    const gh = fakeGitHub();
    const none = await runMain(gh, ['--rounds', empty, '--run', RUN(301)]);
    assert.equal(none.lines.at(-1), 'agent-loop-issue: PASS opened #1: no round ran');
    const passed = await runMain(gh, ['--rounds', PASSED, '--run', RUN(302)]);
    assert.equal(passed.lines.at(-1), 'agent-loop-issue: PASS 8 rounds, none trapped or failed; nothing filed');
    const failed = await runMain(gh, ['--rounds', FAILED, '--run', RUN(303)]);
    assert.equal(failed.lines.at(-1), 'agent-loop-issue: PASS commented on #1: rounds 3,5,6 of 8 trapped or failed');
    for (const r of [none, passed, failed]) assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues', 'POST /repos/o/r/issues/1/comments']);
    assert.equal(gh.issues.length, 1);
    assert.match(gh.comments[0].body, /^Rounds: 3 of 8 trapped or failed \(3, 5, 6\)$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('NEGATIVE: failed rounds file one issue; a second failing run comments on it instead of filing again', async () => {
  const gh = fakeGitHub([{ number: 40, state: 'open', title: 'unrelated', body: 'no marker' }]);
  const args = ['--kernel', '@ai-ecoverse/slicc-kernel@1.205.4', '--pnpm', '@ai-ecoverse/wasi-pnpm@12.9.1-16'];
  const first = await runMain(gh, ['--rounds', FAILED, '--run', RUN(101), ...args]);
  assert.equal(first.code, 0, first.lines.join('\n'));
  assert.equal(first.verdict, 'PASS');
  assert.match(first.lines.at(-1), /^agent-loop-issue: PASS opened #41: rounds 3,5,6 of 8 trapped or failed$/);
  assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues']);
  const filed = gh.issues.find((i) => i.number === 41);
  assert.equal(filed.title, TITLE);
  assert.ok(filed.body.startsWith(`${MARKER}\n`));
  assert.ok(filed.body.includes(`Run: ${RUN(101)}`));
  assert.match(filed.body, /^Rounds: 3 of 8 trapped or failed \(3, 5, 6\)$/m);
  assert.match(filed.body, /^Packages: `@ai-ecoverse\/wasi-pnpm@12\.9\.1-16` on `@ai-ecoverse\/slicc-kernel@1\.205\.4`$/m);
  assert.match(filed.body, /^\| 3 \| warm \| 1 \| yes \| no \| 97\.3 \| 1204 \|$/m);
  assert.match(filed.body, /^\| 5 \| cold \| 0 \| yes \| yes \| 271\.8 \| 815 \|$/m);
  assert.match(filed.body, /^\| 6 \| warm \| 1 \| no \| no \| 12\.5 \| 0 \|$/m);
  assert.doesNotMatch(filed.body, /^\| [1278] \|/m);
  assert.deepEqual(gh.comments, []);

  const second = await runMain(gh, ['--rounds', FAILED, '--run', RUN(102), ...args]);
  assert.equal(second.code, 0, second.lines.join('\n'));
  assert.match(second.lines.at(-1), /^agent-loop-issue: PASS commented on #41: rounds 3,5,6 of 8 trapped or failed$/);
  assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues', 'POST /repos/o/r/issues/41/comments']);
  assert.equal(gh.issues.filter((i) => i.title === TITLE).length, 1);
  assert.equal(gh.comments.length, 1);
  assert.equal(gh.comments[0].issue, 41);
  assert.ok(gh.comments[0].body.startsWith('Seen again.\n'));
  assert.ok(gh.comments[0].body.includes(`Run: ${RUN(102)}`));
  assert.ok(!gh.comments[0].body.includes(RUN(101)));
});

test('the open issue is found past the first page, by its marker or its title; a closed one or a pull request does not count', async () => {
  const seed = Array.from({ length: 150 }, (_, i) => ({ number: 1000 + i, state: 'open', title: `issue ${i}`, body: '' }));
  seed.push({ number: 5, state: 'open', title: 'renamed by hand', body: `${MARKER}\nolder` });
  seed.push({ number: 3, state: 'closed', title: TITLE, body: MARKER });
  seed.push({ number: 2, state: 'open', title: TITLE, body: MARKER, pull_request: { url: 'x' } });
  seed.push({ number: 9, state: 'open', title: TITLE, body: 'marker edited away' });
  const gh = fakeGitHub(seed);
  const r = await runMain(gh, ['--rounds', FAILED, '--run', RUN(103)]);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(gh.calls.includes('GET /repos/o/r/issues?state=open&per_page=100&page=2'));
  assert.deepEqual(gh.writes(), ['POST /repos/o/r/issues/5/comments']);
  assert.doesNotMatch(gh.comments[0].body, /^Packages:/m);

  const closedOnly = fakeGitHub([{ number: 3, state: 'closed', title: TITLE, body: MARKER }]);
  const again = await runMain(closedOnly, ['--rounds', FAILED, '--run', RUN(104)]);
  assert.equal(again.code, 0);
  assert.deepEqual(closedOnly.writes(), ['POST /repos/o/r/issues']);
  assert.equal(closedOnly.issues.filter((i) => i.state === 'open' && i.title === TITLE).length, 1);
});

test('NEGATIVE: a missing token, a failing API, bad usage or a broken rounds.jsonl fail with a FAIL line', async () => {
  const gh = fakeGitHub();
  const noToken = await runMain(gh, ['--rounds', FAILED, '--run', RUN(1)], { GITHUB_REPOSITORY: 'o/r' });
  assert.equal(noToken.code, 1);
  assert.equal(noToken.verdict, 'FAIL');
  assert.match(noToken.lines.at(-1), /GH_TOKEN is not set/);
  assert.deepEqual(gh.calls, []);

  const noRoundsNoToken = await runMain(gh, ['--rounds', MISSING, '--run', RUN(1)], { GITHUB_REPOSITORY: 'o/r' });
  assert.equal(noRoundsNoToken.code, 1);
  assert.equal(noRoundsNoToken.lines.at(-1), 'agent-loop-issue: FAIL GH_TOKEN is not set');
  assert.deepEqual(gh.calls, []);

  const denied = await runMain(gh, ['--rounds', FAILED, '--run', RUN(1)], { GH_TOKEN: 'wrong', GITHUB_REPOSITORY: 'o/r' });
  assert.equal(denied.code, 1);
  assert.match(denied.lines.at(-1), /^agent-loop-issue: FAIL GET \/issues\?state=open&per_page=100&page=1 returned 401$/);

  for (const args of [['--rounds', FAILED], ['--run', RUN(1)], ['--rounds', FAILED, '--run', RUN(1), '--repo', 'not a repo']]) {
    const bad = await runMain(gh, args);
    assert.equal(bad.code, 1, args.join(' '));
    assert.match(bad.lines.at(-1), /^agent-loop-issue: FAIL usage:/);
  }

  const dir = mkdtempSync(join(tmpdir(), 'agent-loop-issue-'));
  try {
    for (const [name, body, why] of [['cut.jsonl', '{"round":1,"status":0}\n{"round":2,"sta', 'line 2 is not JSON'], ['array.jsonl', '\n[1]\n', 'line 2 is not a round']]) {
      writeFileSync(join(dir, name), body);
      const broken = await runMain(gh, ['--rounds', join(dir, name), '--run', RUN(1)]);
      assert.equal(broken.code, 1, name);
      assert.equal(broken.lines.at(-1), `agent-loop-issue: FAIL ${join(dir, name)} ${why}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(!gh.calls.some((c) => !c.startsWith('GET ')));
});

test('the report keeps markdown out of its cells', () => {
  const rows = [{ round: '3|x', cold: false, status: 1, trapped: true, seconds: 'n/a', peakMiB: null }];
  const t = report({ rows, bad: rows, run: 'https://x/`y`<z>', kernel: '`k`', pnpm: '' });
  assert.match(t, /^\| \? \| warm \| 1 \| yes \| no \| \? \| \? \|$/m);
  assert.match(t, /^Run: https:\/\/x\/ y  z$/m);
  assert.match(t, /^Packages: `k`$/m);
});

test('the CLI prints its verdict through gate.mjs: no network when nothing failed, and FAIL with no token when no round ran', () => {
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'gate.mjs'), GATE, '--', process.execPath, join(root, 'scripts', 'agent-loop-issue.mjs'), '--rounds', PASSED, '--run', RUN(1), '--repo', 'o/r'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^agent-loop-issue: PASS 8 rounds, none trapped or failed; nothing filed$/m);

  const none = spawnSync(process.execPath, [join(root, 'scripts', 'gate.mjs'), GATE, '--', process.execPath, join(root, 'scripts', 'agent-loop-issue.mjs'), '--rounds', MISSING, '--run', RUN(1), '--repo', 'o/r'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  assert.equal(none.status, 1, none.stdout + none.stderr);
  assert.match(none.stdout, /^agent-loop-issue: FAIL GH_TOKEN is not set$/m);
  assert.doesNotMatch(none.stdout, /PASS/);
});

function permissions(block) {
  const lines = block.split('\n');
  const at = lines.findIndex((l) => l === '    permissions:');
  const out = {};
  for (const l of lines.slice(at + 1)) {
    const m = /^ {6}([a-z-]+): (\S+)$/.exec(l);
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

test('NEGATIVE: only the agent-loop job gets issues: write, and only its scheduled report step gets the token', () => {
  const loop = job('agent-loop');
  assert.deepEqual(permissions(loop), { contents: 'read', issues: 'write' });
  assert.match(text, /^permissions:\n {2}contents: read\n\n/m, 'the workflow default stays read-only');
  assert.match(loop, /^ {4}runs-on: ubuntu-latest$/m, 'a job with a write token runs on a GitHub-hosted runner');
  const steps = loop.split(/\n(?= {6}- )/).slice(1);
  const reporting = steps.filter((s) => s.includes('agent-loop-issue.mjs'));
  assert.equal(reporting.length, 1);
  const [step] = reporting;
  assert.match(step, /^ {8}if: always\(\) && github\.event_name == 'schedule'$/m);
  assert.match(step, /^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  assert.match(step, /^ {8}run: node scripts\/gate\.mjs agent-loop-issue -- node scripts\/agent-loop-issue\.mjs --rounds "\$OUT\/rounds\.jsonl" --run "\$RUN_URL" /m);
  assert.match(step, /^ {10}OUT: \$\{\{ runner\.temp \}\}\/agent-loop$/m);
  assert.match(loop, /^ {10}AGENT_LOOP_OUT: \$\{\{ runner\.temp \}\}\/agent-loop$/m, 'the report reads the directory the loop writes');
  assert.ok(steps.indexOf(step) === steps.length - 1, 'the report runs after the loop and its summary');
  for (const s of steps.filter((x) => x !== step)) assert.doesNotMatch(s, /github\.token|GH_TOKEN|GITHUB_TOKEN|secrets\./, s.split('\n')[0]);
  assert.match(loop, /persist-credentials: false/);
});
