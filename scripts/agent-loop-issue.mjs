#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const GATE = 'agent-loop-issue';
export const MARKER = '<!-- homescoop:agent-loop-failures -->';
export const TITLE = 'wasi-pnpm: the daily agent-loop stress run failed';
const USAGE = 'usage: agent-loop-issue.mjs --rounds <rounds.jsonl> --run <run url> [--kernel <spec>] [--pnpm <spec>] [--repo owner/name]';

export function readRounds(file) {
  if (!existsSync(file)) return null;
  const rows = [];
  for (const [i, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      throw new Error(`${file} line ${i + 1} is not JSON`);
    }
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${file} line ${i + 1} is not a round`);
    rows.push(row);
  }
  return rows;
}

export const failedRounds = (rows) => rows.filter((r) => r.trapped || r.status);

const plain = (v) => String(v ?? '').replace(/[`|<>\r\n]/g, ' ').trim();
const num = (v, digits = 0) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v).toFixed(digits) : '?');
const yes = (v) => (v ? 'yes' : 'no');
const packages = (kernel, pnpm) => {
  const on = [pnpm && `\`${plain(pnpm)}\``, kernel && `\`${plain(kernel)}\``].filter(Boolean).join(' on ');
  return on ? [`Packages: ${on}`] : [];
};

export function report({ rows, bad, run, kernel, pnpm }) {
  return [
    `Run: ${plain(run)}`,
    `Rounds: ${bad.length} of ${rows.length} trapped or failed (${bad.map((r) => num(r.round)).join(', ')})`,
    ...packages(kernel, pnpm),
    '',
    '| round | store | rc | trapped | retried | seconds | peak MiB |',
    '|---|---|---|---|---|---|---|',
    ...bad.map((r) => `| ${num(r.round)} | ${r.cold ? 'cold' : 'warm'} | ${num(r.status)} | ${yes(r.trapped)} | ${yes(r.retried)} | ${num(r.seconds, 1)} | ${num(r.peakMiB)} |`),
    '',
    "The run's Summary step prints each failed round's whole log (round-<n>.txt: stderr with the trap and its named frames, then stdout) and the kernel's wasm-memory admission at the start.",
    '',
  ].join('\n');
}

export function noRoundsReport({ run, kernel, pnpm }) {
  return [
    `Run: ${plain(run)}`,
    'Rounds: none ran',
    ...packages(kernel, pnpm),
    '',
    "The loop wrote no line to rounds.jsonl, so the run failed before any round finished: in the harness, the pins, Chromium's start or the loop's setup, or the first round outlived the job. The run's log shows the step that failed.",
    '',
  ].join('\n');
}

export function issueBody(text) {
  return [
    MARKER,
    "ladder-build.yml's `agent-loop` job runs stress/wasi-pnpm-agent (the stress loop for #1127's intermittent wasm trap) once a day. Its first failing run (a round trapped or failed, or no round ran) opened this issue; while it stays open, each later failing run adds a comment here instead of filing again. Close it once the cause is fixed, and the next failure opens a new one.",
    '',
    text,
  ].join('\n');
}

export function api(repo, token, fetchImpl = fetch) {
  return async (path, { method = 'GET', body } = {}) => {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw Object.assign(new Error(`${method} ${path} returned ${res.status}`), { status: res.status });
    return res.json();
  };
}

export const ours = (issue) => !issue.pull_request && (String(issue.body ?? '').includes(MARKER) || issue.title === TITLE);

export async function openIssue(call) {
  const found = [];
  for (let page = 1; ; page++) {
    const batch = await call(`/issues?state=open&per_page=100&page=${page}`);
    found.push(...batch.filter(ours));
    if (batch.length < 100) break;
  }
  return found.sort((a, b) => a.number - b.number)[0] ?? null;
}

export async function fileOrComment({ call, rows, run, kernel, pnpm, out = console.log }) {
  const none = !rows?.length;
  const bad = none ? [] : failedRounds(rows);
  if (!none && !bad.length) {
    out(`${GATE}: PASS ${rows.length} rounds, none trapped or failed; nothing filed`);
    return { action: 'none' };
  }
  const text = none ? noRoundsReport({ run, kernel, pnpm }) : report({ rows, bad, run, kernel, pnpm });
  const which = none ? 'no round ran' : `rounds ${bad.map((r) => num(r.round)).join(',')} of ${rows.length} trapped or failed`;
  const open = await openIssue(call);
  if (open) {
    await call(`/issues/${open.number}/comments`, { method: 'POST', body: { body: `Seen again.\n\n${text}` } });
    out(`${GATE}: PASS commented on #${open.number}: ${which}`);
    return { action: 'commented', number: open.number };
  }
  const created = await call('/issues', { method: 'POST', body: { title: TITLE, body: issueBody(text) } });
  out(`${GATE}: PASS opened #${created.number}: ${which}`);
  return { action: 'opened', number: created.number };
}

export async function main(argv, { env = process.env, fetchImpl = fetch, out = console.log } = {}) {
  const at = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const file = at('--rounds');
  const run = at('--run');
  const repo = at('--repo') || env.GITHUB_REPOSITORY;
  if (!file || !run || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) {
    out(`${GATE}: FAIL ${USAGE}`);
    return 1;
  }
  try {
    const rows = readRounds(file) ?? [];
    const token = env.GH_TOKEN || env.GITHUB_TOKEN;
    if ((!rows.length || failedRounds(rows).length) && !token) throw new Error('GH_TOKEN is not set');
    await fileOrComment({ call: api(repo, token, fetchImpl), rows, run, kernel: at('--kernel'), pnpm: at('--pnpm'), out });
    return 0;
  } catch (e) {
    out(`${GATE}: FAIL ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
