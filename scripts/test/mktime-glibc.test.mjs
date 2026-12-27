import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHIM = join(root, 'shims/slicc/em6/slicc_tz.c');
const fixtures = join(root, 'scripts/test/fixtures/mktime');
const ROWS = JSON.parse(readFileSync(join(fixtures, 'glibc.json'), 'utf8'));
const DATA = '/usr/share/zoneinfo';
const isRule = (zone) => !/[a-z]/.test(zone);
const NEGATIVE = new Set(['Europe/Dublin', 'Africa/Casablanca']);
const NO_FLAG = ['2011 12 29 23 59 59 0', '2011 12 29 23 59 59 1', '2011 12 31 00 00 00 0'].map((row) => `Pacific/Apia ${row}`);
const zoneFile = ([zone]) => isRule(zone) || (existsSync(join(DATA, zone)) && (!NEGATIVE.has(zone) || /\nIST-1GMT0[^\n]*\n$/.test(readFileSync(join(DATA, 'Europe/Dublin'), 'latin1'))));
const cc = spawnSync('cc', ['--version']).status === 0;
const needs = { skip: !cc && 'no C compiler' };

function intl() {
  const source = readFileSync(SHIM, 'utf8');
  const start = source.indexOf('EM_JS(int, slicc_tz_intl,');
  const body = source.slice(source.indexOf('{\n', start) + 1, source.indexOf('\n});', start));
  const run = new Function('name', 't', 'abbr', 'abbrlen', 'UTF8ToString', 'stringToUTF8', 'Module', body);
  const module = {};
  return (name, t) => run(name, t, 0, 0, (s) => s, () => {}, module);
}

function build(dir, name, flags) {
  const out = join(dir, name);
  const r = spawnSync('cc', ['-w', '-O1', ...flags, join(fixtures, 'main.c'), '-o', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return out;
}

function shim(dir, name, flags = ['-DSLICC_TZ_GAP=2']) {
  const object = join(dir, `${name}.o`);
  const names = ['mktime', 'localtime_r', '__localtime_r', 'tzset'].map((f) => `-D${f}=slicc_${f.replace(/^_+/, 'internal_')}`);
  const r = spawnSync('cc', ['-w', '-O1', ...flags, ...names, '-D__tm_gmtoff=tm_gmtoff', '-D__tm_zone=tm_zone', '-Drestrict=__restrict', `-I${fixtures}`, '-c', SHIM, '-o', object], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return build(dir, name, ['-DSHIM', object]);
}

async function answers(dir, program, rows, zone = (z) => z) {
  const file = join(dir, 'rows');
  writeFileSync(file, rows.map(([z, wall, flag]) => `${zone(z)}\t${wall}\t${flag}\n`).join(''));
  const child = spawn(program, [file], { stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = new Promise((done) => child.on('close', done));
  const ask = intl();
  const out = [];
  let asked = 0;
  for await (const line of createInterface({ input: child.stdout })) {
    const [kind, a, b] = line.split(' ');
    if (kind === 'intl') {
      asked++;
      child.stdin.write(`${ask(a, Number(b))}\n`);
    }
    else out.push(Number(a));
  }
  assert.equal(await ended, 0);
  assert.equal(out.length, rows.length);
  return Object.assign(out, { asked });
}

const differ = (rows, got) => rows.flatMap(([zone, wall, flag, want], i) => (want.includes(got[i]) ? [] : [`${zone} ${wall} ${flag}: ${got[i]}, glibc ${want.join(' or ')}`]));

async function within(t, run) {
  const dir = mkdtempSync(join(tmpdir(), 'mktime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await run(dir);
}

test('the table is what glibc answers', { skip: !cc || process.platform !== 'linux' || !process.report.getReport().header.glibcVersionRuntime || !existsSync(DATA) ? 'no glibc with zone files' : false }, (t) =>
  within(t, async (dir) => {
    const rows = ROWS.filter(zoneFile);
    assert.deepEqual(differ(rows, await answers(dir, build(dir, 'glibc', []), rows)), []);
  }));

test('mktime with HOMESCOOP_MKTIME_GAP=2 answers as glibc, for a TZ rule and for a zone file', needs, (t) =>
  within(t, async (dir) => {
    const program = shim(dir, 'shim');
    const refused = ([, , , want]) => want.every((v) => v === -1);
    const rows = ROWS.filter((row) => !refused(row) && zoneFile(row));
    assert.ok(rows.filter(([zone]) => isRule(zone)).length > 80);
    assert.deepEqual(differ(rows, await answers(dir, program, rows, (z) => (isRule(z) ? z : `:${DATA}/${z}`))), []);
  }));

test('and for a zone name, through Intl', needs, (t) =>
  within(t, async (dir) => {
    const rows = ROWS.filter(([zone, , , want]) => !isRule(zone) && !NEGATIVE.has(zone) && !want.every((v) => v === -1));
    const bad = differ(rows, await answers(dir, shim(dir, 'shim'), rows));
    assert.deepEqual(bad.map((b) => b.split(': ')[0]), NO_FLAG, bad.join('\n'));
  }));

test('a skipped time that glibc refuses has an answer next to the change', needs, (t) =>
  within(t, async (dir) => {
    const rows = ROWS.filter(([, , , want]) => want.every((v) => v === -1));
    assert.ok(rows.length >= 5);
    const both = ROWS.filter(([zone, wall, flag]) => flag === -1 && rows.some((r) => r[0] === zone && r[1] === wall));
    const got = await answers(dir, shim(dir, 'shim'), rows);
    rows.forEach(([zone, wall, flag], i) => assert.ok(Math.abs(got[i] - both.find((r) => r[0] === zone && r[1] === wall)[3][0]) <= 86400, `${zone} ${wall} ${flag}: ${got[i]}`));
  }));

test('a flag that finds nothing is not looked for again, and the order of the calls changes no answer', needs, (t) =>
  within(t, async (dir) => {
    const program = shim(dir, 'shim');
    const days = (zone, flag) => Array.from({ length: 300 }, (_, i) => [zone, `${1990 + ((i * 7) % 30)} ${1 + ((i * 5) % 12)} ${1 + (i % 28)} 12 00 00`, flag]);
    const tokyo = days('Asia/Tokyo', 1);
    const got = await answers(dir, program, tokyo);
    tokyo.forEach(([, wall], i) => {
      const [y, m, d] = wall.split(' ').map(Number);
      assert.equal(got[i], Date.UTC(y, m - 1, d, 2) / 1000, wall);
    });
    assert.ok(got.asked < 300 * 40, `${got.asked} questions to Intl`);
    const rows = [...days('America/New_York', 0), ...days('Australia/Lord_Howe', 1)];
    const forth = await answers(dir, program, rows);
    const back = await answers(dir, program, rows.toReversed());
    assert.deepEqual(forth.slice(), back.toReversed());
    assert.ok(forth.asked < rows.length * 40, `${forth.asked} questions to Intl`);
  }));

test('NEGATIVE: without the switch a flag and a skipped hour go wrong', needs, (t) =>
  within(t, async (dir) => {
    const rows = ROWS.filter(([zone]) => ['America/New_York', 'Europe/Berlin'].includes(zone));
    const bad = differ(rows, await answers(dir, shim(dir, 'plain', []), rows));
    for (const row of ['America/New_York 2024 11 03 01 30 00 0', 'Europe/Berlin 2024 03 31 02 30 00 -1', 'Europe/Berlin 2024 07 01 12 00 00 0']) assert.ok(bad.some((b) => b.startsWith(`${row}: `)), row);
  }));
